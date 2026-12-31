import type { UserRole, WalletProvider } from '@clinic-fourteens/shared';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  dob: string | null;
  role: UserRole;
  avatarUrl: string | null;
  hasPin: boolean;
  pinLockedUntil: string | null;
  doctorBadge: boolean;
}

export interface DeviceSessionItem {
  id: string;
  deviceLabel: string;
  maskedIp: string;
  loginAt: string;
  lastActiveAt: string;
  loginAtWib: string;
  lastActiveAtWib: string;
  isCurrentDevice: boolean;
}

export interface UserAddressItem {
  id: string;
  label: string;
  recipientName: string;
  recipientPhone: string;
  province: string;
  city: string;
  district: string;
  postalCode: string;
  streetAddress: string;
  latitude: number | null;
  longitude: number | null;
  courierNotes: string;
  isPrimary: boolean;
  updatedAt: string;
}

export interface LinkedWalletItem {
  id: string;
  provider: WalletProvider;
  maskedPhone: string;
  linkedAt: string;
  linkedAtWib: string;
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  message?: string;
  retryAfterSeconds?: number;
}

function readCsrfCookieFromDocument(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('cf_csrf='));
  if (!match) return null;
  return decodeURIComponent(match.slice('cf_csrf='.length));
}

export async function ensureClientCsrfToken(): Promise<string> {
  const existing = readCsrfCookieFromDocument();
  if (existing && existing.length >= 20) return existing;
  const res = await fetch('/api/auth/csrf', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) return '';
  const body = (await res.json()) as { csrfToken?: string };
  return body.csrfToken ?? readCsrfCookieFromDocument() ?? '';
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<ApiResult<T>> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');

  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (options.body && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const csrf = await ensureClientCsrfToken();
    if (csrf) headers.set('X-CSRF-Token', csrf);
  }

  try {
    const res = await fetch(path, {
      ...options,
      method,
      headers,
      credentials: 'include',
      cache: 'no-store',
    });
    const text = await res.text();
    let parsed: Record<string, unknown> | undefined;
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = undefined;
      }
    }

    if (!res.ok) {
      const headerRetry = Number(res.headers.get('Retry-After') ?? 0);
      const bodyRetry =
        typeof parsed?.retryAfterSeconds === 'number' ? parsed.retryAfterSeconds : 0;
      const retryAfterSeconds = bodyRetry > 0 ? bodyRetry : headerRetry > 0 ? headerRetry : undefined;
      return {
        ok: false,
        status: res.status,
        error: typeof parsed?.error === 'string' ? parsed.error : 'REQUEST_ERROR',
        message:
          typeof parsed?.message === 'string'
            ? parsed.message
            : 'Unable to complete your request. Please try again.',
        retryAfterSeconds,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: parsed as unknown as T,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'NETWORK_ERROR',
      message: 'Network connection interrupted. Please try again.',
    };
  }
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const res = await apiRequest<{ authenticated: boolean; user: AuthUser | null }>('/api/auth/session');
  if (!res.ok || !res.data?.authenticated || !res.data.user) return null;
  return res.data.user;
}
