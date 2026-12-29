export type ReportFormat = 'CSV' | 'HTML' | 'PRINTABLE_HTML_PDF';

const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection before RFC 4180 CSV escaping.
 */
export function neutralizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (CSV_FORMULA_PREFIX_RE.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const headerLine = headers.map((h) => neutralizeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => neutralizeCsvCell(cell)).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildReportFilenameUtc(
  reportType: string,
  format: ReportFormat,
  date: Date = new Date(),
): string {
  const slug = reportType
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'report';
  const ymd = date.toISOString().slice(0, 10);
  const ext = format === 'CSV' ? 'csv' : 'html';
  return `${slug}-report-${ymd}.${ext}`;
}

export interface HtmlReportOptions {
  title: string;
  reportType: string;
  generatedAtUtc: string;
  filterSummary: string;
  headers: readonly string[];
  rows: ReadonlyArray<ReadonlyArray<unknown>>;
  printable: boolean;
}

/**
 * Generates a self-contained escaped static HTML report snapshot (zero scripts,
 * zero inline event handlers). Includes @media print rules for browser Print-to-PDF.
 */
export function buildReportHtmlSnapshot(opts: HtmlReportOptions): string {
  const headCells = opts.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const bodyRows =
    opts.rows.length === 0
      ? `<tr><td colspan="${Math.max(1, opts.headers.length)}" class="empty">No records matched the selected filter criteria.</td></tr>`
      : opts.rows
          .map(
            (row) =>
              `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`,
          )
          .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(opts.title)} — Clinic Fourteens</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0F172A; background: #FBFBFB; margin: 24px; line-height: 1.45; }
  header { border-bottom: 2px solid #0F2942; padding-bottom: 12px; margin-bottom: 16px; }
  h1 { margin: 0 0 4px 0; font-size: 20px; color: #0F2942; }
  .meta { font-size: 12px; color: #475569; margin: 2px 0; }
  .notice { margin: 12px 0 18px 0; padding: 10px 12px; background: #FFDDAE; color: #5C2D00; border-radius: 6px; font-size: 12px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; background: #FFFFFF; }
  th, td { border: 1px solid #CBD5E1; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: #C6E7FF; color: #0F2942; font-weight: 700; }
  tr:nth-child(even) td { background: #F8FAFC; }
  .empty { text-align: center; color: #475569; padding: 18px; }
  .print-hint { margin-top: 16px; font-size: 11px; color: #475569; }
  @media print {
    body { margin: 8mm; background: #FFFFFF; }
    .print-hint { display: none; }
    table { page-break-inside: auto; }
    tr { page-break-inside: avoid; page-break-after: auto; }
    thead { display: table-header-group; }
  }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(opts.title)}</h1>
    <p class="meta">Report Type: ${escapeHtml(opts.reportType)} | Generated (UTC): ${escapeHtml(opts.generatedAtUtc)} | Rows: ${escapeHtml(opts.rows.length)}</p>
    <p class="meta">Active Filters: ${escapeHtml(opts.filterSummary)}</p>
  </header>
  <div class="notice">Privacy Notice: Raw KTP NIKs, face verification artifacts, live chat message text, and symptom image URLs are strictly excluded from all Clinic Fourteens exports.</div>
  <table>
    <thead><tr>${headCells}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>
  ${opts.printable ? '<p class="print-hint">Use your browser Print dialog (Ctrl+P / Cmd+P) and choose Save as PDF to export this snapshot.</p>' : ''}
</body>
</html>`;
}
