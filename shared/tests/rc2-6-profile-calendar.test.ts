import { describe, expect, it } from 'vitest';
import {
  OTP_PURPOSES,
  buildAppointmentIcs,
  buildGoogleCalendarUrl,
  emailChangeConfirmSchema,
  emailChangeRequestSchema,
  escapeIcsText,
  formatIcsUtc,
  passwordChangeSchema,
  phoneChangeConfirmSchema,
  phoneChangeRequestSchema,
  sanitizeCalendarFilenameSegment,
} from '../src/index.js';

describe('Wave rc2-6 shared profile security schemas', () => {
  it('includes PHONE_CHANGE in OTP_PURPOSES', () => {
    expect(OTP_PURPOSES).toContain('EMAIL_CHANGE');
    expect(OTP_PURPOSES).toContain('PHONE_CHANGE');
  });

  it('validates email change request and confirm schemas', () => {
    expect(
      emailChangeRequestSchema.safeParse({
        currentPassword: 'OldPassword!2026',
        newEmail: '  New.User@Example.COM ',
      }),
    ).toMatchObject({
      success: true,
      data: { newEmail: 'new.user@example.com' },
    });

    expect(
      emailChangeRequestSchema.safeParse({
        currentPassword: 'OldPassword!2026',
        newEmail: 'not-an-email',
      }).success,
    ).toBe(false);

    expect(
      emailChangeConfirmSchema.safeParse({
        newEmail: 'new.user@example.com',
        otpCode: '123456',
      }).success,
    ).toBe(true);

    expect(
      emailChangeConfirmSchema.safeParse({
        newEmail: 'new.user@example.com',
        otpCode: '12ab56',
      }).success,
    ).toBe(false);

    expect(
      emailChangeConfirmSchema.safeParse({
        newEmail: 'new.user@example.com',
        otpCode: '12345',
      }).success,
    ).toBe(false);
  });

  it('validates phone change request and confirm schemas strictly numeric', () => {
    expect(
      phoneChangeRequestSchema.safeParse({
        currentPassword: 'OldPassword!2026',
        newPhone: '+6281234567890',
      }),
    ).toMatchObject({
      success: true,
      data: { newPhone: '081234567890' },
    });

    expect(
      phoneChangeRequestSchema.safeParse({
        currentPassword: 'OldPassword!2026',
        newPhone: '0812abc67890',
      }).success,
    ).toBe(false);

    expect(
      phoneChangeConfirmSchema.safeParse({
        newPhone: '081234567890',
        otpCode: '654321',
      }).success,
    ).toBe(true);

    expect(
      phoneChangeConfirmSchema.safeParse({
        newPhone: '081234567890',
        otpCode: '6543219',
      }).success,
    ).toBe(false);
  });

  it('enforces strongPasswordSchema, confirmation match, and no reuse without trimming', () => {
    const valid = passwordChangeSchema.safeParse({
      currentPassword: 'OldPassword!2026',
      newPassword: '  NewStrong!2027  ',
      confirmPassword: '  NewStrong!2027  ',
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.newPassword).toBe('  NewStrong!2027  ');
    }

    expect(
      passwordChangeSchema.safeParse({
        currentPassword: 'OldPassword!2026',
        newPassword: 'weak',
        confirmPassword: 'weak',
      }).success,
    ).toBe(false);

    expect(
      passwordChangeSchema.safeParse({
        currentPassword: 'OldPassword!2026',
        newPassword: 'OldPassword!2026',
        confirmPassword: 'OldPassword!2026',
      }).success,
    ).toBe(false);

    expect(
      passwordChangeSchema.safeParse({
        currentPassword: 'OldPassword!2026',
        newPassword: 'NewStrong!2027',
        confirmPassword: 'Different!2027',
      }).success,
    ).toBe(false);
  });
});

describe('Wave rc2-6 calendar URL & RFC 5545 .ics helpers', () => {
  it('converts WIB (+07:00) timestamps accurately to UTC ICS format', () => {
    expect(formatIcsUtc('2026-12-20T09:00:00+07:00')).toBe('20261220T020000Z');
    expect(formatIcsUtc('2026-12-20T09:30:00+07:00')).toBe('20261220T023000Z');
  });

  it('escapes RFC 5545 special characters and blocks CRLF injection', () => {
    expect(escapeIcsText('Dr. A; B, C\\D\r\nSUMMARY:Injected\nLine2')).toBe(
      'Dr. A\\; B\\, C\\\\D\\nSUMMARY:Injected\\nLine2',
    );
    expect(sanitizeCalendarFilenameSegment('APT-20261220;evil\r\n../x')).toBe(
      'APT-20261220evilx',
    );
  });

  it('builds a Google Calendar TEMPLATE URL with WIB->UTC dates and minimal PII-safe copy', () => {
    const url = buildGoogleCalendarUrl({
      appointmentRef: 'APT-20261220-AABB11',
      doctorName: 'Dr. Clara Wijaya, Sp.PD',
      specialtyName: 'Internal Medicine',
      slotStartAt: '2026-12-20T09:00:00+07:00',
      slotEndAt: '2026-12-20T09:30:00+07:00',
      location: 'Clinic Fourteens, Jl. Kesehatan No. 14, Jakarta Selatan',
    });

    expect(url.startsWith('https://calendar.google.com/calendar/render?action=TEMPLATE&')).toBe(
      true,
    );
    const parsed = new URL(url);
    expect(parsed.searchParams.get('action')).toBe('TEMPLATE');
    expect(parsed.searchParams.get('dates')).toBe('20261220T020000Z/20261220T023000Z');
    expect(parsed.searchParams.get('text')).toContain('Dr. Clara Wijaya, Sp.PD');
    expect(parsed.searchParams.get('details')).toContain('APT-20261220-AABB11');
    expect(parsed.searchParams.get('details')).not.toMatch(/3174[0-9]{12}/);
  });

  it('builds RFC 5545 valid .ics payload without CRLF injection or raw PII', () => {
    const ics = buildAppointmentIcs({
      id: '11111111-2222-3333-4444-555555555555',
      appointmentRef: 'APT-20261220-AABB11',
      doctorName: 'Dr. Clara; Wijaya\r\nORGANIZER:evil@x.com',
      specialtyName: 'Internal, Medicine',
      slotStartAt: '2026-12-20T09:00:00+07:00',
      slotEndAt: '2026-12-20T09:30:00+07:00',
      location: 'Clinic Fourteens, Jl. Kesehatan No. 14, Jakarta Selatan',
      dtStamp: '2026-12-15T10:00:00Z',
    });

    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
    expect(ics).toContain('DTSTAMP:20261215T100000Z\r\n');
    expect(ics).toContain('DTSTART:20261220T020000Z\r\n');
    expect(ics).toContain('DTEND:20261220T023000Z\r\n');
    expect(ics).toContain('SUMMARY:Clinic Fourteens Visit - Dr. Clara\\; Wijaya\\nORGANIZER:evil@x.com');
    expect(ics).not.toContain('\r\nORGANIZER:evil@x.com');
    expect(ics).toContain('UID:11111111-2222-3333-4444-555555555555@clinicfourteens.id\r\n');
  });
});
