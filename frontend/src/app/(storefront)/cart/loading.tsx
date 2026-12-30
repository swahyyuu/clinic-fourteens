import { SkeletonTable } from '@/components/ui/UiStates';

export default function CartLoading() {
  return (
    <div className="mx-auto max-w-[1100px] space-y-6 px-4 py-10 sm:px-6">
      <div className="cf-skeleton h-8 w-44 rounded-md" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <SkeletonTable rows={3} label="Loading cart items" />
        </div>
        <div className="cf-skeleton h-64 rounded-lg border border-cf-border lg:col-span-4" />
      </div>
    </div>
  );
}
