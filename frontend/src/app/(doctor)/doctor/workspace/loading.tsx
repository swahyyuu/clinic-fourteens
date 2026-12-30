import { SkeletonKpiStrip, SkeletonTable } from '@/components/ui/UiStates';

export default function DoctorWorkspaceLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading doctor workspace"
      className="space-y-6"
    >
      <span className="sr-only">Loading doctor workspace</span>
      <SkeletonKpiStrip count={3} label="Loading clinical queue metrics" />
      <SkeletonTable rows={5} label="Loading workspace queue" />
    </div>
  );
}
