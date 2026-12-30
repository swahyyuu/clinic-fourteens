export default function FaqLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading frequently asked questions"
      className="mx-auto max-w-[960px] space-y-5 px-4 pb-10 pt-10 sm:px-6 lg:pt-14"
    >
      <span className="sr-only">Loading frequently asked questions</span>
      <div className="cf-skeleton h-8 w-48 rounded-md" />
      <div className="cf-skeleton h-4 w-80 max-w-full rounded-pill" />
      <div className="space-y-3 pt-2">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="cf-skeleton h-14 w-full rounded-lg border border-cf-border"
          />
        ))}
      </div>
    </div>
  );
}
