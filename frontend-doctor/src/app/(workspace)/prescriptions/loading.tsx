import { LoadingSkeleton, SkeletonTable } from '@/components/ui/UiStates';

export default function DoctorPrescriptionsLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading E-Prescriptions" className="space-y-5">
      <span className="sr-only">Loading E-Prescriptions</span>
      <LoadingSkeleton heightClass="h-20" label="Loading prescription header" />
      <SkeletonTable rows={5} label="Loading prescription records" />
    </div>
  );
}
