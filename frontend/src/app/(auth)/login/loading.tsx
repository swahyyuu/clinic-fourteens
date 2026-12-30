import { SkeletonFormCard } from '@/components/ui/UiStates';

export default function LoginLoading() {
  return (
    <div className="mx-auto max-w-[460px] px-4 py-12">
      <SkeletonFormCard fields={2} label="Loading sign in" />
    </div>
  );
}
