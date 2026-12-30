import { SkeletonFormCard } from '@/components/ui/UiStates';

export default function AppointmentBookingLoading() {
  return (
    <div className="mx-auto max-w-[900px] px-4 pb-12 pt-10 sm:px-6 lg:pt-14">
      <SkeletonFormCard fields={4} label="Loading appointment booking" />
    </div>
  );
}
