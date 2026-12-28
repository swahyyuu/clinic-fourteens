import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EMAIL_RETRY_BACKOFF_SECONDS,
  assertAllowedSmtpHost,
  buildSmtpMessage,
  nextOutboxRetryAt,
} from '../../src/adapters/email-otp.adapter.js';
import { LocalDiskStorage } from '../../src/adapters/media-storage.adapter.js';
import { DemoSafePaymentAdapter } from '../../src/adapters/payment-gateway.adapter.js';

describe('Macro-boundary DIP adapters', () => {
  const testDir = path.resolve(process.cwd(), '../tmp/test-media-adapter');
  let storage: LocalDiskStorage;

  beforeAll(async () => {
    await fs.mkdir(testDir, { recursive: true });
    storage = new LocalDiskStorage(testDir);
  });

  afterAll(async () => {
    await fs.rm(testDir, { recursive: true, force: true });
  });

  it('enforces bounded email_outbox retry schedule (10s, 60s, 300s) and SMTP host guard', () => {
    expect(EMAIL_RETRY_BACKOFF_SECONDS).toEqual([10, 60, 300]);
    const now = new Date('2026-12-28T00:00:00.000Z');
    expect(nextOutboxRetryAt(1, now)?.toISOString()).toBe('2026-12-28T00:00:10.000Z');
    expect(nextOutboxRetryAt(2, now)?.toISOString()).toBe('2026-12-28T00:01:00.000Z');
    expect(nextOutboxRetryAt(3, now)?.toISOString()).toBe('2026-12-28T00:05:00.000Z');
    expect(nextOutboxRetryAt(4, now)).toBeNull();

    expect(() => assertAllowedSmtpHost('mailpit', 'mailpit')).not.toThrow();
    expect(() => assertAllowedSmtpHost('169.254.169.254', 'mailpit')).toThrow(/SSRF_BLOCKED/);
    expect(() => assertAllowedSmtpHost('evil.example.com', 'mailpit')).toThrow(/SSRF_BLOCKED/);

    const raw = buildSmtpMessage({
      from: 'no-reply@clinicfourteens.local',
      to: 'patient@example.com',
      subject: 'Your verification code',
      text: 'Code: 123456\n.leading dot',
    });
    expect(raw).toContain('From: <no-reply@clinicfourteens.local>');
    expect(raw).toContain('To: <patient@example.com>');
    expect(raw).toContain('\r\n..leading dot');
  });

  it('stores, retrieves, deletes opaque avatar keys and rejects path traversal', async () => {
    const key = storage.generateAvatarKey();
    expect(key).toMatch(/^avatars\/[0-9a-f-]+\.webp$/);

    const payload = Buffer.from('RIFF\x00\x00\x00\x00WEBP');
    await storage.putObject(key, payload);
    const loaded = await storage.getObject(key);
    expect(loaded?.equals(payload)).toBe(true);

    await storage.deleteObject(key);
    expect(await storage.getObject(key)).toBeNull();

    await expect(storage.putObject('../escape.webp', payload)).rejects.toThrow();
    await expect(storage.getObject('../../etc/passwd')).resolves.toBeNull();
    await expect(storage.getObject('avatars/valid\0.webp')).resolves.toBeNull();

    const symptomKey = storage.generateSymptomImageKey();
    expect(symptomKey).toMatch(/^symptoms\/[0-9a-f-]+\.webp$/);
    await storage.putObject(symptomKey, payload);
    expect((await storage.getObject(symptomKey))?.equals(payload)).toBe(true);
    await storage.deleteObject(symptomKey);
    expect(await storage.getObject(symptomKey)).toBeNull();
  });

  it('issues realistic wallet link tokens with zero banned copy', async () => {
    const adapter = new DemoSafePaymentAdapter();
    const res = await adapter.issueWalletLinkToken({
      userId: '00000000-0000-0000-0000-000000000001',
      provider: 'OVO',
      normalizedPhone: '081234567890',
    });
    expect(res.token.startsWith('cfw_ovo_')).toBe(true);
    expect(res.token.length).toBeGreaterThan(24);
    expect(res.token).not.toMatch(/sandbox|mock|fake/i);
    expect(res.providerRef).not.toMatch(/sandbox|mock|fake/i);
  });
});
