import { LoadingSkeleton } from '@/components/ui/UiStates';

export default function DoctorProfileLoading() {
  return (
    <div className="space-y-6">
      <LoadingSkeleton heightClass="h-28" label="Loading doctor profile header" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <LoadingSkeleton heightClass="h-64" label="Loading profile details form" />
        <LoadingSkeleton heightClass="h-64" label="Loading credential submissions" />
      </div>
    </div>
  );
}
