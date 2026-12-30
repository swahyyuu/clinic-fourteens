export default function GuideLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading user guide"
      className="mx-auto max-w-[960px] space-y-5 px-4 pb-10 pt-10 sm:px-6 lg:pt-14"
    >
      <span className="sr-only">Loading user guide</span>
      <div className="cf-skeleton h-8 w-56 rounded-md" />
      <div className="cf-skeleton h-4 w-80 max-w-full rounded-pill" />
      <div className="space-y-3 pt-2">
        {Array.from({ length: 5 }).map((_, idx) => (
          <div
            key={idx}
            className="cf-skeleton h-16 w-full rounded-lg border border-cf-border"
          />
        ))}
      </div>
    </div>
  );
}
