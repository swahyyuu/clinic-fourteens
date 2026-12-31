export default function CouponsTermsLoading() {
  return (
    <div className="mx-auto max-w-[1000px] space-y-6 px-4 py-10 sm:px-6">
      <div className="space-y-2">
        <div className="cf-skeleton h-4 w-44 rounded-md" />
        <div className="cf-skeleton h-8 w-80 rounded-md" />
        <div className="cf-skeleton h-4 w-96 max-w-full rounded-md" />
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="cf-skeleton h-72 rounded-lg border border-cf-border" />
        <div className="cf-skeleton h-72 rounded-lg border border-cf-border" />
      </div>
    </div>
  );
}
