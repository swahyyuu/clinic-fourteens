import { cookies } from 'next/headers';
import type { AuthUser } from '@/lib/auth-api';

function getBackendInternalUrl(): string {
  return process.env.BACKEND_INTERNAL_URL ?? 'http://localhost:4000';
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

export async function fetchServerAdminSession(adminPrefix: string): Promise<{
  userId: string;
  fullName: string;
  role: 'BASIC_ADMIN' | 'ADMIN_MANAGER' | 'DEVELOPER';
} | null> {
  const cookieHeader = await getServerCookieHeader();
  if (!cookieHeader) return null;
  try {
    const res = await fetch(`${getBackendInternalUrl()}/api/${adminPrefix}/session`, {
      method: 'GET',
      headers: {
        cookie: cookieHeader,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      userId: string;
      fullName: string;
      role: 'BASIC_ADMIN' | 'ADMIN_MANAGER' | 'DEVELOPER';
    };
    if (!data?.role || !data?.userId) return null;
    return data;
  } catch {
    return null;
  }
}
