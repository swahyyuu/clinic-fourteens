// Server-only helper. Never import from Client Components or expose via NEXT_PUBLIC_*.
export function getServerAdminRoutePrefix(): string {
  if (typeof window !== 'undefined') {
    throw new Error('ADMIN_ROUTE_PREFIX must never be accessed in browser code');
  }
  const prefix = process.env.ADMIN_ROUTE_PREFIX;
  if (!prefix || !/^[a-z0-9-]{12,}$/.test(prefix)) {
    throw new Error('Server ADMIN_ROUTE_PREFIX is missing or invalid');
  }
  return prefix;
}

export function isMatchingAdminPrefix(candidate: string): boolean {
  const expected = getServerAdminRoutePrefix();
  return candidate.length === expected.length && candidate === expected;
}
