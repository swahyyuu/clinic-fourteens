import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  scrubAnalyticsProperties,
  dispatchAnalyticsEvent,
} from '../../src/adapters/analytics.adapter.js';
import {
  buildCsv,
  buildReportFilenameUtc,
  escapeHtml,
  neutralizeCsvCell,
} from '../../src/modules/admin-governance/report-export-helpers.js';

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.POSTHOG_API_KEY;
  delete process.env.POSTHOG_HOST;
});

describe('scrubAnalyticsProperties', () => {
  it('strips KTP NIK, email, phone, address, coordinates, chat/symptom text, secrets, and wallet numbers', () => {
    const dirty = {
      orderId: '550e8400-e29b-41d4-a716-446655440000',
      funnelStage: 'OTC_CHECKOUT_PAID',
      itemCount: 2,
      revenueIdr: 85000,
      nik: '3171012345670001',
      ktpNumber: '3201012345670002',
      customerCode: 'ID-3171012345670003-X',
      email: 'patient@clinic.test',
      contactInfo: 'reach me at user@example.com',
      phone: '+6281234567890',
      streetAddress: 'Jl. Sudirman No. 1',
      latitude: -6.2088,
      longitude: 106.8456,
      symptomText: 'demam tinggi 3 hari',
      chatMessage: 'Saya pusing dok',
      password: 'secret-value',
      pinCode: '123456',
      accessToken: 'tok_abc',
      walletNumber: '081299998888',
      nested: {
        funnelStep: 'PAYMENT_CONFIRMED',
        email: 'nested@example.com',
        rawNik: '3301012345670004',
      },
      tags: ['otc', 'patient@clinic.test', '3401012345670005', 'PAID'],
    };

    const clean = scrubAnalyticsProperties(dirty);

    expect(clean.orderId).toBe('550e8400-e29b-41d4-a716-446655440000');
    expect(clean.funnelStage).toBe('OTC_CHECKOUT_PAID');
    expect(clean.itemCount).toBe(2);
    expect(clean.revenueIdr).toBe(85000);
    expect(clean.nested).toEqual({ funnelStep: 'PAYMENT_CONFIRMED' });
    expect(clean.tags).toEqual(['otc', 'PAID']);

    const serialized = JSON.stringify(clean);
    expect(serialized).not.toContain('3171012345670001');
    expect(serialized).not.toContain('3201012345670002');
    expect(serialized).not.toContain('3171012345670003');
    expect(serialized).not.toContain('3301012345670004');
    expect(serialized).not.toContain('3401012345670005');
    expect(serialized).not.toContain('patient@clinic.test');
    expect(serialized).not.toContain('user@example.com');
    expect(serialized).not.toContain('nested@example.com');
    expect(serialized).not.toContain('081234567890');
    expect(serialized).not.toContain('Sudirman');
    expect(serialized).not.toContain('-6.2088');
    expect(serialized).not.toContain('106.8456');
    expect(serialized).not.toContain('demam');
    expect(serialized).not.toContain('pusing');
    expect(serialized).not.toContain('secret-value');
    expect(serialized).not.toContain('123456');
    expect(serialized).not.toContain('tok_abc');
    expect(serialized).not.toContain('081299998888');
  });

  it('no-ops cleanly when POSTHOG_API_KEY is unset', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    dispatchAnalyticsEvent({
      event: 'otc_checkout_completed',
      distinctId: '550e8400-e29b-41d4-a716-446655440000',
      properties: { email: 'blocked@test.local', funnelStage: 'PAID' },
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('dispatches scrubbed payload with AbortSignal when POSTHOG_API_KEY is set', async () => {
    process.env.POSTHOG_API_KEY = 'phc_test_key_for_unit';
    process.env.POSTHOG_HOST = 'https://us.i.posthog.com';
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchSpy);

    dispatchAnalyticsEvent({
      event: 'rx_kyc_passed',
      distinctId: 'patient@secret.test',
      properties: {
        prescriptionId: '550e8400-e29b-41d4-a716-446655440001',
        nik: '3171012345670099',
        stage: 'KYC_PASSED',
      },
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://us.i.posthog.com/capture/');
    expect(init.signal).toBeDefined();
    const payload = JSON.parse(String(init.body)) as {
      distinct_id: string;
      properties: Record<string, unknown>;
    };
    expect(payload.distinct_id).toBe('anonymous');
    expect(payload.properties.stage).toBe('KYC_PASSED');
    expect(payload.properties.nik).toBeUndefined();
    expect(payload.properties.$process_person_profile).toBe(false);
  });
});

describe('report export helpers', () => {
  it('neutralizes CSV formula injection prefixes and escapes RFC 4180 characters', () => {
    expect(neutralizeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(neutralizeCsvCell('+1+1')).toBe("'+1+1");
    expect(neutralizeCsvCell('-100')).toBe("'-100");
    expect(neutralizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(neutralizeCsvCell('\tHYPERLINK("x")')).toBe("'\tHYPERLINK(\"x\")".replace(/"/g, '""').replace(/^/, '"') + '"');
    expect(neutralizeCsvCell('\r=1')).toBe('"\'\r=1"');
    expect(neutralizeCsvCell('Acme, "Pharma"')).toBe('"Acme, ""Pharma"""');
    expect(neutralizeCsvCell('plain text')).toBe('plain text');
    expect(neutralizeCsvCell(null)).toBe('');

    const csv = buildCsv(['Name', 'Amount'], [['=CMD()', 15000]]);
    expect(csv).toBe("Name,Amount\r\n'=CMD(),15000");
  });

  it('escapes HTML entities strictly to prevent script injection', () => {
    const escaped = escapeHtml(`<script>alert("xss" & '1')</script>`);
    expect(escaped).toBe('&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;');
    expect(escaped).not.toContain('<script>');
  });

  it('formats UTC report filenames cleanly', () => {
    expect(buildReportFilenameUtc('SALES_REVENUE_IDR', 'CSV', new Date('2026-12-29T23:59:59Z'))).toBe(
      'sales-revenue-idr-report-2026-12-29.csv',
    );
    expect(
      buildReportFilenameUtc('ORDER_FULFILLMENT', 'PRINTABLE_HTML_PDF', new Date('2026-12-29T00:00:00Z')),
    ).toBe('order-fulfillment-report-2026-12-29.html');
  });
});
