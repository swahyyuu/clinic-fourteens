import { ensureClientCsrfToken } from '@/lib/auth-api';
import { adminApi } from './admin-ops-api';

export interface AnalyticsTrendPoint {
  date: string;
  orderRevenueIdr: string;
  consultRevenueIdr: string;
  totalRevenueIdr: string;
  orderCount: number;
}

export interface AnalyticsFunnelStage {
  label: string;
  count: number;
  ratePct: number;
}

export interface AnalyticsFunnel {
  id: string;
  label: string;
  stages: AnalyticsFunnelStage[];
}

export interface AdminAnalyticsResponse {
  range: string;
  from: string;
  to: string;
  kpis: {
    otcConversionRate: number;
    chatToRxFulfillment: number;
    apptConfirmToPay: number;
    netRevenue30dIdr: string;
  };
  trend: AnalyticsTrendPoint[];
  funnels: AnalyticsFunnel[];
}

export type ReportType =
  | 'SALES_REVENUE_IDR'
  | 'ORDER_FULFILLMENT'
  | 'APPOINTMENT_UTILIZATION'
  | 'CONSULTATION_LOAD_METADATA'
  | 'INVENTORY_VALUATION_90D_EXPIRY'
  | 'PICKUP_SLIP_REDEMPTIONS'
  | 'COUPON_PERFORMANCE';

export type ReportExportFormat = 'CSV' | 'HTML' | 'PRINTABLE_HTML_PDF';

export interface AdminReportsSummaryResponse {
  kpis: {
    reportsGenerated30d: number;
    totalGrossRevenue30dIdr: string;
    expiringStockValue90dIdr: string;
    activeCouponsUsed: number;
  };
  catalog: Array<{
    reportType: ReportType;
    title: string;
    description: string;
  }>;
}

export interface AuditActorItem {
  id: string;
  label: string;
  role: string;
}

export interface AuditLogRow {
  id: string;
  actorId: string;
  actorLabel: string;
  actorRole: string;
  entityId: string;
  action: string;
  status: string;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  createdAtWib: string;
}

export interface AdminAuditResponse {
  domain: string;
  kpis: {
    eventsToday: number;
    criticalOverrideEvents: number;
    uniqueActors7d: number;
    lastRecordedActionAt: string | null;
    lastRecordedActionWib: string;
  };
  actors: AuditActorItem[];
  pagination: { page: number; pageSize: number; total: number };
  items: AuditLogRow[];
}

export interface DeveloperAccessLogRow {
  id: string;
  developerUserId: string;
  developerName: string;
  targetType: string;
  targetId: string;
  reasonCode: string;
  reasonNote: string;
  ipHashPrefix: string;
  accessedAt: string;
  accessedAtWib: string;
}

export interface AdminDeveloperAuditResponse {
  domain: 'developer-access';
  kpis: {
    eventsToday: number;
    criticalOverrideEvents: number;
    uniqueActors7d: number;
    lastRecordedActionAt: string | null;
    lastRecordedActionWib: string;
  };
  pagination: { page: number; pageSize: number; total: number };
  items: DeveloperAccessLogRow[];
}

export interface BreachIncidentItem {
  id: string;
  actorName: string;
  exposedDataScope: string;
  incidentTimeAndCause: string;
  remediationSteps: string;
  detectedAt: string;
  detectedAtWib: string;
  noticeSlaDueAt: string;
  noticeSlaDueAtWib: string;
  status: 'OPEN' | 'NOTIFIED' | 'RESOLVED';
}

export interface AdminBreachIncidentsResponse {
  kpis: {
    totalIncidents: number;
    openIncidents: number;
    notifiedIncidents: number;
    overdueSlaCount: number;
  };
  items: BreachIncidentItem[];
}

export function fetchAdminAnalytics(adminPrefix: string, query: string) {
  return adminApi<AdminAnalyticsResponse>(adminPrefix, `/analytics${query}`);
}

export function fetchAdminReportsSummary(adminPrefix: string) {
  return adminApi<AdminReportsSummaryResponse>(adminPrefix, '/reports/summary');
}

export function fetchAdminAudit(adminPrefix: string, domain: string, query: string) {
  return adminApi<AdminAuditResponse>(adminPrefix, `/audit/${domain}${query}`);
}

export function fetchDeveloperAudit(adminPrefix: string, query: string) {
  return adminApi<AdminDeveloperAuditResponse>(adminPrefix, `/audit/developer-access${query}`);
}

export function fetchBreachIncidents(adminPrefix: string) {
  return adminApi<AdminBreachIncidentsResponse>(adminPrefix, '/breach-incidents');
}

export async function exportAdminReport(
  adminPrefix: string,
  payload: {
    reportType: ReportType;
    format: ReportExportFormat;
    from?: string;
    to?: string;
    statusFilter?: string;
    fulfillmentMode?: string;
  },
): Promise<{ ok: boolean; status: number; filename?: string; blob?: Blob; message?: string }> {
  const csrf = await ensureClientCsrfToken();
  try {
    const res = await fetch(`/api/${adminPrefix}/reports/export`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      let message = 'Unable to export report. Please try again.';
      try {
        const json = (await res.json()) as { message?: string };
        if (typeof json.message === 'string') message = json.message;
      } catch {
        // Fallback message
      }
      return { ok: false, status: res.status, message };
    }

    const disp = res.headers.get('Content-Disposition') ?? '';
    const match = disp.match(/filename="([^"]+)"/i);
    const filename =
      match?.[1] ??
      `${payload.reportType.toLowerCase().replace(/_/g, '-')}-report-${new Date().toISOString().slice(0, 10)}.${payload.format === 'CSV' ? 'csv' : 'html'}`;
    const blob = await res.blob();
    return { ok: true, status: res.status, filename, blob };
  } catch {
    return { ok: false, status: 0, message: 'Network connection interrupted. Please try again.' };
  }
}

export function formatBigIntIdr(raw: string | number | undefined): string {
  const clean = String(raw ?? '0').trim();
  const parsed = /^\d+$/.test(clean) ? BigInt(clean) : BigInt(Math.round(Number(clean) || 0));
  return `Rp ${parsed.toLocaleString('id-ID')}`;
}
