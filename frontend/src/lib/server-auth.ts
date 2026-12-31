import { cookies } from 'next/headers';
import type { AuthUser } from '@/lib/auth-api';

function getBackendInternalUrl(): string {
  return process.env.BACKEND_INTERNAL_URL ?? 'http://localhost:4000';
}

function getShopForwardedHost(): string {
  const origin = process.env.SHOP_ORIGIN ?? process.env.APP_BASE_URL ?? 'http://shop.localhost';
  try {
    return new URL(origin).host;
  } catch {
    return 'shop.localhost';
  }
}

export async function getServerCookieHeader(): Promise<string> {
  const store = await cookies();
  return store
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

export async function fetchServerSessionUser(): Promise<AuthUser | null> {
  const cookieHeader = await getServerCookieHeader();
  if (!cookieHeader) return null;
  try {
    const res = await fetch(`${getBackendInternalUrl()}/api/auth/me`, {
      method: 'GET',
      headers: {
        cookie: cookieHeader,
        'x-forwarded-host': getShopForwardedHost(),
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { user?: AuthUser };
    return data.user ?? null;
  } catch {
    return null;
  }
}
