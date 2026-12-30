import { SkeletonFormCard } from '@/components/ui/UiStates';

export default function ConsultationCheckoutLoading() {
  return (
    <div className="mx-auto max-w-[820px] px-4 py-10 sm:px-6">
      <SkeletonFormCard fields={3} label="Loading live consultation" />
    </div>
  );
}
