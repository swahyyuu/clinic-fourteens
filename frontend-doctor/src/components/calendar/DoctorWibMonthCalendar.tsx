'use client';

import { ArrowRight, CalendarClock, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  getAppointmentStatusMeta,
  getTodayWibDateIso,
  type DoctorCalendarAppointment,
  type DoctorScheduleBlock,
} from '@/lib/appointments-api';

interface DoctorWibMonthCalendarProps {
  appointments: DoctorCalendarAppointment[];
  blocks: DoctorScheduleBlock[];
  breakBlocked: boolean;
  selectedDate: string;
  onSelectDate: (dateIso: string) => void;
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const STATUS_DOT_COLOR: Record<string, string> = {
  CONFIRMED_PAID: 'bg-[#15803D]',
  CHECKED_IN: 'bg-[#2563EB]',
  AWAITING_PAYMENT_24H: 'bg-[#D97706]',
  PENDING_DOCTOR_CONFIRM: 'bg-[#0284C7]',
  COMPLETED: 'bg-[#64748B]',
  NO_SHOW: 'bg-[#DC2626]',
  DECLINED_BY_DOCTOR: 'bg-[#DC2626]',
  EXPIRED_UNPAID: 'bg-[#94A3B8]',
  CANCELLED_UNPAID: 'bg-[#94A3B8]',
  CANCELLED_SYSTEM: 'bg-[#DC2626]',
};

function formatMonthHeading(year: number, monthIndex: number): string {
  const dt = new Date(Date.UTC(year, monthIndex, 15));
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function buildMonthCells(year: number, monthIndex: number): Array<{
  dateIso: string | null;
  dayNum: number | null;
}> {
  const firstDay = new Date(Date.UTC(year, monthIndex, 1));
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const startOffset = (firstDay.getUTCDay() + 6) % 7;

  const cells: Array<{ dateIso: string | null; dayNum: number | null }> = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push({ dateIso: null, dayNum: null });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({
      dateIso: `${year}-${pad2(monthIndex + 1)}-${pad2(d)}`,
      dayNum: d,
    });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ dateIso: null, dayNum: null });
  }
  return cells;
}

export function DoctorWibMonthCalendar({
  appointments,
  blocks,
  breakBlocked,
  selectedDate,
  onSelectDate,
}: DoctorWibMonthCalendarProps) {
  const todayWib = useMemo(() => getTodayWibDateIso(Date.now()), []);
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : todayWib;
  const [viewYear, setViewYear] = useState(() => Number(anchor.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => Number(anchor.slice(5, 7)) - 1);

  const itemsByDate = useMemo(() => {
    const map = new Map<string, DoctorCalendarAppointment[]>();
    for (const appt of appointments) {
      const list = map.get(appt.slotDateWib) ?? [];
      list.push(appt);
      map.set(appt.slotDateWib, list);
    }
    return map;
  }, [appointments]);

  const blocksByDate = useMemo(() => {
    const map = new Map<string, DoctorScheduleBlock[]>();
    for (const b of blocks) {
      const list = map.get(b.blockDate) ?? [];
      list.push(b);
      map.set(b.blockDate, list);
    }
    return map;
  }, [blocks]);

  const cells = useMemo(() => buildMonthCells(viewYear, viewMonth), [viewYear, viewMonth]);
  const selectedDayItems = useMemo(
    () =>
      (itemsByDate.get(selectedDate) ?? [])
        .slice()
        .sort((a, b) => a.slotTimeWib.localeCompare(b.slotTimeWib)),
    [itemsByDate, selectedDate],
  );
  const selectedDayBlocks = blocksByDate.get(selectedDate) ?? [];

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    setViewYear(Number(todayWib.slice(0, 4)));
    setViewMonth(Number(todayWib.slice(5, 7)) - 1);
    onSelectDate(todayWib);
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12" data-testid="doctor-wib-month-calendar">
      <section className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card sm:p-5 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              data-testid="doctor-calendar-month-heading"
              className="font-display text-base font-bold text-cf-ink sm:text-lg"
            >
              {formatMonthHeading(viewYear, viewMonth)}
            </h2>
            <span className="rounded-pill border border-cf-border-strong bg-cf-cyan/70 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-cf-navy">
              WIB (GMT+7)
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="doctor-calendar-prev-month"
              onClick={goPrevMonth}
              aria-label="Previous month"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              data-testid="doctor-calendar-today"
              onClick={goToday}
              className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
            >
              Today
            </button>
            <button
              type="button"
              data-testid="doctor-calendar-next-month"
              onClick={goNextMonth}
              aria-label="Next month"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 pb-2 text-center text-[11px] font-semibold text-cf-muted">
          {WEEKDAY_LABELS.map((day) => (
            <div key={day} className="py-1">
              {day}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1" role="grid" aria-label="Doctor WIB month grid">
          {cells.map((cell, idx) => {
            if (!cell.dateIso || cell.dayNum === null) {
              return <div key={`blank-${idx}`} className="min-h-[3.25rem] rounded-md bg-transparent" />;
            }
            const dayItems = itemsByDate.get(cell.dateIso) ?? [];
            const dayBlocks = blocksByDate.get(cell.dateIso) ?? [];
            const isSelected = cell.dateIso === selectedDate;
            const isToday = cell.dateIso === todayWib;
            const fullDayBlocked = dayBlocks.some((b) => b.slotStartTime === null);

            return (
              <button
                key={cell.dateIso}
                type="button"
                data-testid={`doctor-calendar-day-${cell.dateIso}`}
                aria-pressed={isSelected}
                aria-label={`${cell.dateIso}${dayItems.length > 0 ? `, ${dayItems.length} visit(s)` : ''}${fullDayBlocked ? ', full day blocked' : ''}`}
                onClick={() => onSelectDate(cell.dateIso!)}
                className={`flex min-h-[3.25rem] flex-col items-start justify-between rounded-md border p-1.5 text-left transition-colors duration-micro ${
                  isSelected
                    ? 'border-cf-navy bg-cf-sky/75 text-cf-navy'
                    : fullDayBlocked
                      ? 'border-[#FECACA] bg-[#FEE2E2]/45 text-[#7F1D1D] hover:bg-[#FEE2E2]/70'
                      : isToday
                        ? 'border-cf-navy/40 bg-cf-cyan/45 text-cf-navy hover:bg-cf-cyan/70'
                        : 'border-cf-border bg-white text-cf-ink hover:bg-cf-cyan/30'
                }`}
              >
                <span className="font-mono text-xs font-semibold tabular-nums">{cell.dayNum}</span>
                <div className="flex w-full flex-wrap items-center gap-1">
                  {dayItems.slice(0, 3).map((item) => (
                    <span
                      key={item.id}
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT_COLOR[item.status] ?? 'bg-cf-navy'}`}
                    />
                  ))}
                  {dayItems.length > 0 ? (
                    <span className="ml-auto font-mono text-[10px] font-bold tabular-nums">
                      {dayItems.length}
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section
        aria-label={`Agenda for ${selectedDate}`}
        data-testid="doctor-calendar-agenda"
        className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card sm:p-5 lg:col-span-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cf-border pb-3">
          <div>
            <h3 className="font-display text-sm font-bold text-cf-ink">Selected Day Agenda</h3>
            <p className="font-mono text-xs text-cf-muted tabular-nums">{selectedDate} (WIB)</p>
          </div>
          <span
            data-testid="doctor-calendar-break-indicator"
            className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
              breakBlocked
                ? 'bg-cf-apricot text-cf-umber'
                : 'bg-[#DCFCE7] text-[#14532D]'
            }`}
          >
            <Clock className="h-3 w-3" aria-hidden="true" />
            <span>11:30–13:00 {breakBlocked ? 'Break Blocked' : 'Break Open'}</span>
          </span>
        </div>

        {selectedDayBlocks.length > 0 ? (
          <div className="mt-3 rounded-md border border-[#FECACA] bg-[#FEE2E2]/45 px-3 py-2 text-xs text-[#7F1D1D]">
            {selectedDayBlocks.map((b) => (
              <p key={b.id} className="font-medium">
                Blocked: {b.slotStartTime ? `${b.slotStartTime} WIB` : 'Full Date'}
                {b.reason ? ` — ${b.reason}` : ''}
              </p>
            ))}
          </div>
        ) : null}

        {selectedDayItems.length === 0 ? (
          <div className="mt-4 flex flex-col items-center justify-center rounded-md border border-dashed border-cf-border-strong bg-white px-4 py-8 text-center">
            <CalendarClock className="h-5 w-5 text-cf-muted" aria-hidden="true" />
            <p className="mt-2 text-xs font-semibold text-cf-ink">No visits on {selectedDate}</p>
            <p className="mt-0.5 text-[11px] text-cf-muted">
              Click any date with dots or change the month to review scheduled visits.
            </p>
          </div>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {selectedDayItems.map((appt) => {
              const meta = getAppointmentStatusMeta(appt.status);
              return (
                <li key={appt.id}>
                  <Link
                    href={`/appointments/${appt.id}`}
                    data-testid={`doctor-agenda-link-${appt.id}`}
                    className="block rounded-md border border-cf-border bg-white p-3 no-underline transition-colors duration-micro hover:border-cf-navy/40 hover:bg-cf-cyan/25"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-cf-navy tabular-nums">
                        {appt.slotTimeWib} WIB · {appt.appointmentRef}
                      </span>
                      <span className={`rounded-pill border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}>
                        {meta.label}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-cf-ink">{appt.patientName}</p>
                        <p className="truncate text-[11px] text-cf-muted">{appt.visitReason}</p>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-cf-navy" aria-hidden="true" />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
