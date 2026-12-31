'use client';

import { AUDIT_STATUSES, type AuditStatus } from '@clinic-fourteens/shared';
import { Calendar, Search, ShieldCheck } from 'lucide-react';
import { useEffect, useId, useState } from 'react';

export interface AuditActorOption {
  id: string;
  label: string;
}

export interface AuditFilterState {
  statuses: AuditStatus[];
  fromUtc: string;
  toUtc: string;
  actorId: string;
}

export interface AuditFilterPresetBarProps {
  value: AuditFilterState;
  onChange: (next: AuditFilterState) => void;
  actors?: AuditActorOption[];
  maxRangeDays?: number;
  debounceMs?: number;
}

export function validateUtcDateRange(
  fromUtc: string,
  toUtc: string,
  maxRangeDays = 90,
): string | null {
  if (!fromUtc || !toUtc) return null;
  const start = Date.parse(`${fromUtc}T00:00:00Z`);
  const end = Date.parse(`${toUtc}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return 'Enter valid UTC dates.';
  if (end < start) return 'End date must be on or after start date.';
  const diffDays = Math.floor((end - start) / 86_400_000) + 1;
  if (diffDays > maxRangeDays) {
    return `Date range cannot exceed ${maxRangeDays} days (UTC inclusive).`;
  }
  return null;
}

const DEFAULT_ACTORS: AuditActorOption[] = [{ id: 'SYSTEM', label: 'System' }];

export function AuditFilterPresetBar({
  value,
  onChange,
  actors = DEFAULT_ACTORS,
  maxRangeDays = 90,
  debounceMs = 250,
}: AuditFilterPresetBarProps) {
  const fromId = useId();
  const toId = useId();
  const actorId = useId();
  const errorId = useId();

  const [actorQuery, setActorQuery] = useState(value.actorId);

  useEffect(() => {
    setActorQuery(value.actorId);
  }, [value.actorId]);

  useEffect(() => {
    if (actorQuery === value.actorId) return;
    const timer = window.setTimeout(() => {
      onChange({ ...value, actorId: actorQuery.trim() });
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [actorQuery, debounceMs, onChange, value]);

  const rangeError = validateUtcDateRange(value.fromUtc, value.toUtc, maxRangeDays);

  const toggleStatus = (status: AuditStatus) => {
    const exists = value.statuses.includes(status);
    const next = exists
      ? value.statuses.filter((item) => item !== status)
      : [...value.statuses, status];
    onChange({ ...value, statuses: next });
  };

  return (
    <div
      className="rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card"
      data-testid="audit-filter-preset-bar"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-semibold text-cf-ink">Status / Case</legend>
          <div className="flex flex-wrap gap-1.5">
            {AUDIT_STATUSES.map((status) => {
              const selected = value.statuses.includes(status);
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleStatus(status)}
                  className={`rounded-pill border px-3 py-1 font-mono text-xs font-semibold transition-colors duration-micro ${
                    selected
                      ? 'border-cf-navy bg-cf-sky text-cf-navy'
                      : 'border-cf-border-strong bg-white text-cf-muted hover:bg-cf-cyan/50 hover:text-cf-navy'
                  }`}
                >
                  {status}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div>
            <label htmlFor={fromId} className="mb-1 flex items-center gap-1 text-xs font-semibold text-cf-ink">
              <Calendar className="h-3.5 w-3.5 text-cf-muted" aria-hidden="true" />
              From (UTC)
            </label>
            <input
              id={fromId}
              type="date"
              value={value.fromUtc}
              aria-invalid={Boolean(rangeError)}
              aria-describedby={rangeError ? errorId : undefined}
              onChange={(event) => onChange({ ...value, fromUtc: event.target.value })}
              className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums sm:w-36"
            />
          </div>

          <div>
            <label htmlFor={toId} className="mb-1 block text-xs font-semibold text-cf-ink">
              To (UTC)
            </label>
            <input
              id={toId}
              type="date"
              value={value.toUtc}
              aria-invalid={Boolean(rangeError)}
              aria-describedby={rangeError ? errorId : undefined}
              onChange={(event) => onChange({ ...value, toUtc: event.target.value })}
              className="w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 font-mono text-xs text-cf-ink tabular-nums sm:w-36"
            />
          </div>

          <div>
            <label htmlFor={actorId} className="mb-1 flex items-center gap-1 text-xs font-semibold text-cf-ink">
              <ShieldCheck className="h-3.5 w-3.5 text-cf-muted" aria-hidden="true" />
              Actor (Opaque ID / System)
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cf-muted"
                aria-hidden="true"
              />
              <input
                id={actorId}
                type="text"
                list={`${actorId}-options`}
                value={actorQuery}
                onChange={(event) => setActorQuery(event.target.value)}
                placeholder="SYSTEM or opaque ID"
                className="w-full rounded-md border border-cf-border-strong bg-white py-1.5 pl-8 pr-2.5 font-mono text-xs text-cf-ink placeholder:text-cf-muted/70 sm:w-48"
              />
              <datalist id={`${actorId}-options`}>
                {actors.map((actor) => (
                  <option key={actor.id} value={actor.id}>
                    {actor.label}
                  </option>
                ))}
              </datalist>
            </div>
          </div>
        </div>
      </div>

      {rangeError ? (
        <p id={errorId} role="alert" className="mt-2.5 text-xs font-medium text-[#7F1D1D]">
          {rangeError}
        </p>
      ) : null}
    </div>
  );
}
