import { SkeletonFormCard } from '@/components/ui/UiStates';

export default function RegisterLoading() {
  return (
    <div className="mx-auto max-w-[480px] px-4 py-12">
      <SkeletonFormCard fields={5} label="Loading registration" />
    </div>
  );
}
