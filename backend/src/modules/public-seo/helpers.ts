import crypto from 'node:crypto';
import path from 'node:path';
import { computeHmacSha256, verifyHmacSha256 } from '../../security/crypto.js';

export type CredentialType = 'str' | 'sip';
export type ComputedDoctorStatus = 'ONLINE' | 'LEMBUR' | 'BUSY' | 'OFFLINE';

export const FAQ_TOPICS = [
  'Pharmacy & BPOM',
  'Obat Keras & E-Prescription',
  'Live Chat',
  'Clinic Appointments',
  'Payments & Paid Finality',
  'Privacy & UU PDP',
] as const;

export const MAX_ACTIVE_DOCTOR_CHATS = 5;

const BLOCKED_CONTENT_TAGS = ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript'];
const ALLOWED_TAGS = new Set([
  'p',
  'h2',
  'h3',
  'h4',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'br',
  'hr',
  'blockquote',
  'code',
  'pre',
  'a',
  'span',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
]);
const VOID_TAGS = new Set(['br', 'hr', 'img']);
const SAFE_URL_RE = /^(?:https?:\/\/|\/(?!\/)|#)/i;

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeAttrs(tag: string, rawAttrs: string): string {
  const attrs: string[] = [];
  const attrRe = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let hasTargetBlank = false;
  let match: RegExpExecArray | null;

  while ((match = attrRe.exec(rawAttrs)) !== null) {
    const name = match[1]?.toLowerCase() ?? '';
    const value = (match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (!name || name.startsWith('on') || name === 'style' || name === 'srcdoc' || name === 'formaction') {
      continue;
    }

    if (tag === 'a') {
      if (name === 'href' && SAFE_URL_RE.test(value)) {
        attrs.push(`href="${escapeAttr(value)}"`);
      } else if (name === 'target' && value === '_blank') {
        hasTargetBlank = true;
        attrs.push('target="_blank"');
      } else if (name === 'title' && value) {
        attrs.push(`title="${escapeAttr(value)}"`);
      }
    } else if (tag === 'img') {
      if (name === 'src' && SAFE_URL_RE.test(value)) {
        attrs.push(`src="${escapeAttr(value)}"`);
      } else if (name === 'alt') {
        attrs.push(`alt="${escapeAttr(value)}"`);
      } else if ((name === 'width' || name === 'height') && /^[0-9]+$/.test(value)) {
        attrs.push(`${name}="${value}"`);
      }
    }
  }

  if (tag === 'a' && hasTargetBlank) {
    attrs.push('rel="noopener noreferrer"');
  }

  return attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
}

/**
 * Pure allowlist HTML sanitizer for SEO article bodies.
 * Removes script/style/iframe/object/embed/svg/math blocks, strips all on* handlers
 * and javascript:/data: URLs, and retains only safe editorial tags.
 */
export function sanitizeArticleHtml(rawHtml: string): string {
  let html = rawHtml;
  for (const tag of BLOCKED_CONTENT_TAGS) {
    const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    const selfClosingRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    html = html.replace(pairedRe, '').replace(selfClosingRe, '');
  }

  html = html.replace(/<!--[\s\S]*?-->/g, '');

  return html.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (full, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (full.startsWith('</')) {
      return VOID_TAGS.has(tag) ? '' : `</${tag}>`;
    }
    const cleanAttrs = sanitizeAttrs(tag, rawAttrs ?? '');
    return VOID_TAGS.has(tag) ? `<${tag}${cleanAttrs} />` : `<${tag}${cleanAttrs}>`;
  });
}

export function estimateReadingTimeMinutes(html: string): number {
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const words = text ? text.split(' ').length : 0;
  return Math.max(1, Math.ceil(words / 200));
}

export function getWibClock(now: Date = new Date()): {
  dateIso: string;
  hours: number;
  minutes: number;
  totalMinutes: number;
  timestampLabel: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hours = Number(get('hour')) % 24;
  const minutes = Number(get('minute'));

  return {
    dateIso: `${year}-${month}-${day}`,
    hours,
    minutes,
    totalMinutes: hours * 60 + minutes,
    timestampLabel: `${year}-${month}-${day} ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')} WIB`,
  };
}

export function computeDoctorAvailability(params: {
  storedStatus: 'ONLINE' | 'LEMBUR' | 'OFFLINE';
  activeChatCount: number;
  breakBlocked: boolean;
  now?: Date;
}): {
  status: ComputedDoctorStatus;
  inBreakWindow: boolean;
  isRegularHours: boolean;
} {
  const clock = getWibClock(params.now);
  const isRegularHours = clock.totalMinutes >= 9 * 60 && clock.totalMinutes < 16 * 60;
  const inBreakWindow = params.breakBlocked && clock.totalMinutes >= 11 * 60 + 30 && clock.totalMinutes < 13 * 60;

  if (params.activeChatCount >= MAX_ACTIVE_DOCTOR_CHATS) {
    return { status: 'BUSY', inBreakWindow, isRegularHours };
  }

  if (params.storedStatus === 'OFFLINE') {
    return { status: 'OFFLINE', inBreakWindow, isRegularHours };
  }

  if (params.storedStatus === 'LEMBUR' || !isRegularHours) {
    return { status: 'LEMBUR', inBreakWindow, isRegularHours };
  }

  return { status: 'ONLINE', inBreakWindow, isRegularHours };
}

export function signCredentialToken(params: {
  doctorId: string;
  type: CredentialType;
  pepperKey: string;
  ttlSeconds?: number;
}): { token: string; expiresAt: string; expiresInSeconds: number } {
  const ttl = params.ttlSeconds ?? 120;
  const expEpochSec = Math.floor(Date.now() / 1000) + ttl;
  const nonce = crypto.randomBytes(12).toString('hex');
  const message = `cred-view:${params.doctorId}:${params.type}:${expEpochSec}:${nonce}`;
  const sig = computeHmacSha256(message, params.pepperKey);
  return {
    token: `${expEpochSec}.${nonce}.${sig}`,
    expiresAt: new Date(expEpochSec * 1000).toISOString(),
    expiresInSeconds: Math.max(0, ttl),
  };
}

export function verifyCredentialToken(params: {
  token: string;
  doctorId: string;
  type: CredentialType;
  pepperKey: string;
}): boolean {
  if (!params.token || params.token.length > 256) return false;
  const parts = params.token.split('.');
  if (parts.length !== 3) return false;
  const [expRaw, nonce, sig] = parts;
  if (!expRaw || !nonce || !sig) return false;
  if (!/^[0-9]+$/.test(expRaw) || !/^[a-f0-9]{24}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(sig)) {
    return false;
  }

  const expEpochSec = Number(expRaw);
  const nowEpochSec = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expEpochSec) || expEpochSec < nowEpochSec) {
    return false;
  }

  const message = `cred-view:${params.doctorId}:${params.type}:${expRaw}:${nonce}`;
  return verifyHmacSha256(message, sig, params.pepperKey);
}

/**
 * Ensures a stored relative media key resolves strictly inside mediaRoot
 * with zero path traversal or null-byte escapes.
 */
export function resolveSafeMediaPath(mediaRoot: string, storageKey: string): string | null {
  if (!storageKey || storageKey.includes('\0') || path.isAbsolute(storageKey)) {
    return null;
  }
  const normalizedKey = storageKey.replace(/\\/g, '/');
  if (normalizedKey.startsWith('/') || normalizedKey.split('/').includes('..')) {
    return null;
  }
  const resolvedRoot = path.resolve(mediaRoot);
  const resolvedTarget = path.resolve(resolvedRoot, normalizedKey);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    return null;
  }
  return resolvedTarget;
}
