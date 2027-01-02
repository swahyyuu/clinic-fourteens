import { SkeletonKpiStrip, SkeletonTable } from '@/components/ui/UiStates';

export default function OpsConsoleLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading operations module" className="space-y-6">
      <span className="sr-only">Loading operations module</span>
      <SkeletonKpiStrip count={4} label="Loading operational metrics" />
      <SkeletonTable rows={6} label="Loading operational records" />
    </div>
  );
}
