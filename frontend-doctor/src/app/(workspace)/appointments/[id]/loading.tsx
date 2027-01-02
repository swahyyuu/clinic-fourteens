import { LoadingSkeleton } from '@/components/ui/UiStates';

export default function DoctorAppointmentDetailLoading() {
  return (
    <div className="space-y-4">
      <LoadingSkeleton heightClass="h-10 w-40" label="Loading navigation" />
      <LoadingSkeleton heightClass="h-44" label="Loading appointment summary" />
      <LoadingSkeleton heightClass="h-36" label="Loading fee snapshot and actions" />
    </div>
  );
}
