export interface AnalyticsEvent {
  event: string;
  distinctId: string;
  properties?: Record<string, unknown>;
  timestamp?: string;
}

const SENSITIVE_KEY_RE =
  /(?:^|_|-)(?:nik|ktp|email|mail|phone|tel|msisdn|whatsapp|street|address|alamat|lat|latitude|lng|lon|longitude|coord|coordinates|symptom|message|chat(?:_?text)?|body|text|note|reason|clinical|diagnosis|password|passwd|pin|token|secret|authorization|cookie|csrf|wallet|ewallet|ovo|gopay|dana|account(?:_?number)?)(?:$|_|-)/i;

const SENSITIVE_CAMEL_KEY_RE =
  /(nik|ktp|email|phone|msisdn|whatsapp|street|address|alamat|latitude|longitude|coord|symptom|message|chatText|body|password|passwd|pinCode|pinHash|token|secret|authorization|cookie|csrf|wallet|ewallet|accountNumber)/i;

const NIK_16_RE = /(?<!\d)\d{16}(?!\d)/;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const ID_PHONE_RE = /(?:\+62|62|0)8\d{7,11}\b/;
const INDONESIAN_COORD_RE = /^-?\d{1,3}\.\d{3,}$/;

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key) || SENSITIVE_CAMEL_KEY_RE.test(key);
}

function isSensitiveStringValue(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (NIK_16_RE.test(trimmed)) return true;
  if (EMAIL_RE.test(trimmed)) return true;
  if (ID_PHONE_RE.test(trimmed)) return true;
  if (INDONESIAN_COORD_RE.test(trimmed)) return true;
  return false;
}

function scrubValue(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') {
    return isSensitiveStringValue(value) ? undefined : value;
  }
  if (Array.isArray(value)) {
    const cleaned = value
      .map((item) => scrubValue(item))
      .filter((item) => item !== undefined);
    return cleaned;
  }
  if (typeof value === 'object') {
    return scrubAnalyticsProperties(value as Record<string, unknown>);
  }
  return undefined;
}

/**
 * Strips any key or value resembling PII (KTP NIK, email, phone, address,
 * coordinates, symptom/chat text, secrets, or wallet numbers).
 */
export function scrubAnalyticsProperties(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (isSensitiveKey(key)) continue;
    const cleaned = scrubValue(value);
    if (cleaned !== undefined) {
      out[key] = cleaned;
    }
  }
  return out;
}

function sanitizeDistinctId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || isSensitiveStringValue(trimmed)) return 'anonymous';
  return trimmed.slice(0, 128);
}

/**
 * Non-blocking PostHog Free Tier capture (<= 1.5s AbortController timeout).
 * Graceful no-op when POSTHOG_API_KEY is unset.
 */
export function dispatchAnalyticsEvent(evt: AnalyticsEvent): void {
  const apiKey = process.env.POSTHOG_API_KEY?.trim();
  if (!apiKey) return;

  const rawHost = process.env.POSTHOG_HOST?.trim() || 'https://us.i.posthog.com';
  const host = rawHost.replace(/\/+$/, '');
  const scrubbed = scrubAnalyticsProperties(evt.properties ?? {});
  const payload = {
    api_key: apiKey,
    event: evt.event,
    distinct_id: sanitizeDistinctId(evt.distinctId),
    properties: {
      ...scrubbed,
      $process_person_profile: false,
    },
    timestamp: evt.timestamp ?? new Date().toISOString(),
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  if (typeof timeout.unref === 'function') timeout.unref();

  void fetch(`${host}/capture/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: controller.signal,
  })
    .catch(() => {
      // Fire-and-forget: analytics failures must never break business requests.
    })
    .finally(() => clearTimeout(timeout));
}
