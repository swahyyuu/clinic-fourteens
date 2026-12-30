import { SkeletonFormCard } from '@/components/ui/UiStates';

export default function CheckoutLoading() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-10 sm:px-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <SkeletonFormCard fields={4} label="Loading checkout details" />
        </div>
        <div className="cf-skeleton h-72 rounded-lg border border-cf-border lg:col-span-5" />
      </div>
    </div>
  );
}
