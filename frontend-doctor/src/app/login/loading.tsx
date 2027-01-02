import { SkeletonFormCard } from '@/components/ui/UiStates';

export default function DoctorLoginLoading() {
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <SkeletonFormCard fields={2} label="Loading specialist sign in" />
    </div>
  );
}
