function resolveOrigin(
  explicitEnv: string | undefined,
  subdomain: 'shop' | 'doctor' | 'ops',
): string {
  if (explicitEnv && explicitEnv.trim()) {
    return explicitEnv.trim().replace(/\/+$/, '');
  }
  const port = process.env.CADDY_HTTP_PORT?.trim();
  const suffix = port && port !== '80' ? `:${port}` : '';
  return `http://${subdomain}.localhost${suffix}`;
}

export const SHOP_ORIGIN = resolveOrigin(
  process.env.SHOP_ORIGIN ?? process.env.PLAYWRIGHT_BASE_URL,
  'shop',
);

export const DOCTOR_ORIGIN = resolveOrigin(
  process.env.DOCTOR_ORIGIN ?? process.env.PLAYWRIGHT_DOCTOR_URL,
  'doctor',
);

export const OPS_ORIGIN = resolveOrigin(
  process.env.OPS_ORIGIN ?? process.env.PLAYWRIGHT_OPS_URL,
  'ops',
);

export function shopUrl(pathname = '/'): string {
  return `${SHOP_ORIGIN}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
}

export function doctorUrl(pathname = '/'): string {
  return `${DOCTOR_ORIGIN}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
}

export function opsUrl(pathname = '/'): string {
  return `${OPS_ORIGIN}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
}
