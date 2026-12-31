import type { FastifyInstance } from 'fastify';

export function inferTestHost(url: string, headers: Record<string, string | undefined>): string {
  const cookieStr = String(headers.cookie ?? '');
  if (url.startsWith('/api/ops') || cookieStr.includes('cf_ops_session=')) return 'ops.localhost';
  if (url.startsWith('/api/doctor/') || cookieStr.includes('cf_doctor_session=')) {
    return 'doctor.localhost';
  }
  return 'shop.localhost';
}

export function testHostForEmail(email: string): string {
  const lower = email.toLowerCase();
  if (
    lower.startsWith('admin@') ||
    lower.startsWith('manager@') ||
    lower.startsWith('dev@') ||
    lower.includes('staff') ||
    lower.includes('ops')
  ) {
    return 'ops.localhost';
  }
  if (lower.startsWith('dr.') || lower.includes('doctor')) {
    return 'doctor.localhost';
  }
  return 'shop.localhost';
}

export function testInject(
  app: FastifyInstance,
  opts: Parameters<FastifyInstance['inject']>[0],
) {
  if (typeof opts === 'string') {
    return app.inject({ method: 'GET', url: opts, headers: { host: 'shop.localhost' } });
  }
  const url = opts.url ?? '';
  const headers = { ...(opts.headers ?? {}) } as Record<string, string | undefined>;
  if (!headers.host) {
    headers.host = inferTestHost(url, headers);
  }
  if (
    headers.origin === undefined &&
    opts.method &&
    !['GET', 'HEAD', 'OPTIONS'].includes(opts.method.toUpperCase())
  ) {
    headers.origin = `http://${headers.host}`;
  }
  return app.inject({ ...opts, headers });
}
