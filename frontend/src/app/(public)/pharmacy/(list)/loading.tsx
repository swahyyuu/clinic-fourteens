import { SkeletonCardGrid } from '@/components/ui/UiStates';

export default function PharmacyCatalogLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading pharmacy catalog"
      className="mx-auto max-w-[1200px] px-4 pb-14 pt-8 sm:px-6"
    >
      <span className="sr-only">Loading pharmacy catalog</span>
      <div className="cf-skeleton h-3.5 w-44 rounded-pill" />
      <div className="cf-skeleton mt-3 h-8 w-56 rounded-md" />
      <div className="cf-skeleton mt-2 h-4 w-80 max-w-full rounded-pill" />
      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        <div className="cf-skeleton h-10 flex-1 rounded-pill" />
        <div className="cf-skeleton h-10 w-44 rounded-pill" />
      </div>
      <div className="mt-4 flex gap-2 overflow-hidden">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="cf-skeleton h-8 w-24 shrink-0 rounded-pill" />
        ))}
      </div>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="hidden space-y-4 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card lg:col-span-3 lg:block">
          <div className="cf-skeleton h-4 w-24 rounded-pill" />
          <div className="cf-skeleton h-28 w-full rounded-md" />
          <div className="cf-skeleton h-24 w-full rounded-md" />
          <div className="cf-skeleton h-16 w-full rounded-md" />
          <div className="cf-skeleton h-9 w-full rounded-pill" />
        </div>
        <div className="lg:col-span-9">
          <SkeletonCardGrid
            count={6}
            colsClass="grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3"
            cardHeightClass="h-80"
            label="Loading medicines"
          />
        </div>
      </div>
    </div>
  );
}
