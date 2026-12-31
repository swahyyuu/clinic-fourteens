'use client';

import {
  buildGoogleCalendarUrl,
  formatIdr,
  isAppointmentCalendarExportable,
} from '@clinic-fourteens/shared';
import { CalendarPlus, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  getAppointmentStatusMeta,
  getTodayWibDateIso,
  type AppointmentItem,
} from '@/lib/appointments-api';

interface AppointmentsWibCalendarProps {
  items: AppointmentItem[];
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
  // Convert Sunday=0..Saturday=6 into Monday=0..Sunday=6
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

export function AppointmentsWibCalendar({ items }: AppointmentsWibCalendarProps) {
  const todayWib = useMemo(() => getTodayWibDateIso(Date.now()), []);
  const initialDate = useMemo(() => {
    const firstItemDate = items[0]?.slotDateWib;
    return firstItemDate && /^\d{4}-\d{2}-\d{2}$/.test(firstItemDate) ? firstItemDate : todayWib;
  }, [items, todayWib]);

  const [viewYear, setViewYear] = useState(() => Number(initialDate.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => Number(initialDate.slice(5, 7)) - 1);
  const [selectedDate, setSelectedDate] = useState<string>(initialDate);

  const itemsByDate = useMemo(() => {
    const map = new Map<string, AppointmentItem[]>();
    for (const appt of items) {
      const list = map.get(appt.slotDateWib) ?? [];
      list.push(appt);
      map.set(appt.slotDateWib, list);
    }
    return map;
  }, [items]);

  const cells = useMemo(() => buildMonthCells(viewYear, viewMonth), [viewYear, viewMonth]);
  const selectedDayItems = useMemo(
    () =>
      (itemsByDate.get(selectedDate) ?? []).slice().sort((a, b) =>
        a.slotTimeWib.localeCompare(b.slotTimeWib),
      ),
    [itemsByDate, selectedDate],
  );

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
    setSelectedDate(todayWib);
  };

  return (
    <div className="space-y-4" data-testid="appointments-wib-calendar">
      <section className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base font-bold text-cf-ink sm:text-lg">
              {formatMonthHeading(viewYear, viewMonth)}
            </h3>
            <span className="rounded-pill border border-cf-border-strong bg-cf-cyan/70 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-cf-navy">
              WIB (GMT+7)
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={goPrevMonth}
              aria-label="Previous month"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={goToday}
              className="rounded-pill border border-cf-border-strong bg-white px-3 py-1 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
            >
              Today
            </button>
            <button
              type="button"
              onClick={goNextMonth}
              aria-label="Next month"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-cf-muted">
          {WEEKDAY_LABELS.map((day) => (
            <div key={day} className="py-1">
              {day}
            </div>
          ))}
        </div>

        <div className="mt-1 grid grid-cols-7 gap-1" role="grid" aria-label="Appointments month calendar">
          {cells.map((cell, idx) => {
            if (!cell.dateIso || cell.dayNum === null) {
              return <div key={`empty-${idx}`} className="h-12 rounded-md sm:h-16" />;
            }
            const dayItems = itemsByDate.get(cell.dateIso) ?? [];
            const isSelected = cell.dateIso === selectedDate;
            const isToday = cell.dateIso === todayWib;
            return (
              <button
                key={cell.dateIso}
                type="button"
                data-testid={`calendar-day-${cell.dateIso}`}
                aria-pressed={isSelected}
                aria-label={`${cell.dateIso}, ${dayItems.length} appointment${dayItems.length === 1 ? '' : 's'}`}
                onClick={() => setSelectedDate(cell.dateIso!)}
                className={`flex h-12 flex-col items-center justify-start rounded-md border p-1 text-xs transition-colors duration-micro sm:h-16 sm:items-start sm:p-1.5 ${
                  isSelected
                    ? 'border-cf-navy bg-cf-sky/75 text-cf-navy font-bold'
                    : isToday
                      ? 'border-cf-border-strong bg-cf-cyan/40 text-cf-navy font-semibold'
                      : 'border-cf-border bg-white text-cf-ink hover:bg-cf-cyan/30'
                }`}
              >
                <span className="font-mono text-[11px] tabular-nums">{cell.dayNum}</span>
                {dayItems.length > 0 ? (
                  <span className="mt-auto flex flex-wrap items-center justify-center gap-1 sm:justify-start">
                    {dayItems.slice(0, 3).map((appt) => (
                      <span
                        key={appt.id}
                        title={`${appt.slotTimeWib} WIB — ${getAppointmentStatusMeta(appt.status).label}`}
                        className={`h-2 w-2 rounded-full ${STATUS_DOT_COLOR[appt.status] ?? 'bg-cf-navy'}`}
                      />
                    ))}
                    {dayItems.length > 3 ? (
                      <span className="font-mono text-[10px] text-cf-navy">+{dayItems.length - 3}</span>
                    ) : null}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      {/* Selected Day Agenda */}
      <section
        className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card sm:p-5"
        aria-label="Selected date agenda"
        data-testid="calendar-day-agenda"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-cf-border">
          <h4 className="font-display text-sm font-bold text-cf-ink sm:text-base">
            Agenda for <span className="font-mono tabular-nums">{selectedDate}</span> (WIB)
          </h4>
          <span className="text-xs text-cf-muted">
            {selectedDayItems.length} appointment{selectedDayItems.length === 1 ? '' : 's'}
          </span>
        </div>

        {selectedDayItems.length === 0 ? (
          <p className="py-6 text-center text-xs text-cf-muted">
            No appointments scheduled on this date matching your active filters.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {selectedDayItems.map((appt) => {
              const meta = getAppointmentStatusMeta(appt.status);
              const exportable = isAppointmentCalendarExportable(appt.status);
              const gcalUrl = exportable
                ? buildGoogleCalendarUrl({
                    id: appt.id,
                    appointmentRef: appt.appointmentRef,
                    doctorName: appt.doctorName,
                    specialtyName: appt.specialtyName,
                    slotStartAt: appt.slotStartAt,
                    slotEndAt: appt.slotEndAt,
                  })
                : null;
              return (
                <li
                  key={appt.id}
                  className="rounded-md border border-cf-border bg-white p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-cf-navy tabular-nums">
                          {appt.appointmentRef}
                        </span>
                        <span
                          className={`rounded-pill border px-2 py-0.5 text-[11px] font-semibold ${meta.className}`}
                        >
                          {meta.label}
                        </span>
                      </div>
                      <Link
                        href={`/account/appointments/${appt.id}`}
                        className="block font-display text-sm font-bold text-cf-ink no-underline hover:text-cf-navy hover:no-underline"
                      >
                        {appt.doctorName} · {appt.specialtyName}
                      </Link>
                      <p className="font-mono text-xs text-cf-muted tabular-nums">{appt.slotLabelWib}</p>
                    </div>
                    <span className="font-mono text-sm font-bold text-cf-ink tabular-nums">
                      {formatIdr(appt.finalFeeIdr ?? appt.feeIdr)}
                    </span>
                  </div>

                  {exportable && gcalUrl ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <a
                        href={gcalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover hover:no-underline"
                      >
                        <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add to Google Calendar</span>
                      </a>
                      <a
                        href={`/api/account/appointments/${appt.id}/calendar.ics`}
                        className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-cf-surface px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-cyan/60 hover:no-underline"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download .ics</span>
                      </a>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
