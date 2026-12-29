import crypto from 'node:crypto';
import { getWibClock } from '../public-seo/helpers.js';

export const APPOINTMENT_DURATION_MS = 30 * 60 * 1000;
export const APPOINTMENT_HOLD_MS = 24 * 60 * 60 * 1000;
export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export const ACTIVE_APPOINTMENT_STATUSES = [
  'PENDING_DOCTOR_CONFIRM',
  'AWAITING_PAYMENT_24H',
  'CONFIRMED_PAID',
  'CHECKED_IN',
] as const;

export const UNPAID_CANCELLABLE_APPOINTMENT_STATUSES = [
  'PENDING_DOCTOR_CONFIRM',
  'AWAITING_PAYMENT_24H',
] as const;

export const PAID_APPOINTMENT_STATUSES = [
  'CONFIRMED_PAID',
  'CHECKED_IN',
  'COMPLETED',
  'NO_SHOW',
] as const;

// 09:00..15:30 start times -> 14 slots/day (11 when 11:30-13:00 break is blocked)
export const ALL_DAILY_SLOT_TIMES = [
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '12:00',
  '12:30',
  '13:00',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
] as const;

export const BREAK_SLOT_TIMES = new Set(['11:30', '12:00', '12:30']);

const DATE_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidCalendarDateIso(dateIso: string): boolean {
  const m = DATE_ISO_RE.exec(dateIso);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() + 1 === month &&
    probe.getUTCDate() === day
  );
}

export function addDaysToDateIso(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function getEarliestBookableDateWib(now: Date = new Date()): string {
  const todayWib = getWibClock(now).dateIso;
  return addDaysToDateIso(todayWib, 2);
}

export function isDateAtLeastTwoDaysAheadWib(dateIso: string, now: Date = new Date()): boolean {
  if (!isValidCalendarDateIso(dateIso)) return false;
  return dateIso >= getEarliestBookableDateWib(now);
}

export interface DailyWibSlotBoundary {
  dateWib: string;
  startTime: string;
  endTime: string;
  startAtIso: string;
  endAtIso: string;
  startMs: number;
  endMs: number;
  isBreakWindow: boolean;
}

export function wibDateTimeToUtcDate(dateIso: string, timeHHMM: string): Date {
  return new Date(`${dateIso}T${timeHHMM}:00+07:00`);
}

export function formatSlotEndTime(startTime: string): string {
  const [hh, mm] = startTime.split(':').map(Number);
  const total = hh! * 60 + mm! + 30;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function buildDailyWibSlots(dateIso: string, breakBlocked: boolean): DailyWibSlotBoundary[] {
  const times = breakBlocked
    ? ALL_DAILY_SLOT_TIMES.filter((t) => !BREAK_SLOT_TIMES.has(t))
    : ALL_DAILY_SLOT_TIMES;

  return times.map((startTime) => {
    const startDate = wibDateTimeToUtcDate(dateIso, startTime);
    const endDate = new Date(startDate.getTime() + APPOINTMENT_DURATION_MS);
    return {
      dateWib: dateIso,
      startTime,
      endTime: formatSlotEndTime(startTime),
      startAtIso: startDate.toISOString(),
      endAtIso: endDate.toISOString(),
      startMs: startDate.getTime(),
      endMs: endDate.getTime(),
      isBreakWindow: BREAK_SLOT_TIMES.has(startTime),
    };
  });
}

export function isSlotStartValidWib(
  slotStart: Date,
  now: Date = new Date(),
):
  | { valid: true; dateWib: string; startTime: string; endAt: Date }
  | { valid: false; reason: string } {
  if (Number.isNaN(slotStart.getTime())) {
    return { valid: false, reason: 'Invalid appointment timestamp.' };
  }
  if (slotStart.getUTCSeconds() !== 0 || slotStart.getUTCMilliseconds() !== 0) {
    return { valid: false, reason: 'Appointment slots must align strictly to :00 or :30 minutes.' };
  }

  const wib = getWibClock(slotStart);
  const startTime = `${String(wib.hours).padStart(2, '0')}:${String(wib.minutes).padStart(2, '0')}`;
  if (!(ALL_DAILY_SLOT_TIMES as readonly string[]).includes(startTime)) {
    return {
      valid: false,
      reason: 'Appointments must start on a 30-minute boundary within 09:00-15:30 WIB.',
    };
  }

  if (!isDateAtLeastTwoDaysAheadWib(wib.dateIso, now)) {
    return {
      valid: false,
      reason: `Clinic appointments must be booked at least 2 calendar days in advance (earliest date: ${getEarliestBookableDateWib(now)} WIB).`,
    };
  }

  return {
    valid: true,
    dateWib: wib.dateIso,
    startTime,
    endAt: new Date(slotStart.getTime() + APPOINTMENT_DURATION_MS),
  };
}

export function normalizeDbTimeHHMM(raw: string | null): string | null {
  if (!raw) return null;
  return raw.slice(0, 5);
}

export function generateAppointmentRef(now: Date = new Date()): string {
  const datePart = getWibClock(now).dateIso.replaceAll('-', '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `APT-${datePart}-${rand}`;
}

export function getWibSlotDateAndTime(slotStart: Date | string): {
  dateWib: string;
  startTime: string;
  labelWib: string;
} {
  const dt = typeof slotStart === 'string' ? new Date(slotStart) : slotStart;
  const wib = getWibClock(dt);
  const startTime = `${String(wib.hours).padStart(2, '0')}:${String(wib.minutes).padStart(2, '0')}`;
  const endTime = formatSlotEndTime(startTime);
  return {
    dateWib: wib.dateIso,
    startTime,
    labelWib: `${wib.dateIso} ${startTime}-${endTime} WIB`,
  };
}
