import { AlertCircle, Inbox, Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';

export function LoadingSkeleton({
  heightClass = 'h-24',
  className = '',
  label = 'Loading content',
}: {
  heightClass?: string;
  className?: string;
  label?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className={`cf-skeleton w-full rounded-lg border border-cf-border ${heightClass} ${className}`}
    >
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function SkeletonCardGrid({
  count = 6,
  colsClass = 'grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3',
  cardHeightClass = 'h-64',
  label = 'Loading cards',
}: {
  count?: number;
  colsClass?: string;
  cardHeightClass?: string;
  label?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`grid ${colsClass}`}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className={`flex flex-col justify-between rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card ${cardHeightClass}`}
        >
          <div className="space-y-3">
            <div className="cf-skeleton h-28 w-full rounded-md" />
            <div className="cf-skeleton h-4 w-3/4 rounded-pill" />
            <div className="cf-skeleton h-3 w-1/2 rounded-pill" />
          </div>
          <div className="flex items-center justify-between pt-3">
            <div className="cf-skeleton h-4 w-20 rounded-pill" />
            <div className="cf-skeleton h-8 w-24 rounded-pill" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SkeletonKpiStrip({
  count = 4,
  label = 'Loading metrics',
}: {
  count?: 3 | 4;
  label?: string;
}) {
  const gridCols = count <= 3 ? 'sm:grid-cols-2 xl:grid-cols-3' : 'sm:grid-cols-2 xl:grid-cols-4';
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`grid grid-cols-1 gap-4 ${gridCols}`}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
          <div className="flex items-center justify-between">
            <div className="cf-skeleton h-3 w-24 rounded-pill" />
            <div className="cf-skeleton h-6 w-6 rounded-full" />
          </div>
          <div className="cf-skeleton mt-3 h-7 w-28 rounded-md" />
          <div className="cf-skeleton mt-2.5 h-3 w-36 rounded-pill" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({
  rows = 6,
  label = 'Loading table',
}: {
  rows?: number;
  label?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="overflow-hidden rounded-lg border border-cf-border bg-cf-surface shadow-card"
    >
      <span className="sr-only">{label}</span>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cf-border px-5 py-4">
        <div className="cf-skeleton h-5 w-44 rounded-pill" />
        <div className="flex gap-2">
          <div className="cf-skeleton h-9 w-40 rounded-pill" />
          <div className="cf-skeleton h-9 w-24 rounded-pill" />
        </div>
      </div>
      <div className="divide-y divide-cf-border">
        {Array.from({ length: rows }).map((_, idx) => (
          <div key={idx} className="grid grid-cols-4 items-center gap-4 px-5 py-4">
            <div className="cf-skeleton h-3.5 w-4/5 rounded-pill" />
            <div className="cf-skeleton h-3.5 w-3/5 rounded-pill" />
            <div className="cf-skeleton h-6 w-20 rounded-pill" />
            <div className="cf-skeleton ml-auto h-7 w-16 rounded-pill" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function SkeletonDetailPage({
  label = 'Loading details',
}: {
  label?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-6">
      <span className="sr-only">{label}</span>
      <div className="cf-skeleton h-4 w-56 rounded-pill" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card lg:col-span-5">
          <div className="cf-skeleton aspect-square max-h-80 w-full rounded-lg" />
        </div>
        <div className="space-y-4 rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card lg:col-span-7">
          <div className="cf-skeleton h-3 w-28 rounded-pill" />
          <div className="cf-skeleton h-8 w-3/4 rounded-md" />
          <div className="flex gap-2">
            <div className="cf-skeleton h-6 w-24 rounded-pill" />
            <div className="cf-skeleton h-6 w-28 rounded-pill" />
          </div>
          <div className="cf-skeleton h-10 w-44 rounded-md" />
          <div className="cf-skeleton h-28 w-full rounded-md" />
          <div className="flex gap-3 pt-2">
            <div className="cf-skeleton h-11 w-40 rounded-pill" />
            <div className="cf-skeleton h-11 w-32 rounded-pill" />
          </div>
        </div>
      </div>
      <div className="cf-skeleton h-44 w-full rounded-lg border border-cf-border" />
    </div>
  );
}

export function SkeletonFormCard({
  fields = 4,
  label = 'Loading form',
}: {
  fields?: number;
  label?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="space-y-5 rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card"
    >
      <span className="sr-only">{label}</span>
      <div className="space-y-2">
        <div className="cf-skeleton h-6 w-48 rounded-md" />
        <div className="cf-skeleton h-3.5 w-72 max-w-full rounded-pill" />
      </div>
      <div className="space-y-4">
        {Array.from({ length: fields }).map((_, idx) => (
          <div key={idx} className="space-y-1.5">
            <div className="cf-skeleton h-3 w-28 rounded-pill" />
            <div className="cf-skeleton h-10 w-full rounded-md" />
          </div>
        ))}
      </div>
      <div className="cf-skeleton h-11 w-full rounded-pill" />
    </div>
  );
}

export function SkeletonHeroSection({
  label = 'Loading page',
}: {
  label?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-10">
      <span className="sr-only">{label}</span>
      <div className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card sm:p-10 lg:p-14">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="cf-skeleton h-10 w-4/5 rounded-md" />
            <div className="cf-skeleton h-10 w-3/5 rounded-md" />
            <div className="cf-skeleton h-4 w-full rounded-pill" />
            <div className="cf-skeleton h-4 w-5/6 rounded-pill" />
            <div className="flex flex-wrap gap-3 pt-2">
              <div className="cf-skeleton h-11 w-40 rounded-pill" />
              <div className="cf-skeleton h-11 w-44 rounded-pill" />
            </div>
          </div>
          <div className="lg:col-span-5">
            <div className="cf-skeleton aspect-[4/3] w-full rounded-lg" />
          </div>
        </div>
      </div>
      <SkeletonCardGrid count={3} cardHeightClass="h-48" label="Loading highlights" />
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className = '',
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-lg border border-cf-border bg-cf-surface px-6 py-12 text-center shadow-card ${className}`}
    >
      <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-cf-cyan text-cf-navy">
        {icon ?? <Inbox className="h-5 w-5" aria-hidden="true" />}
      </div>
      <h3 className="font-display text-base font-semibold text-cf-ink">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-cf-muted">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function ValidationErrorBanner({
  id,
  message,
  className = '',
}: {
  id?: string;
  message: string;
  className?: string;
}) {
  return (
    <div
      id={id}
      role="alert"
      className={`flex items-start gap-2.5 rounded-md border border-[#FECACA] bg-[#FEE2E2] px-3.5 py-2.5 text-sm text-[#7F1D1D] ${className}`}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function ApiErrorBanner({
  title = 'Unable to load this section',
  message = 'Please try again in a moment.',
  onRetry,
  className = '',
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={`flex flex-col items-start justify-between gap-3 rounded-lg border border-[#F5C690] bg-cf-apricot px-4 py-3.5 text-cf-umber sm:flex-row sm:items-center ${className}`}
    >
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold">{title}</p>
          <p className="text-xs opacity-90">{message}</p>
        </div>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-pill border border-cf-umber/25 bg-cf-surface px-3.5 py-1.5 text-xs font-semibold text-cf-umber transition-colors duration-micro hover:bg-cf-apricot-hover"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Try Again
        </button>
      ) : null}
    </div>
  );
}

export function PermissionGuardState({
  title = 'Sign in required',
  description = 'You do not have permission to view this page with your current session.',
  action,
  className = '',
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="region"
      aria-label={title}
      className={`flex flex-col items-center justify-center rounded-lg border border-cf-border bg-cf-surface px-6 py-14 text-center shadow-card ${className}`}
    >
      <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-cf-apricot text-cf-umber">
        <Lock className="h-5 w-5" aria-hidden="true" />
      </div>
      <h2 className="font-display text-lg font-bold text-cf-ink">{title}</h2>
      <p className="mt-1.5 max-w-md text-sm text-cf-muted">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
