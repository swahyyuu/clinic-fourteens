import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { MAX_MEDIA_BYTES } from '@clinic-fourteens/shared';
import { getEnv } from './config/env.js';
import { pool } from './db/client.js';
import { LOG_REDACT_PATHS, sanitizeLogPayload } from './security/log-redactor.js';
import {
  buildTrustProxyFn,
  createHostGuardHook,
  isAllowedOriginForHost,
  resolveRequestHostKind,
} from './security/host-guard.js';
import { appointmentsRoutes } from './modules/appointments/routes.js';
import { authIdentityRoutes } from './modules/auth-identity/routes.js';
import { doctorWorkspaceRoutes } from './modules/doctor-workspace/routes.js';
import { liveChatRoutes } from './modules/live-chat/routes.js';
import { checkoutOrdersRoutes } from './modules/pharmacy-orders/checkout-routes.js';
import { pharmacyOrdersRoutes } from './modules/pharmacy-orders/routes.js';
import { prescriptionsKycRoutes } from './modules/prescriptions-kyc/routes.js';
import { publicSeoRoutes } from './modules/public-seo/routes.js';
import { searchSuggestRoutes } from './modules/search-suggest/routes.js';
import { adminGovernanceRoutes } from './modules/admin-governance/routes.js';
import { ticketsNotificationsRoutes } from './modules/tickets-notifications/routes.js';
import { startPeriodicExpirySweeps } from './jobs/expiry-sweeps.js';

const GRACEFUL_SHUTDOWN_MS = 15_000;

export async function buildServer() {
  const env = getEnv();

  const app = Fastify({
    logger: {
      level: env.NODE_ENV === 'production' ? 'info' : 'debug',
      redact: {
        paths: LOG_REDACT_PATHS,
        censor: '[REDACTED]',
      },
      serializers: {
        req(req) {
          return {
            id: req.id,
            method: req.method,
            url: String(sanitizeLogPayload({ url: req.url }).url ?? '').replace(
              /([?&]token=)[^&]+/gi,
              '$1[REDACTED]',
            ),
          };
        },
      },
    },
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && incoming.length > 0 && incoming.length <= 128
        ? incoming
        : crypto.randomUUID();
    },
    trustProxy: buildTrustProxyFn(),
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
  });

  await app.register(cors, {
    delegator: (req, callback) => {
      const hostKind = resolveRequestHostKind(req);
      const originHeader = req.headers.origin;
      const allowed =
        typeof originHeader === 'string' && originHeader.length > 0
          ? isAllowedOriginForHost(originHeader, hostKind)
          : false;
      callback(null, {
        origin: allowed ? originHeader : false,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Accept', 'X-CSRF-Token', 'Idempotency-Key', 'X-Request-Id'],
      });
    },
  });

  await app.register(cookie, {
    secret: env.SESSION_SECRET,
  });

  await app.register(rateLimit, {
    max: 600,
    timeWindow: '1 minute',
  });

  await app.register(multipart, {
    limits: {
      fileSize: MAX_MEDIA_BYTES,
      files: 3,
    },
  });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');
    return payload;
  });

  // Register global sanitized error & 404 handlers BEFORE route plugins
  // so every encapsulated Fastify plugin inherits them.
  app.setNotFoundHandler(async (_req, reply) => {
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store, private');
    return reply.code(404).send({ error: 'NOT_FOUND', message: 'Resource not found' });
  });

  app.setErrorHandler(async (error, req, reply) => {
    const errObj = error as {
      statusCode?: number;
      code?: string;
      name?: string;
      message?: string;
      severity?: string;
      routine?: string;
      validation?: unknown;
    };
    const isPgError = Boolean(errObj.severity || errObj.routine);
    const rawStatus = typeof errObj.statusCode === 'number' ? errObj.statusCode : 500;
    const isServerError = isPgError || rawStatus >= 500 || rawStatus < 400;

    // Redact sensitive keys and any accidental 16-digit NIK sequences in server logs
    const safeDiag = sanitizeLogPayload({
      name: errObj.name ?? 'Error',
      code: typeof errObj.code === 'string' ? errObj.code : undefined,
      statusCode: isServerError ? 500 : rawStatus,
      message: String(errObj.message ?? '').replace(/\b\d{16}\b/g, '[REDACTED_ID]'),
    });
    req.log.error({ err: safeDiag }, 'Unhandled request error');

    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');

    if (isServerError) {
      return reply.code(500).send({
        error: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred. Please try again.',
        requestId: req.id,
      });
    }

    const safeStatus = rawStatus;
    const clientMessage =
      typeof errObj.message === 'string' && errObj.message.trim().length > 0
        ? errObj.message.replace(/\b\d{16}\b/g, '[REDACTED]').slice(0, 240)
        : 'Request could not be completed';

    const errorCode =
      safeStatus === 401
        ? 'UNAUTHENTICATED'
        : safeStatus === 403
          ? 'FORBIDDEN'
          : safeStatus === 404
            ? 'NOT_FOUND'
            : safeStatus === 409
              ? 'CONFLICT'
              : safeStatus === 422 || safeStatus === 400
                ? 'VALIDATION_ERROR'
                : safeStatus === 429
                  ? 'RATE_LIMITED'
                  : 'REQUEST_ERROR';

    return reply.code(safeStatus).send({
      error: errorCode,
      message: clientMessage,
      requestId: req.id,
    });
  });

  // Defense-in-depth host header gating, retired prefix 404s, and cross-host isolation
  app.addHook('onRequest', createHostGuardHook());

  await app.register(publicSeoRoutes);
  await app.register(searchSuggestRoutes);
  await app.register(authIdentityRoutes);
  await app.register(pharmacyOrdersRoutes);
  await app.register(checkoutOrdersRoutes);
  await app.register(prescriptionsKycRoutes);
  await app.register(liveChatRoutes);
  await app.register(appointmentsRoutes);
  await app.register(doctorWorkspaceRoutes);
  await app.register(ticketsNotificationsRoutes);
  await app.register(adminGovernanceRoutes);

  app.get('/healthz', async (_req, reply) => {
    return reply.code(200).send({
      status: 'ok',
      service: 'clinic-fourteens-backend',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/readyz', async (_req, reply) => {
    try {
      const result = await pool.query('SELECT 1 AS ok');
      if (result.rows[0]?.ok !== 1) {
        return reply.code(503).send({ status: 'not_ready', db: 'unexpected' });
      }
      return reply.code(200).send({
        status: 'ready',
        db: 'ok',
        timestamp: new Date().toISOString(),
      });
    } catch {
      return reply.code(503).send({ status: 'not_ready', db: 'unreachable' });
    }
  });

  return app;
}

async function start() {
  const env = getEnv();
  const app = await buildServer();
  const sweepHandle = startPeriodicExpirySweeps({
    intervalMs: 60_000,
    onError: (err) => app.log.error({ err }, 'Periodic expiry sweep failed'),
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Starting graceful shutdown (15s drain)');
    sweepHandle.stop();

    const timer = setTimeout(() => {
      app.log.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, GRACEFUL_SHUTDOWN_MS);
    timer.unref();

    try {
      await app.close();
      await pool.end();
      clearTimeout(timer);
      app.log.info('Graceful shutdown complete');
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ port: env.PORT, host: env.HOST });
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('server.js')) {
  start().catch((err) => {
    console.error('Failed to start backend server:', err);
    process.exit(1);
  });
}
