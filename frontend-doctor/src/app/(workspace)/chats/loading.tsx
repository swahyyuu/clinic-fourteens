import { LoadingSkeleton, SkeletonTable } from '@/components/ui/UiStates';

export default function DoctorChatsLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading live consultations" className="space-y-5">
      <span className="sr-only">Loading live consultations</span>
      <LoadingSkeleton heightClass="h-14" label="Loading active chat load" />
      <SkeletonTable rows={5} label="Loading consultation sessions" />
    </div>
  );
}
