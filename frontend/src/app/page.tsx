export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col items-center justify-center px-6 py-20 text-center">
      <div className="rounded-lg border border-cf-border bg-cf-surface p-10 shadow-card">
        <p className="font-mono text-xs font-medium uppercase tracking-wider text-cf-muted tabular-nums">
          Clinic Fourteens · Wave 0B Foundation
        </p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-cf-ink sm:text-4xl">
          Verified Pharmacy &amp; Specialist Care
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-cf-muted">
          Core monorepo, PostgreSQL 16 schema, cryptographic security primitives, and design tokens
          are ready for the Wave 0C visual shell.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-medium text-cf-navy">
            BPOM Verified Catalog
          </span>
          <span className="inline-flex items-center gap-2 rounded-pill bg-cf-apricot px-5 py-2.5 text-sm font-medium text-cf-umber">
            Specialist Consultation
          </span>
        </div>
      </div>
    </main>
  );
}
