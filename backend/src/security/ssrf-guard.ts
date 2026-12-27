import net from 'node:net';

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a = 0, b = 0] = parts;
  if (a === 10) return true; // RFC1918
  if (a === 127) return true; // Loopback
  if (a === 0) return true; // Current network
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
  if (normalized.startsWith('fe80:')) return true; // Link-local
  if (normalized.startsWith('::ffff:')) {
    return isPrivateIpv4(normalized.slice('::ffff:'.length));
  }
  return false;
}

export function assertSafeOutboundUrl(rawUrl: string, allowedHosts: string[]): URL {
  const url = new URL(rawUrl);

  if (url.protocol !== 'https:') {
    throw new Error('SSRF_BLOCKED: Only https outbound URLs are allowed');
  }

  const hostname = url.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('SSRF_BLOCKED: Loopback or internal hostname rejected');
  }

  const ipVersion = net.isIP(hostname);
  if (ipVersion === 4 && isPrivateIpv4(hostname)) {
    throw new Error('SSRF_BLOCKED: Private or metadata IPv4 address rejected');
  }
  if (ipVersion === 6 && isPrivateIpv6(hostname)) {
    throw new Error('SSRF_BLOCKED: Private or loopback IPv6 address rejected');
  }

  if (allowedHosts.length > 0 && !allowedHosts.includes(hostname)) {
    throw new Error(`SSRF_BLOCKED: Host ${hostname} is not in allowlist`);
  }

  return url;
}

export async function safeOutboundFetch(
  rawUrl: string,
  allowedHosts: string[],
  init?: RequestInit,
): Promise<Response> {
  const url = assertSafeOutboundUrl(rawUrl, allowedHosts);
  return fetch(url.toString(), {
    ...init,
    redirect: 'error', // Block blind redirects
  });
}
