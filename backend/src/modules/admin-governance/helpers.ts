import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole } from '@clinic-fourteens/shared';
import { pool } from '../../db/client.js';
import {
  isStaffRole,
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
  verifyRequestOriginAndCsrf,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';

export const ADMIN_BELL_CATEGORIES_BASIC = [
  'Orders',
  'Couriers',
  'Tickets',
  'Pharmacy Ops',
  'Editorial',
  'Inventory Alerts',
] as const;

export const ADMIN_BELL_CATEGORIES_MANAGER = [
  ...ADMIN_BELL_CATEGORIES_BASIC,
  'Approvals',
  'Staff & SIP',
  'PII & Audit',
] as const;

export const MANAGER_ONLY_BELL_CATEGORIES = new Set<string>([
  'Approvals',
  'Staff & SIP',
  'PII & Audit',
]);

export function getAdminBellCategories(role: UserRole): readonly string[] {
  return role === 'BASIC_ADMIN' ? ADMIN_BELL_CATEGORIES_BASIC : ADMIN_BELL_CATEGORIES_MANAGER;
}

export function isAllowedAdminCategoryForRole(category: string, role: UserRole): boolean {
  const allowed = getAdminBellCategories(role);
  return allowed.includes(category);
}

export function isManagerOrDev(role: UserRole): boolean {
  return role === 'ADMIN_MANAGER' || role === 'DEVELOPER';
}

export async function requireStaff(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedContext | null> {
  setNoStoreHeaders(reply);
  const ctx = await loadSessionContext(req);
  if (!ctx || !isStaffRole(ctx.role)) {
    void sendUniformNotFound(reply);
    return null;
  }
  return ctx;
}

export async function requireManagerOrDev(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedContext | null> {
  const ctx = await requireStaff(req, reply);
  if (!ctx) return null;
  if (!isManagerOrDev(ctx.role)) {
    void reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'This action requires Admin Manager or Developer permission.',
    });
    return null;
  }
  return ctx;
}

export function checkAdminCsrf(req: FastifyRequest, reply: FastifyReply): boolean {
  if (!verifyRequestOriginAndCsrf(req)) {
    setNoStoreHeaders(reply);
    void reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'Security verification failed. Refresh the page and try again.',
    });
    return false;
  }
  return true;
}

export const ALLOWED_PAID_ORDER_TRANSITIONS: Record<string, readonly string[]> = {
  PAID_PROCESSING: ['PACKING'],
  PACKING: ['SHIPPED', 'READY_FOR_PICKUP'],
  READY_FOR_PICKUP: ['COLLECTED'],
};

export const ALLOWED_APPT_OPS_TRANSITIONS: Record<string, readonly string[]> = {
  CONFIRMED_PAID: ['CHECKED_IN', 'NO_SHOW'],
  CHECKED_IN: ['COMPLETED', 'NO_SHOW'],
};

export function maskPatientLabel(fullName: string | null | undefined): string {
  const clean = (fullName ?? '').trim();
  if (!clean) return 'Patient';
  const parts = clean.split(/\s+/);
  const first = parts[0] ?? 'Patient';
  if (parts.length === 1) return first;
  const secondInitial = parts[1]?.[0]?.toUpperCase() ?? '';
  return secondInitial ? `${first} ${secondInitial}.` : first;
}

export function parsePagination(pageRaw?: string, pageSizeRaw?: string) {
  const page = Math.max(1, Number.parseInt(pageRaw ?? '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(pageSizeRaw ?? '20', 10) || 20));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function parseDateRange(fromRaw?: string, toRaw?: string): {
  fromIso: string | null;
  toExclusiveIso: string | null;
} {
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const fromIso = fromRaw && dateRe.test(fromRaw) ? `${fromRaw}T00:00:00.000Z` : null;
  let toExclusiveIso: string | null = null;
  if (toRaw && dateRe.test(toRaw)) {
    const d = new Date(`${toRaw}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime())) {
      d.setUTCDate(d.getUTCDate() + 1);
      toExclusiveIso = d.toISOString();
    }
  }
  return { fromIso, toExclusiveIso };
}

export interface ParsedLookupQuery {
  kind: 'qr' | 'ref' | 'uuid';
  pickupRefId?: string;
  prescriptionId?: string;
  qrPayload?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parsePickupLookupQuery(raw: string): ParsedLookupQuery | null {
  const q = raw.trim();
  if (!q || q.length > 160) return null;
  if (q.startsWith('C14RX:')) {
    const parts = q.split(':');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return null;
    if (!/^RX-[A-Z0-9-]+$/i.test(parts[1])) return null;
    return { kind: 'qr', pickupRefId: parts[1].toUpperCase(), qrPayload: q };
  }
  if (UUID_RE.test(q)) {
    return { kind: 'uuid', prescriptionId: q };
  }
  if (/^RX-[A-Z0-9-]+$/i.test(q)) {
    return { kind: 'ref', pickupRefId: q.toUpperCase() };
  }
  return null;
}

export function getWibDayStartIso(now: Date = new Date()): string {
  // Asia/Jakarta is UTC+7 with no DST
  const wibMs = now.getTime() + 7 * 60 * 60 * 1000;
  const wibDate = new Date(wibMs);
  const y = wibDate.getUTCFullYear();
  const m = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wibDate.getUTCDate()).padStart(2, '0');
  const startUtcMs = Date.parse(`${y}-${m}-${d}T00:00:00.000Z`) - 7 * 60 * 60 * 1000;
  return new Date(startUtcMs).toISOString();
}

export async function getAdminSidebarAlertDots(role: UserRole): Promise<Record<string, number>> {
  const [batchesRes, slipsRes, uupdpTicketsRes, openOrdersRes, pendingReviewsRes] = await Promise.all([
    pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM product_batches
       WHERE quantity > 0
         AND expiry_date > CURRENT_DATE
         AND expiry_date <= (CURRENT_DATE + INTERVAL '90 days')::date`,
    ),
    pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM e_prescriptions WHERE status = 'ACTIVE_PICKUP' AND expires_at > now()`,
    ),
    pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM support_tickets
       WHERE category = 'PRIVACY_DATA_RIGHTS_UUPDP'
         AND status IN ('OPEN','IN_REVIEW','IN_PROGRESS','AWAITING_CUSTOMER','WAITING_USER')`,
    ),
    pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM orders
       WHERE status IN ('PAID_PROCESSING','PACKING','READY_FOR_PICKUP')`,
    ),
    pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM product_reviews
       WHERE media_moderation_status = 'PENDING'
         AND (jsonb_array_length(media_items) > 0 OR jsonb_array_length(photo_media_keys) > 0)`,
    ),
  ]);

  const pendingReviewsCount = Number(pendingReviewsRes.rows[0]?.cnt ?? 0);
  const dots: Record<string, number> = {
    'pharmacy-commerce':
      Number(batchesRes.rows[0]?.cnt ?? 0) +
      Number(slipsRes.rows[0]?.cnt ?? 0) +
      pendingReviewsCount,
    orders: Number(openOrdersRes.rows[0]?.cnt ?? 0),
    'pickup-slips': Number(slipsRes.rows[0]?.cnt ?? 0),
    products: Number(batchesRes.rows[0]?.cnt ?? 0),
    reviews: pendingReviewsCount,
    'clinical-care': Number(uupdpTicketsRes.rows[0]?.cnt ?? 0),
    tickets: Number(uupdpTicketsRes.rows[0]?.cnt ?? 0),
  };

  if (isManagerOrDev(role)) {
    const [pendingArticlesRes, sipWarnRes, reconRes, ktpMismatchRes] = await Promise.all([
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM seo_articles WHERE status = 'PENDING_REVIEW'`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM doctor_profiles dp
         JOIN users u ON u.id = dp.user_id
         WHERE u.role = 'DOCTOR'
           AND u.status = 'ACTIVE'
           AND dp.sip_expiry_date <= (CURRENT_DATE + INTERVAL '90 days')::date`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM payment_reconciliation_alerts WHERE status = 'OPEN'`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM kyc_verification_attempts WHERE outcome = 'NIK_MISMATCH'`,
      ),
    ]);
    const sipWarnCount = Number(sipWarnRes.rows[0]?.cnt ?? 0);
    const ktpMismatchCount = Number(ktpMismatchRes.rows[0]?.cnt ?? 0);
    dots['content-seo'] = Number(pendingArticlesRes.rows[0]?.cnt ?? 0);
    dots['governance-security'] = sipWarnCount + ktpMismatchCount;
    dots['staff'] = sipWarnCount;
    dots['pii-requests'] = ktpMismatchCount;
    dots['overview-monitoring'] = Number(reconRes.rows[0]?.cnt ?? 0);
    dots['reconciliation-alerts'] = Number(reconRes.rows[0]?.cnt ?? 0);
  }

  return dots;
}

export function sanitizeAdminTargetUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return null;
  if (/javascript:|data:|vbscript:/i.test(trimmed)) return null;
  return trimmed;
}

export function toIsoOrNull(val: string | Date | null | undefined): string | null {
  if (!val) return null;
  return new Date(val).toISOString();
}

export function formatDateOnly(val: string | Date | null | undefined): string {
  if (!val) return '';
  if (typeof val === 'string') return val.slice(0, 10);
  return val.toISOString().slice(0, 10);
}
