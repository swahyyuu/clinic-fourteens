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
      aria-label={label}
      className={`cf-skeleton w-full rounded-lg border border-cf-border ${heightClass} ${className}`}
    >
      <span className="sr-only">{label}</span>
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
