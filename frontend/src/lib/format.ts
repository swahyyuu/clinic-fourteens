export function formatIdr(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString('id-ID')}`;
}

export function formatUtcDate(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function buildReportFilename(
  moduleSlug: string,
  ext: 'html' | 'pdf' | 'csv',
  date: Date = new Date(),
): string {
  const safeSlug = moduleSlug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'module';
  return `${safeSlug}-report-${formatUtcDate(date)}.${ext}`;
}
