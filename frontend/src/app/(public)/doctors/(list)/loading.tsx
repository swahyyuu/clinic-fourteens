import { SkeletonCardGrid } from '@/components/ui/UiStates';

export default function DoctorsLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading doctor lists"
      className="mx-auto max-w-[1200px] px-4 pb-10 pt-10 sm:px-6 lg:pt-14"
    >
      <span className="sr-only">Loading doctor lists</span>
      <div className="cf-skeleton h-6 w-36 rounded-pill" />
      <div className="cf-skeleton mt-3 h-9 w-52 rounded-md" />
      <div className="cf-skeleton mt-2 h-4 w-96 max-w-full rounded-pill" />
      <div className="mt-8 space-y-4 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="cf-skeleton h-10 flex-1 rounded-pill" />
          <div className="cf-skeleton h-10 w-28 rounded-pill" />
        </div>
        <div className="flex gap-2 overflow-hidden">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="cf-skeleton h-8 w-28 shrink-0 rounded-pill" />
          ))}
        </div>
      </div>
      <div className="mt-6">
        <SkeletonCardGrid
          count={6}
          colsClass="grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3"
          cardHeightClass="h-72"
          label="Loading specialist cards"
        />
      </div>
    </div>
  );
}
