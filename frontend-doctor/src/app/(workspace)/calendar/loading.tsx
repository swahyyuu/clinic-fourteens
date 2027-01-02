import { LoadingSkeleton, SkeletonTable } from '@/components/ui/UiStates';

export default function DoctorCalendarLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading appointment calendar" className="space-y-5">
      <span className="sr-only">Loading appointment calendar</span>
      <LoadingSkeleton heightClass="h-16" label="Loading calendar controls" />
      <SkeletonTable rows={6} label="Loading 30-minute WIB slots" />
    </div>
  );
}
