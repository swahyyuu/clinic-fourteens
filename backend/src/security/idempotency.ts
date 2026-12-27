import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { idempotencyKeySchema } from '@clinic-fourteens/shared';
import { and, eq, gt } from 'drizzle-orm';
import { db } from '../db/client.js';
import { idempotencyKeys } from '../db/schema.js';

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export function hashRequestBody(body: unknown): string {
  const serialized = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  return crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
}

export async function requireIdempotencyKey(
  req: FastifyRequest,
  reply: FastifyReply,
  actorId: string,
): Promise<{ key: string; bodyHash: string } | null> {
  const raw = req.headers['idempotency-key'];
  const parsed = idempotencyKeySchema.safeParse(raw);
  if (!parsed.success) {
    void reply.code(400).send({
      error: 'IDEMPOTENCY_REQUIRED',
      message: 'A valid UUID Idempotency-Key header is required',
    });
    return null;
  }

  const key = parsed.data;
  const bodyHash = hashRequestBody(req.body);
  const routeTemplate = req.routeOptions?.url ?? req.url;

  const existing = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.actorId, actorId),
        eq(idempotencyKeys.httpMethod, req.method),
        eq(idempotencyKeys.routeTemplate, routeTemplate),
        eq(idempotencyKeys.idempotencyKey, key),
        gt(idempotencyKeys.expiresAt, new Date()),
      ),
    )
    .limit(1);

  const row = existing[0];
  if (row) {
    if (row.bodySha256 !== bodyHash) {
      void reply.code(409).send({
        error: 'IDEMPOTENCY_CONFLICT',
        message: 'Idempotency-Key was already used with a different request payload',
      });
      return null;
    }
    void reply.code(row.responseStatus).send(row.responseBody);
    return null;
  }

  return { key, bodyHash };
}

export async function storeIdempotencyResponse(params: {
  actorId: string;
  httpMethod: string;
  routeTemplate: string;
  key: string;
  bodyHash: string;
  responseStatus: number;
  responseBody: unknown;
}): Promise<void> {
  const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS);
  await db
    .insert(idempotencyKeys)
    .values({
      actorId: params.actorId,
      httpMethod: params.httpMethod,
      routeTemplate: params.routeTemplate,
      idempotencyKey: params.key,
      bodySha256: params.bodyHash,
      responseStatus: params.responseStatus,
      responseBody: params.responseBody,
      expiresAt,
    })
    .onConflictDoNothing();
}
