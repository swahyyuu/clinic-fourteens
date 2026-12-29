import { describe, expect, it } from 'vitest';
import { LocalDiskStorage } from '../../src/adapters/media-storage.adapter.js';
import {
  buildDailyWibSlots,
  getEarliestBookableDateWib,
  isDateAtLeastTwoDaysAheadWib,
  isSlotStartValidWib,
} from '../../src/modules/appointments/helpers.js';
import { isOnlineAlertCooldownElapsed } from '../../src/modules/doctor-workspace/helpers.js';

describe('Wave 1.7 unit: WIB appointments, slot math, signature keys & 4h cooldown', () => {
  it('generates 11 slots when break_blocked is true and 14 when false (09:00-16:00 WIB)', () => {
    const blocked = buildDailyWibSlots('2026-12-31', true);
    expect(blocked).toHaveLength(11);
    expect(blocked[0]?.startTime).toBe('09:00');
    expect(blocked[blocked.length - 1]?.startTime).toBe('15:30');
    expect(blocked.map((s) => s.startTime)).not.toContain('11:30');
    expect(blocked.map((s) => s.startTime)).not.toContain('12:00');
    expect(blocked.map((s) => s.startTime)).not.toContain('12:30');

    const open = buildDailyWibSlots('2026-12-31', false);
    expect(open).toHaveLength(14);
    expect(open.map((s) => s.startTime)).toContain('11:30');
    expect(open.map((s) => s.startTime)).toContain('12:00');
    expect(open.map((s) => s.startTime)).toContain('12:30');
    expect(open.every((s) => s.endMs - s.startMs === 30 * 60 * 1000)).toBe(true);
  });

  it('computes >= 2 calendar days advance strictly in Asia/Jakarta (WIB)', () => {
    // 2026-12-28 18:00 UTC === 2026-12-29 01:00 WIB
    const utcEvening = new Date('2026-12-28T18:00:00.000Z');
    expect(getEarliestBookableDateWib(utcEvening)).toBe('2026-12-31');
    expect(isDateAtLeastTwoDaysAheadWib('2026-12-29', utcEvening)).toBe(false);
    expect(isDateAtLeastTwoDaysAheadWib('2026-12-30', utcEvening)).toBe(false);
    expect(isDateAtLeastTwoDaysAheadWib('2026-12-31', utcEvening)).toBe(true);
    expect(isDateAtLeastTwoDaysAheadWib('2027-01-01', utcEvening)).toBe(true);
    expect(isDateAtLeastTwoDaysAheadWib('2026-12-32', utcEvening)).toBe(false);
    expect(isDateAtLeastTwoDaysAheadWib('bad-date', utcEvening)).toBe(false);
  });

  it('validates 30-min WIB slot boundaries strictly inside 09:00-15:30 start times', () => {
    const now = new Date('2026-12-29T03:00:00.000Z'); // 2026-12-29 10:00 WIB
    // Valid: 2026-12-31 10:00 WIB === 2026-12-31 03:00 UTC
    expect(isSlotStartValidWib(new Date('2026-12-31T03:00:00.000Z'), now)).toMatchObject({
      valid: true,
      dateWib: '2026-12-31',
      startTime: '10:00',
    });
    // Valid last slot: 15:30 WIB === 08:30 UTC
    expect(isSlotStartValidWib(new Date('2026-12-31T08:30:00.000Z'), now).valid).toBe(true);
    // Invalid: 16:00 WIB (ends at 16:30)
    expect(isSlotStartValidWib(new Date('2026-12-31T09:00:00.000Z'), now).valid).toBe(false);
    // Invalid: 08:30 WIB (before 09:00)
    expect(isSlotStartValidWib(new Date('2026-12-31T01:30:00.000Z'), now).valid).toBe(false);
    // Invalid: off-boundary :15
    expect(isSlotStartValidWib(new Date('2026-12-31T03:15:00.000Z'), now).valid).toBe(false);
    // Invalid: < 2 calendar days advance
    expect(isSlotStartValidWib(new Date('2026-12-30T03:00:00.000Z'), now).valid).toBe(false);
  });

  it('enforces exact 4-hour Doctor Online notification cooldown boundary', () => {
    const now = new Date('2026-12-29T10:00:00.000Z');
    expect(isOnlineAlertCooldownElapsed(null, now)).toBe(true);
    expect(isOnlineAlertCooldownElapsed(new Date('2026-12-29T06:00:00.001Z'), now)).toBe(false);
    expect(isOnlineAlertCooldownElapsed(new Date('2026-12-29T06:00:00.000Z'), now)).toBe(true);
    expect(isOnlineAlertCooldownElapsed(new Date('2026-12-29T05:59:59.000Z'), now)).toBe(true);
  });

  it('generates opaque signatures/<uuid>.webp keys outside public webroot', () => {
    const storage = new LocalDiskStorage('/tmp/test-media-dir');
    const key = storage.generateDoctorSignatureKey();
    expect(key).toMatch(/^signatures\/[0-9a-f-]{36}\.webp$/);
  });
});
