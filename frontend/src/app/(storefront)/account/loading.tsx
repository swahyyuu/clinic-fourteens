import { SkeletonTable } from '@/components/ui/UiStates';

export default function AccountLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading account section" className="space-y-5">
      <span className="sr-only">Loading account section</span>
      <div className="cf-skeleton h-28 w-full rounded-lg border border-cf-border" />
      <SkeletonTable rows={5} label="Loading account records" />
    </div>
  );
}
