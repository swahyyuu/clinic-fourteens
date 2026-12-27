import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  computeDoctorAvailability,
  sanitizeArticleHtml,
  signCredentialToken,
  verifyCredentialToken,
  resolveSafeMediaPath,
} from '../../src/modules/public-seo/helpers.js';

describe('public-seo HTML sanitizer', () => {
  it('strips script tags, inline handlers, javascript URLs, and iframes', () => {
    const dirty =
      '<p onclick="alert(1)">Safe text</p>' +
      '<script>window.__xss = 1;</script>' +
      '<iframe src="https://evil.example"></iframe>' +
      '<a href="javascript:alert(2)" target="_blank">Bad link</a>' +
      '<a href="https://clinicfourteens.example/guide" target="_blank">Good link</a>' +
      '<img src="x" onerror="alert(3)" alt="ok" />';

    const clean = sanitizeArticleHtml(dirty);
    expect(clean).toContain('<p>Safe text</p>');
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/__xss/i);
    expect(clean).not.toMatch(/<iframe/i);
    expect(clean).not.toMatch(/onclick/i);
    expect(clean).not.toMatch(/onerror/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).toContain('href="https://clinicfourteens.example/guide"');
    expect(clean).toContain('rel="noopener noreferrer"');
  });
});

describe('public-seo doctor availability (WIB)', () => {
  it('marks doctor BUSY when active chats reach 5/5', () => {
    const wibMorning = new Date('2026-12-28T03:00:00Z'); // 10:00 WIB
    const result = computeDoctorAvailability({
      storedStatus: 'ONLINE',
      activeChatCount: 5,
      breakBlocked: true,
      now: wibMorning,
    });
    expect(result.status).toBe('BUSY');
    expect(result.inBreakWindow).toBe(false);
  });

  it('computes ONLINE in 09:00-16:00 WIB and LEMBUR outside regular hours', () => {
    const wib10 = new Date('2026-12-28T03:00:00Z'); // 10:00 WIB
    const wib20 = new Date('2026-12-28T13:00:00Z'); // 20:00 WIB
    const wib12 = new Date('2026-12-28T05:00:00Z'); // 12:00 WIB (break)

    expect(
      computeDoctorAvailability({ storedStatus: 'ONLINE', activeChatCount: 2, breakBlocked: true, now: wib10 })
        .status,
    ).toBe('ONLINE');
    expect(
      computeDoctorAvailability({ storedStatus: 'ONLINE', activeChatCount: 1, breakBlocked: true, now: wib20 })
        .status,
    ).toBe('LEMBUR');
    expect(
      computeDoctorAvailability({ storedStatus: 'ONLINE', activeChatCount: 0, breakBlocked: true, now: wib12 })
        .inBreakWindow,
    ).toBe(true);
    expect(
      computeDoctorAvailability({ storedStatus: 'OFFLINE', activeChatCount: 0, breakBlocked: true, now: wib10 })
        .status,
    ).toBe('OFFLINE');
  });
});

describe('public-seo credential viewer tokens and safe media path', () => {
  const pepper = crypto.randomBytes(32).toString('base64');
  const doctorA = crypto.randomUUID();
  const doctorB = crypto.randomUUID();

  it('verifies valid token scoped strictly to doctorId and type', () => {
    const issued = signCredentialToken({ doctorId: doctorA, type: 'str', pepperKey: pepper, ttlSeconds: 120 });
    expect(verifyCredentialToken({ token: issued.token, doctorId: doctorA, type: 'str', pepperKey: pepper })).toBe(true);
    expect(verifyCredentialToken({ token: issued.token, doctorId: doctorB, type: 'str', pepperKey: pepper })).toBe(false);
    expect(verifyCredentialToken({ token: issued.token, doctorId: doctorA, type: 'sip', pepperKey: pepper })).toBe(false);
  });

  it('rejects expired and tampered tokens', () => {
    const expired = signCredentialToken({
      doctorId: doctorA,
      type: 'str',
      pepperKey: pepper,
      ttlSeconds: -5,
    });
    expect(verifyCredentialToken({ token: expired.token, doctorId: doctorA, type: 'str', pepperKey: pepper })).toBe(false);
    expect(verifyCredentialToken({ token: `${expired.token}x`, doctorId: doctorA, type: 'str', pepperKey: pepper })).toBe(
      false,
    );
  });

  it('blocks path traversal outside MEDIA_LOCAL_DIR', () => {
    expect(resolveSafeMediaPath('/tmp/media', 'credentials/dokter-umum-str.pdf')).toMatch(
      /credentials[\\/]+dokter-umum-str\.pdf$/,
    );
    expect(resolveSafeMediaPath('/tmp/media', '../etc/passwd')).toBeNull();
    expect(resolveSafeMediaPath('/tmp/media', 'credentials/../../secret.pdf')).toBeNull();
    expect(resolveSafeMediaPath('/tmp/media', '/etc/passwd')).toBeNull();
    expect(resolveSafeMediaPath('/tmp/media', 'credentials/file\0.pdf')).toBeNull();
  });
});
