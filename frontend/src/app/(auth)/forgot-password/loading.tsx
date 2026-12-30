import { SkeletonFormCard } from '@/components/ui/UiStates';

export default function ForgotPasswordLoading() {
  return (
    <div className="mx-auto max-w-[460px] px-4 py-12">
      <SkeletonFormCard fields={2} label="Loading password recovery" />
    </div>
  );
}
