import type { FastifyReply, FastifyRequest } from 'fastify';

const BANNED_LEGACY_ADMIN_PREFIXES = ['/admin', '/staff', '/cms', '/backoffice', '/api/admin'];

export function createStealthAdminHook(adminRoutePrefix: string) {
  const validApiPrefix = `/api/${adminRoutePrefix}`;

  return async function stealthAdminGuard(req: FastifyRequest, reply: FastifyReply) {
    const pathname = req.url.split('?')[0] ?? req.url;

    // Never advertise legacy admin paths; return uniform 404 stealth parity
    const hitsBannedLegacy = BANNED_LEGACY_ADMIN_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );

    if (hitsBannedLegacy) {
      reply.header('Referrer-Policy', 'no-referrer');
      reply.header('Cache-Control', 'no-store, private');
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Resource not found' });
    }

    if (pathname === validApiPrefix || pathname.startsWith(`${validApiPrefix}/`)) {
      reply.header('Referrer-Policy', 'no-referrer');
      reply.header('Cache-Control', 'no-store, private');
    }
  };
}
