export default function CredentialViewerLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading verified credential preview"
      className="mx-auto max-w-[900px] space-y-4 px-4 py-10"
    >
      <span className="sr-only">Loading verified credential preview</span>
      <div className="cf-skeleton h-8 w-64 rounded-md" />
      <div className="cf-skeleton h-[560px] w-full rounded-lg border border-cf-border" />
    </div>
  );
}
