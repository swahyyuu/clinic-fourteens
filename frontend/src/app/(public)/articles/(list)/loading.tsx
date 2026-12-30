import { SkeletonCardGrid } from '@/components/ui/UiStates';

export default function ArticlesLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading health articles"
      className="mx-auto max-w-[1100px] space-y-6 px-4 pb-8 pt-10 sm:px-6 lg:pt-14"
    >
      <span className="sr-only">Loading health articles</span>
      <div className="cf-skeleton h-6 w-32 rounded-pill" />
      <div className="cf-skeleton h-9 w-64 rounded-md" />
      <div className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="cf-skeleton h-10 w-full rounded-pill" />
        <div className="mt-4 flex flex-wrap gap-2">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="cf-skeleton h-8 w-24 rounded-pill" />
          ))}
        </div>
      </div>
      <SkeletonCardGrid
        count={4}
        colsClass="grid-cols-1 gap-5 md:grid-cols-2"
        cardHeightClass="h-52"
        label="Loading article cards"
      />
    </div>
  );
}
