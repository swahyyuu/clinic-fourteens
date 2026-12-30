import { SkeletonTable } from '@/components/ui/UiStates';

export default function AppointmentsRedirectLoading() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-10 sm:px-6">
      <SkeletonTable rows={4} label="Loading appointments" />
    </div>
  );
}
