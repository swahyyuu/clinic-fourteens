import { SkeletonHeroSection } from '@/components/ui/UiStates';

export default function PublicLoading() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-8 pt-8 sm:px-6 lg:pt-12">
      <SkeletonHeroSection label="Loading Clinic Fourteens" />
    </div>
  );
}
