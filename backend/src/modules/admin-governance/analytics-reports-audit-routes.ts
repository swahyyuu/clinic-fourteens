import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { dispatchAnalyticsEvent } from '../../adapters/analytics.adapter.js';
import { getEnv } from '../../config/env.js';
import { pool } from '../../db/client.js';
import type { AuthenticatedContext } from '../auth-identity/helpers.js';
import { setNoStoreHeaders } from '../auth-identity/helpers.js';
import { getWibClock } from '../public-seo/helpers.js';
import { sanitizePlainText } from '../tickets-notifications/helpers.js';
import {
  checkAdminCsrf,
  getWibDayStartIso,
  maskPatientLabel,
  parseDateRange,
  parsePagination,
  requireManagerOrDev,
  requireStaff,
  toIsoOrNull,
} from './helpers.js';
import {
  buildCsv,
  buildReportFilenameUtc,
  buildReportHtmlSnapshot,
  type ReportFormat,
} from './report-export-helpers.js';

const uuidSchema = z.string().uuid();
const dateStrSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD UTC date format.');
const MAX_REPORT_ROWS = 5000;
const MAX_DATE_RANGE_DAYS = 366;
const NIK_IN_TEXT_RE = /(?<!\d)\d{16}(?!\d)/;

const REPORT_TYPES = [
  'SALES_REVENUE_IDR',
  'ORDER_FULFILLMENT',
  'APPOINTMENT_UTILIZATION',
  'CONSULTATION_LOAD_METADATA',
  'INVENTORY_VALUATION_90D_EXPIRY',
  'PICKUP_SLIP_REDEMPTIONS',
  'COUPON_PERFORMANCE',
] as const;

type ReportType = (typeof REPORT_TYPES)[number];

const REPORT_CATALOG: Record<
  ReportType,
  { title: string; description: string; auditTable: AuditTableName }
> = {
  SALES_REVENUE_IDR: {
    title: 'Sales & Revenue Report (IDR)',
    description: 'Settled pharmacy orders with exact IDR subtotal, discount, shipping, and grand total.',
    auditTable: 'orders_audit',
  },
  ORDER_FULFILLMENT: {
    title: 'Order Fulfillment Report',
    description: 'Operational fulfillment modes, courier codes, tracking refs, and order statuses.',
    auditTable: 'orders_audit',
  },
  APPOINTMENT_UTILIZATION: {
    title: 'Clinic Appointment Utilization',
    description: '30-minute clinic slot bookings, confirmations, payments, and attendance outcomes.',
    auditTable: 'live_chat_audit',
  },
  CONSULTATION_LOAD_METADATA: {
    title: 'Live Consultation Load (Metadata Only)',
    description: 'Consultation lifecycle metadata, closure reasons, and E-Prescription issuance flags.',
    auditTable: 'live_chat_audit',
  },
  INVENTORY_VALUATION_90D_EXPIRY: {
    title: 'Inventory Valuation & <=90d Expiry',
    description: 'Batch/lot stock counts, expiry status, and IDR inventory valuation for FEFO review.',
    auditTable: 'products_audit',
  },
  PICKUP_SLIP_REDEMPTIONS: {
    title: 'Offline Pickup Slip Redemptions',
    description: 'Path B clinic counter redemption statuses, issuing doctor refs, and expiry windows.',
    auditTable: 'orders_audit',
  },
  COUPON_PERFORMANCE: {
    title: 'OTC Coupon Performance',
    description: 'OTC-only promotion usage, quota utilization, and total IDR discounts granted.',
    auditTable: 'coupons_audit',
  },
};

const AUDIT_DOMAIN_TABLES = {
  orders: 'orders_audit',
  couriers: 'couriers_audit',
  products: 'products_audit',
  tickets: 'support_tickets_audit',
  coupons: 'coupons_audit',
  articles: 'seo_articles_audit',
  'live-chats': 'live_chat_audit',
} as const;

type AuditDomain = keyof typeof AUDIT_DOMAIN_TABLES;
type AuditTableName = (typeof AUDIT_DOMAIN_TABLES)[AuditDomain];

const ALLOWED_AUDIT_STATUSES = new Set(['SUCCESS', 'DENIED', 'FAILED', 'CONFLICT']);
const LIVE_CHAT_FORBIDDEN_KEY_RE =
  /(body|message|chat_?text|symptom|webp|url|nik|ktp|face|email|phone|password|pin|token|wallet)/i;

const exportReportSchema = z
  .object({
    reportType: z.enum(REPORT_TYPES),
    format: z.enum(['CSV', 'HTML', 'PRINTABLE_HTML_PDF']),
    from: dateStrSchema.optional(),
    to: dateStrSchema.optional(),
    statusFilter: z.string().trim().max(40).optional(),
    fulfillmentMode: z.string().trim().max(40).optional(),
  })
  .strict();

const createBreachSchema = z
  .object({
    exposedDataScope: z
      .string()
      .trim()
      .min(10, 'Exposed data scope must be 10–1000 characters.')
      .max(1000),
    incidentTimeAndCause: z
      .string()
      .trim()
      .min(10, 'Incident time and cause must be 10–1000 characters.')
      .max(1000),
    remediationSteps: z
      .string()
      .trim()
      .min(10, 'Remediation steps must be 10–1000 characters.')
      .max(1000),
    detectedAt: z.string().datetime().optional(),
  })
  .strict();

const updateBreachSchema = z
  .object({
    status: z.enum(['NOTIFIED', 'RESOLVED']),
    remediationSteps: z.string().trim().min(10).max(1000).optional(),
  })
  .strict();

const ALLOWED_BREACH_TRANSITIONS: Record<string, readonly string[]> = {
  OPEN: ['NOTIFIED'],
  NOTIFIED: ['RESOLVED'],
};

async function requireDeveloper(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedContext | null> {
  const ctx = await requireStaff(req, reply);
  if (!ctx) return null;
  if (ctx.role !== 'DEVELOPER') {
    void reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'Developer Access Audit is restricted strictly to Developer accounts.',
    });
    return null;
  }
  return ctx;
}

function validateInclusiveUtcRange(
  fromRaw?: string,
  toRaw?: string,
  maxDays = MAX_DATE_RANGE_DAYS,
): { ok: true; fromIso: string | null; toExclusiveIso: string | null; fromLabel: string; toLabel: string } | { ok: false; message: string } {
  const { fromIso, toExclusiveIso } = parseDateRange(fromRaw, toRaw);
  if (fromRaw && !fromIso) return { ok: false, message: 'Invalid UTC start date.' };
  if (toRaw && !toExclusiveIso) return { ok: false, message: 'Invalid UTC end date.' };
  if (fromRaw && toRaw) {
    const startMs = Date.parse(`${fromRaw}T00:00:00.000Z`);
    const endMs = Date.parse(`${toRaw}T00:00:00.000Z`);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
      return { ok: false, message: 'Invalid UTC date range.' };
    }
    if (endMs < startMs) {
      return { ok: false, message: 'End date must be on or after start date.' };
    }
    const days = Math.floor((endMs - startMs) / 86_400_000) + 1;
    if (days > maxDays) {
      return { ok: false, message: `Date range cannot exceed ${maxDays} days (UTC inclusive).` };
    }
  }
  return {
    ok: true,
    fromIso,
    toExclusiveIso,
    fromLabel: fromRaw ?? 'All time',
    toLabel: toRaw ?? 'Present',
  };
}

function stripForbiddenAuditKeys(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenAuditKeys(item));
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (LIVE_CHAT_FORBIDDEN_KEY_RE.test(k)) continue;
      clean[k] = stripForbiddenAuditKeys(v);
    }
    return clean;
  }
  return value;
}

function percent(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function resolveAnalyticsRange(rangeRaw?: string, fromRaw?: string, toRaw?: string) {
  const now = new Date();
  const todayUtc = now.toISOString().slice(0, 10);
  const range = (rangeRaw ?? '30d').toLowerCase();

  if (range === 'custom' && (fromRaw || toRaw)) {
    const check = validateInclusiveUtcRange(fromRaw, toRaw, MAX_DATE_RANGE_DAYS);
    if (!check.ok) return { ok: false as const, message: check.message };
    const startStr =
      fromRaw ??
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29))
        .toISOString()
        .slice(0, 10);
    const endStr = toRaw ?? todayUtc;
    return {
      ok: true as const,
      range: 'custom',
      fromDate: startStr,
      toDate: endStr,
      fromIso: `${startStr}T00:00:00.000Z`,
      toExclusiveIso: new Date(Date.parse(`${endStr}T00:00:00.000Z`) + 86_400_000).toISOString(),
    };
  }

  const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const canonicalRange = range === '7d' ? '7d' : range === '90d' ? '90d' : '30d';
  const startDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)),
  )
    .toISOString()
    .slice(0, 10);

  return {
    ok: true as const,
    range: canonicalRange,
    fromDate: startDate,
    toDate: todayUtc,
    fromIso: `${startDate}T00:00:00.000Z`,
    toExclusiveIso: new Date(Date.parse(`${todayUtc}T00:00:00.000Z`) + 86_400_000).toISOString(),
  };
}

function formatDateOnly(val: string | Date | null | undefined): string {
  if (!val) return '';
  if (typeof val === 'string') return val.slice(0, 10);
  return val.toISOString().slice(0, 10);
}

async function generateReportDataset(
  reportType: ReportType,
  fromIso: string | null,
  toExclusiveIso: string | null,
  statusFilter?: string,
  fulfillmentMode?: string,
): Promise<{ headers: string[]; rows: unknown[][] }> {
  const safeStatus =
    statusFilter && /^[A-Z0-9_]+$/i.test(statusFilter) ? statusFilter.toUpperCase() : null;
  const safeMode =
    fulfillmentMode && /^[A-Z0-9_]+$/i.test(fulfillmentMode) ? fulfillmentMode.toUpperCase() : null;

  switch (reportType) {
    case 'SALES_REVENUE_IDR': {
      const params: unknown[] = [];
      const where: string[] = [`o.paid_at IS NOT NULL`];
      if (fromIso) {
        params.push(fromIso);
        where.push(`o.paid_at >= $${params.length}::timestamptz`);
      }
      if (toExclusiveIso) {
        params.push(toExclusiveIso);
        where.push(`o.paid_at < $${params.length}::timestamptz`);
      }
      if (safeStatus) {
        params.push(safeStatus);
        where.push(`o.status::text = $${params.length}`);
      }
      if (safeMode) {
        params.push(safeMode);
        where.push(`o.fulfillment_mode::text = $${params.length}`);
      }
      params.push(MAX_REPORT_ROWS);
      const res = await pool.query<{
        order_ref: string;
        customer_name: string;
        fulfillment_mode: string;
        status: string;
        otc_subtotal_idr: string;
        rx_subtotal_idr: string;
        coupon_discount_idr: string;
        shipping_fee_idr: string;
        grand_total_idr: string;
        paid_at: string | Date;
      }>(
        `SELECT o.order_ref, u.full_name AS customer_name, o.fulfillment_mode::text,
                o.status::text, o.otc_subtotal_idr::text, o.rx_subtotal_idr::text,
                o.coupon_discount_idr::text, o.shipping_fee_idr::text,
                o.grand_total_idr::text, o.paid_at
         FROM orders o
         JOIN users u ON u.id = o.user_id
         WHERE ${where.join(' AND ')}
         ORDER BY o.paid_at DESC
         LIMIT $${params.length}`,
        params,
      );
      return {
        headers: [
          'Order Ref',
          'Customer Label',
          'Fulfillment Mode',
          'Status',
          'OTC Subtotal (IDR)',
          'Rx Subtotal (IDR)',
          'Coupon Discount (IDR)',
          'Shipping Fee (IDR)',
          'Grand Total (IDR)',
          'Paid At (UTC)',
        ],
        rows: res.rows.map((r) => [
          r.order_ref,
          maskPatientLabel(r.customer_name),
          r.fulfillment_mode,
          r.status,
          r.otc_subtotal_idr,
          r.rx_subtotal_idr,
          r.coupon_discount_idr,
          r.shipping_fee_idr,
          r.grand_total_idr,
          new Date(r.paid_at).toISOString(),
        ]),
      };
    }

    case 'ORDER_FULFILLMENT': {
      const params: unknown[] = [];
      const where: string[] = [];
      if (fromIso) {
        params.push(fromIso);
        where.push(`o.created_at >= $${params.length}::timestamptz`);
      }
      if (toExclusiveIso) {
        params.push(toExclusiveIso);
        where.push(`o.created_at < $${params.length}::timestamptz`);
      }
      if (safeStatus) {
        params.push(safeStatus);
        where.push(`o.status::text = $${params.length}`);
      }
      if (safeMode) {
        params.push(safeMode);
        where.push(`o.fulfillment_mode::text = $${params.length}`);
      }
      params.push(MAX_REPORT_ROWS);
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const res = await pool.query<{
        order_ref: string;
        customer_name: string;
        fulfillment_mode: string;
        courier_code: string | null;
        tracking_number: string | null;
        status: string;
        has_rx: boolean;
        created_at: string | Date;
      }>(
        `SELECT o.order_ref, u.full_name AS customer_name, o.fulfillment_mode::text,
                o.courier_code, o.tracking_number, o.status::text,
                (o.prescription_id IS NOT NULL) AS has_rx, o.created_at
         FROM orders o
         JOIN users u ON u.id = o.user_id
         ${whereSql}
         ORDER BY o.created_at DESC
         LIMIT $${params.length}`,
        params,
      );
      return {
        headers: [
          'Order Ref',
          'Customer Label',
          'Fulfillment Mode',
          'Courier Code',
          'Tracking Number',
          'Status',
          'Path A Rx Order',
          'Created At (UTC)',
        ],
        rows: res.rows.map((r) => [
          r.order_ref,
          maskPatientLabel(r.customer_name),
          r.fulfillment_mode,
          r.courier_code ?? '',
          r.tracking_number ?? '',
          r.status,
          r.has_rx ? 'YES' : 'NO',
          new Date(r.created_at).toISOString(),
        ]),
      };
    }

    case 'APPOINTMENT_UTILIZATION': {
      const params: unknown[] = [];
      const where: string[] = [];
      if (fromIso) {
        params.push(fromIso);
        where.push(`a.slot_start_at >= $${params.length}::timestamptz`);
      }
      if (toExclusiveIso) {
        params.push(toExclusiveIso);
        where.push(`a.slot_start_at < $${params.length}::timestamptz`);
      }
      if (safeStatus) {
        params.push(safeStatus);
        where.push(`a.status::text = $${params.length}`);
      }
      params.push(MAX_REPORT_ROWS);
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const res = await pool.query<{
        appointment_ref: string;
        doctor_name: string;
        specialty: string;
        slot_start_at: string | Date;
        fee_idr: string;
        status: string;
        paid_at: string | Date | null;
      }>(
        `SELECT a.appointment_ref, du.full_name AS doctor_name, ds.name AS specialty,
                a.slot_start_at, a.fee_idr::text, a.status::text, a.paid_at
         FROM appointments a
         JOIN doctor_profiles dp ON dp.user_id = a.doctor_id
         JOIN users du ON du.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         ${whereSql}
         ORDER BY a.slot_start_at DESC
         LIMIT $${params.length}`,
        params,
      );
      return {
        headers: [
          'Appointment Ref',
          'Doctor',
          'Specialty',
          'Slot Start (UTC)',
          'Fee (IDR)',
          'Status',
          'Paid At (UTC)',
        ],
        rows: res.rows.map((r) => [
          r.appointment_ref,
          r.doctor_name,
          r.specialty,
          new Date(r.slot_start_at).toISOString(),
          r.fee_idr,
          r.status,
          r.paid_at ? new Date(r.paid_at).toISOString() : '',
        ]),
      };
    }

    case 'CONSULTATION_LOAD_METADATA': {
      const params: unknown[] = [];
      const where: string[] = [];
      if (fromIso) {
        params.push(fromIso);
        where.push(`cs.created_at >= $${params.length}::timestamptz`);
      }
      if (toExclusiveIso) {
        params.push(toExclusiveIso);
        where.push(`cs.created_at < $${params.length}::timestamptz`);
      }
      if (safeStatus) {
        params.push(safeStatus);
        where.push(`cs.status::text = $${params.length}`);
      }
      params.push(MAX_REPORT_ROWS);
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const res = await pool.query<{
        id: string;
        doctor_name: string;
        consultation_type: string;
        fee_idr: string;
        status: string;
        closure_reason: string | null;
        has_e_prescription: boolean;
        created_at: string | Date;
      }>(
        `SELECT cs.id, du.full_name AS doctor_name, cs.consultation_type::text,
                cs.fee_idr::text, cs.status::text, cs.closure_reason,
                cs.has_e_prescription, cs.created_at
         FROM consultation_sessions cs
         JOIN users du ON du.id = cs.doctor_id
         ${whereSql}
         ORDER BY cs.created_at DESC
         LIMIT $${params.length}`,
        params,
      );
      return {
        headers: [
          'Session Opaque ID',
          'Doctor',
          'Consultation Type',
          'Fee (IDR)',
          'Status',
          'Closure Reason',
          'E-Prescription Issued',
          'Created At (UTC)',
        ],
        rows: res.rows.map((r) => [
          r.id,
          r.doctor_name,
          r.consultation_type,
          r.fee_idr,
          r.status,
          r.closure_reason ?? '',
          r.has_e_prescription ? 'YES' : 'NO',
          new Date(r.created_at).toISOString(),
        ]),
      };
    }

    case 'INVENTORY_VALUATION_90D_EXPIRY': {
      const params: unknown[] = [];
      const where: string[] = [];
      if (safeStatus) {
        params.push(safeStatus);
        where.push(`pb.alert_status::text = $${params.length}`);
      }
      params.push(MAX_REPORT_ROWS);
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const res = await pool.query<{
        product_name: string;
        bpom_nie: string;
        batch_lot_code: string;
        expiry_date: string | Date;
        quantity: number;
        reserved_quantity: number;
        price_idr: string;
        alert_status: string;
      }>(
        `SELECT p.name AS product_name, p.bpom_nie, pb.batch_lot_code, pb.expiry_date,
                pb.quantity, pb.reserved_quantity, p.price_idr::text, pb.alert_status::text
         FROM product_batches pb
         JOIN products p ON p.id = pb.product_id
         ${whereSql}
         ORDER BY pb.expiry_date ASC, pb.batch_lot_code ASC
         LIMIT $${params.length}`,
        params,
      );
      return {
        headers: [
          'Product Name',
          'BPOM NIE',
          'Batch/Lot Code',
          'Expiry Date',
          'Available Qty',
          'Reserved Qty',
          'Unit Price (IDR)',
          'Stock Valuation (IDR)',
          'Alert Status',
        ],
        rows: res.rows.map((r) => [
          r.product_name,
          r.bpom_nie.trim(),
          r.batch_lot_code,
          formatDateOnly(r.expiry_date),
          r.quantity,
          r.reserved_quantity,
          r.price_idr,
          (BigInt(r.quantity) * BigInt(r.price_idr)).toString(),
          r.alert_status,
        ]),
      };
    }

    case 'PICKUP_SLIP_REDEMPTIONS': {
      const params: unknown[] = [];
      const where: string[] = [
        `ep.status IN ('ACTIVE_PICKUP','REDEEMED_OFFLINE','EXPIRED_7D','VOIDED')`,
      ];
      if (fromIso) {
        params.push(fromIso);
        where.push(`ep.issued_at >= $${params.length}::timestamptz`);
      }
      if (toExclusiveIso) {
        params.push(toExclusiveIso);
        where.push(`ep.issued_at < $${params.length}::timestamptz`);
      }
      if (safeStatus) {
        params.push(safeStatus);
        where.push(`ep.status::text = $${params.length}`);
      }
      params.push(MAX_REPORT_ROWS);
      const res = await pool.query<{
        pickup_ref_id: string;
        doctor_name: string;
        status: string;
        has_obat_keras: boolean;
        issued_at: string | Date;
        expires_at: string | Date;
        redeemed_at: string | Date | null;
      }>(
        `SELECT ep.pickup_ref_id, du.full_name AS doctor_name, ep.status::text,
                ep.has_obat_keras, ep.issued_at, ep.expires_at, ep.redeemed_at
         FROM e_prescriptions ep
         JOIN users du ON du.id = ep.doctor_id
         WHERE ${where.join(' AND ')}
         ORDER BY ep.issued_at DESC
         LIMIT $${params.length}`,
        params,
      );
      return {
        headers: [
          'Pickup Ref ID',
          'Issuing Doctor',
          'Status',
          'Contains Obat Keras',
          'Issued At (UTC)',
          'Expires At (UTC)',
          'Redeemed At (UTC)',
        ],
        rows: res.rows.map((r) => [
          r.pickup_ref_id,
          r.doctor_name,
          r.status,
          r.has_obat_keras ? 'YES' : 'NO',
          new Date(r.issued_at).toISOString(),
          new Date(r.expires_at).toISOString(),
          r.redeemed_at ? new Date(r.redeemed_at).toISOString() : '',
        ]),
      };
    }

    case 'COUPON_PERFORMANCE': {
      const params: unknown[] = [];
      params.push(MAX_REPORT_ROWS);
      const res = await pool.query<{
        code: string;
        scope: string;
        discount_type: string;
        discount_value: string;
        used_count: number;
        max_uses: number;
        is_active: boolean;
        total_discount_idr: string;
      }>(
        `SELECT c.code, c.scope, c.discount_type::text, c.discount_value::text,
                c.used_count, c.max_uses, c.is_active,
                COALESCE(SUM(cr.discount_idr), 0)::text AS total_discount_idr
         FROM coupons c
         LEFT JOIN coupon_redemptions cr ON cr.coupon_id = c.id
         GROUP BY c.id
         ORDER BY c.used_count DESC, c.code ASC
         LIMIT $${params.length}`,
        params,
      );
      return {
        headers: [
          'Coupon Code',
          'Scope',
          'Discount Type',
          'Discount Value',
          'Used Count',
          'Max Uses',
          'Active',
          'Total Discount Granted (IDR)',
        ],
        rows: res.rows.map((r) => [
          r.code,
          r.scope,
          r.discount_type,
          r.discount_value,
          r.used_count,
          r.max_uses,
          r.is_active ? 'YES' : 'NO',
          r.total_discount_idr,
        ]),
      };
    }
  }
}

export async function adminAnalyticsReportsAuditRoutes(app: FastifyInstance) {
  const prefix = `/api/${getEnv().ADMIN_ROUTE_PREFIX}`;

  // =========================================================================
  // FR-75: Analytics Dashboard (3 V1 OKR Funnels + Non-Blocking PostHog)
  // =========================================================================
  app.get(`${prefix}/analytics`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    const query = req.query as { range?: string; from?: string; to?: string };
    const resolved = resolveAnalyticsRange(query.range, query.from, query.to);
    if (!resolved.ok) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: resolved.message });
    }

    const { range, fromDate, toDate, fromIso, toExclusiveIso } = resolved;

    const [
      otcFunnelRes,
      chatRxFunnelRes,
      apptFunnelRes,
      netRevenue30dRes,
      trendRes,
    ] = await Promise.all([
      pool.query<{
        total_otc_orders: string;
        paid_otc_orders: string;
        fulfilled_otc_orders: string;
      }>(
        `SELECT
           count(*) FILTER (WHERE otc_subtotal_idr > 0)::text AS total_otc_orders,
           count(*) FILTER (WHERE otc_subtotal_idr > 0 AND paid_at IS NOT NULL)::text AS paid_otc_orders,
           count(*) FILTER (WHERE otc_subtotal_idr > 0 AND status IN ('SHIPPED','READY_FOR_PICKUP','DELIVERED','COLLECTED','COMPLETED'))::text AS fulfilled_otc_orders
         FROM orders
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz`,
        [fromIso, toExclusiveIso],
      ),
      pool.query<{
        paid_chats: string;
        rx_issued: string;
        rx_kyc_verified: string;
        rx_fulfilled: string;
      }>(
        `SELECT
           (SELECT count(*) FROM consultation_sessions
            WHERE status IN ('WAITING_DOCTOR','ACTIVE','WRAP_UP','DOCTOR_CLOSE_PENDING','PATIENT_CLOSE_PENDING','CLOSED_DUAL','CLOSED_AUTO_24H')
              AND created_at >= $1::timestamptz AND created_at < $2::timestamptz)::text AS paid_chats,
           (SELECT count(*) FROM e_prescriptions
            WHERE issued_at >= $1::timestamptz AND issued_at < $2::timestamptz)::text AS rx_issued,
           (SELECT count(*) FROM e_prescriptions
            WHERE kyc_verified_at IS NOT NULL
              AND issued_at >= $1::timestamptz AND issued_at < $2::timestamptz)::text AS rx_kyc_verified,
           (SELECT count(*) FROM e_prescriptions
            WHERE status IN ('CONSUMED_ONLINE','REDEEMED_OFFLINE')
              AND issued_at >= $1::timestamptz AND issued_at < $2::timestamptz)::text AS rx_fulfilled`,
        [fromIso, toExclusiveIso],
      ),
      pool.query<{
        requested: string;
        confirmed: string;
        paid: string;
        completed: string;
      }>(
        `SELECT
           count(*)::text AS requested,
           count(*) FILTER (WHERE confirmed_at IS NOT NULL OR status IN ('AWAITING_PAYMENT_24H','CONFIRMED_PAID','CHECKED_IN','COMPLETED','NO_SHOW'))::text AS confirmed,
           count(*) FILTER (WHERE paid_at IS NOT NULL OR status IN ('CONFIRMED_PAID','CHECKED_IN','COMPLETED','NO_SHOW'))::text AS paid,
           count(*) FILTER (WHERE status = 'COMPLETED')::text AS completed
         FROM appointments
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz`,
        [fromIso, toExclusiveIso],
      ),
      pool.query<{ total_idr: string }>(
        `SELECT (
           COALESCE((SELECT SUM(grand_total_idr) FROM orders WHERE paid_at >= now() - INTERVAL '30 days'), 0)
           + COALESCE((SELECT SUM(fee_idr) FROM consultation_sessions
               WHERE status IN ('WAITING_DOCTOR','ACTIVE','WRAP_UP','DOCTOR_CLOSE_PENDING','PATIENT_CLOSE_PENDING','CLOSED_DUAL','CLOSED_AUTO_24H')
                 AND created_at >= now() - INTERVAL '30 days'), 0)
           + COALESCE((SELECT SUM(fee_idr) FROM appointments WHERE paid_at >= now() - INTERVAL '30 days'), 0)
         )::text AS total_idr`,
      ),
      pool.query<{
        day: string;
        order_revenue_idr: string;
        consult_revenue_idr: string;
        order_count: string;
      }>(
        `WITH days AS (
           SELECT generate_series($1::date, $2::date, '1 day'::interval)::date AS d
         ),
         ord AS (
           SELECT (paid_at AT TIME ZONE 'UTC')::date AS d,
                  SUM(grand_total_idr)::bigint AS rev,
                  count(*)::int AS cnt
           FROM orders
           WHERE paid_at IS NOT NULL AND paid_at >= $3::timestamptz AND paid_at < $4::timestamptz
           GROUP BY 1
         ),
         chats AS (
           SELECT (created_at AT TIME ZONE 'UTC')::date AS d,
                  SUM(fee_idr)::bigint AS rev
           FROM consultation_sessions
           WHERE status IN ('WAITING_DOCTOR','ACTIVE','WRAP_UP','DOCTOR_CLOSE_PENDING','PATIENT_CLOSE_PENDING','CLOSED_DUAL','CLOSED_AUTO_24H')
             AND created_at >= $3::timestamptz AND created_at < $4::timestamptz
           GROUP BY 1
         ),
         appts AS (
           SELECT (paid_at AT TIME ZONE 'UTC')::date AS d,
                  SUM(fee_idr)::bigint AS rev
           FROM appointments
           WHERE paid_at IS NOT NULL AND paid_at >= $3::timestamptz AND paid_at < $4::timestamptz
           GROUP BY 1
         )
         SELECT
           to_char(days.d, 'YYYY-MM-DD') AS day,
           COALESCE(ord.rev, 0)::text AS order_revenue_idr,
           (COALESCE(chats.rev, 0) + COALESCE(appts.rev, 0))::text AS consult_revenue_idr,
           COALESCE(ord.cnt, 0)::text AS order_count
         FROM days
         LEFT JOIN ord ON ord.d = days.d
         LEFT JOIN chats ON chats.d = days.d
         LEFT JOIN appts ON appts.d = days.d
         ORDER BY days.d ASC`,
        [fromDate, toDate, fromIso, toExclusiveIso],
      ),
    ]);

    const otc = otcFunnelRes.rows[0];
    const totalOtc = Number(otc?.total_otc_orders ?? 0);
    const paidOtc = Number(otc?.paid_otc_orders ?? 0);
    const fulfilledOtc = Number(otc?.fulfilled_otc_orders ?? 0);

    const crx = chatRxFunnelRes.rows[0];
    const paidChats = Number(crx?.paid_chats ?? 0);
    const rxIssued = Number(crx?.rx_issued ?? 0);
    const rxKyc = Number(crx?.rx_kyc_verified ?? 0);
    const rxFulfilled = Number(crx?.rx_fulfilled ?? 0);

    const apt = apptFunnelRes.rows[0];
    const aptRequested = Number(apt?.requested ?? 0);
    const aptConfirmed = Number(apt?.confirmed ?? 0);
    const aptPaid = Number(apt?.paid ?? 0);
    const aptCompleted = Number(apt?.completed ?? 0);

    const netRevenue30dExact = netRevenue30dRes.rows[0]?.total_idr ?? '0';

    dispatchAnalyticsEvent({
      event: 'admin_analytics_viewed',
      distinctId: ctx.userId,
      properties: { range, funnelCount: 3 },
    });

    setNoStoreHeaders(reply);
    return reply.code(200).send({
      range,
      from: fromDate,
      to: toDate,
      kpis: {
        otcConversionRate: percent(paidOtc, totalOtc),
        chatToRxFulfillment: percent(rxFulfilled, rxIssued),
        apptConfirmToPay: percent(aptPaid, aptConfirmed),
        netRevenue30dIdr: netRevenue30dExact,
      },
      trend: trendRes.rows.map((r) => ({
        date: r.day,
        orderRevenueIdr: r.order_revenue_idr,
        consultRevenueIdr: r.consult_revenue_idr,
        totalRevenueIdr: (BigInt(r.order_revenue_idr) + BigInt(r.consult_revenue_idr)).toString(),
        orderCount: Number(r.order_count),
      })),
      funnels: [
        {
          id: 'otc-checkout',
          label: 'OTC Checkout Funnel',
          stages: [
            { label: 'OTC Orders Created', count: totalOtc, ratePct: 100 },
            { label: 'Paid (Finality)', count: paidOtc, ratePct: percent(paidOtc, totalOtc) },
            { label: 'Fulfilled / Delivered', count: fulfilledOtc, ratePct: percent(fulfilledOtc, totalOtc) },
          ],
        },
        {
          id: 'chat-rx-fulfillment',
          label: 'Live Chat -> E-Prescription -> Fulfillment',
          stages: [
            { label: 'Paid Live Chats', count: paidChats, ratePct: 100 },
            { label: 'E-Prescriptions Issued', count: rxIssued, ratePct: percent(rxIssued, paidChats) },
            { label: 'KTP + Face Verified', count: rxKyc, ratePct: percent(rxKyc, rxIssued) },
            { label: 'Fulfilled (Online / Pickup)', count: rxFulfilled, ratePct: percent(rxFulfilled, rxIssued) },
          ],
        },
        {
          id: 'appointment-confirm-pay',
          label: 'Appointment Confirm-to-Pay',
          stages: [
            { label: 'Slot Requests', count: aptRequested, ratePct: 100 },
            { label: 'Doctor Confirmed', count: aptConfirmed, ratePct: percent(aptConfirmed, aptRequested) },
            { label: 'Paid (24h Hold)', count: aptPaid, ratePct: percent(aptPaid, aptConfirmed) },
            { label: 'Completed Visits', count: aptCompleted, ratePct: percent(aptCompleted, aptPaid) },
          ],
        },
      ],
    });
  });

  // =========================================================================
  // FR-76: Reports Summary & Sanitized CSV / HTML / Printable HTML-PDF Exports
  // =========================================================================
  app.get(`${prefix}/reports/summary`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    const [exportsRes, grossRevRes, expiringValRes, couponsUsedRes] = await Promise.all([
      pool.query<{ cnt: string }>(
        `SELECT (
           (SELECT count(*) FROM orders_audit WHERE action = 'REPORT_EXPORTED' AND created_at >= now() - INTERVAL '30 days')
           + (SELECT count(*) FROM live_chat_audit WHERE action = 'REPORT_EXPORTED' AND created_at >= now() - INTERVAL '30 days')
           + (SELECT count(*) FROM products_audit WHERE action = 'REPORT_EXPORTED' AND created_at >= now() - INTERVAL '30 days')
           + (SELECT count(*) FROM coupons_audit WHERE action = 'REPORT_EXPORTED' AND created_at >= now() - INTERVAL '30 days')
         )::text AS cnt`,
      ),
      pool.query<{ total_idr: string }>(
        `SELECT (
           COALESCE((SELECT SUM(grand_total_idr) FROM orders WHERE paid_at >= now() - INTERVAL '30 days'), 0)
           + COALESCE((SELECT SUM(fee_idr) FROM consultation_sessions
               WHERE status IN ('WAITING_DOCTOR','ACTIVE','WRAP_UP','DOCTOR_CLOSE_PENDING','PATIENT_CLOSE_PENDING','CLOSED_DUAL','CLOSED_AUTO_24H')
                 AND created_at >= now() - INTERVAL '30 days'), 0)
           + COALESCE((SELECT SUM(fee_idr) FROM appointments WHERE paid_at >= now() - INTERVAL '30 days'), 0)
         )::text AS total_idr`,
      ),
      pool.query<{ total_idr: string }>(
        `SELECT COALESCE(SUM(pb.quantity::bigint * p.price_idr), 0)::text AS total_idr
         FROM product_batches pb
         JOIN products p ON p.id = pb.product_id
         WHERE pb.quantity > 0
           AND pb.expiry_date > CURRENT_DATE
           AND pb.expiry_date <= (CURRENT_DATE + INTERVAL '90 days')::date`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM coupon_redemptions WHERE redeemed_at >= now() - INTERVAL '30 days'`,
      ),
    ]);

    setNoStoreHeaders(reply);
    return reply.code(200).send({
      kpis: {
        reportsGenerated30d: Number(exportsRes.rows[0]?.cnt ?? 0),
        totalGrossRevenue30dIdr: grossRevRes.rows[0]?.total_idr ?? '0',
        expiringStockValue90dIdr: expiringValRes.rows[0]?.total_idr ?? '0',
        activeCouponsUsed: Number(couponsUsedRes.rows[0]?.cnt ?? 0),
      },
      catalog: REPORT_TYPES.map((type) => ({
        reportType: type,
        title: REPORT_CATALOG[type].title,
        description: REPORT_CATALOG[type].description,
      })),
    });
  });

  app.post(
    `${prefix}/reports/export`,
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ctx = await requireManagerOrDev(req, reply);
      if (!ctx) return;
      if (!checkAdminCsrf(req, reply)) return;

      const parsed = exportReportSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid report export request.',
        });
      }

      const { reportType, format, from, to, statusFilter, fulfillmentMode } = parsed.data;
      const rangeCheck = validateInclusiveUtcRange(from, to, MAX_DATE_RANGE_DAYS);
      if (!rangeCheck.ok) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: rangeCheck.message,
        });
      }

      const dataset = await generateReportDataset(
        reportType,
        rangeCheck.fromIso,
        rangeCheck.toExclusiveIso,
        statusFilter,
        fulfillmentMode,
      );

      const filterSummaryParts = [
        `UTC ${rangeCheck.fromLabel} to ${rangeCheck.toLabel}`,
        statusFilter ? `status=${sanitizePlainText(statusFilter)}` : null,
        fulfillmentMode ? `mode=${sanitizePlainText(fulfillmentMode)}` : null,
      ].filter(Boolean);
      const filterSummary = filterSummaryParts.join(' · ');

      const meta = REPORT_CATALOG[reportType];
      const now = new Date();
      const filename = buildReportFilenameUtc(reportType, format as ReportFormat, now);

      // Atomic immutable audit record for export action (fail-closed if audit insert fails)
      await pool.query(
        `INSERT INTO ${meta.auditTable} (
           actor_id, actor_role, entity_id, action, status, metadata
         ) VALUES ($1, $2, $3, 'REPORT_EXPORTED', 'SUCCESS', $4::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          ctx.userId,
          JSON.stringify({
            reportType,
            format,
            filterSummary,
            rowCount: dataset.rows.length,
            filename,
          }),
        ],
      );

      dispatchAnalyticsEvent({
        event: 'admin_report_exported',
        distinctId: ctx.userId,
        properties: { reportType, format, rowCount: dataset.rows.length },
      });

      setNoStoreHeaders(reply);
      if (format === 'CSV') {
        const csv = buildCsv(dataset.headers, dataset.rows);
        reply.header('Content-Type', 'text/csv; charset=utf-8');
        reply.header('Content-Disposition', `attachment; filename="${filename}"`);
        reply.header('X-Content-Type-Options', 'nosniff');
        return reply.code(200).send(csv);
      }

      const html = buildReportHtmlSnapshot({
        title: meta.title,
        reportType,
        generatedAtUtc: now.toISOString(),
        filterSummary,
        headers: dataset.headers,
        rows: dataset.rows,
        printable: format === 'PRINTABLE_HTML_PDF',
      });
      reply.header('Content-Type', 'text/html; charset=utf-8');
      reply.header(
        'Content-Disposition',
        `${format === 'HTML' ? 'attachment' : 'inline'}; filename="${filename}"`,
      );
      reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      reply.header('X-Content-Type-Options', 'nosniff');
      return reply.code(200).send(html);
    },
  );

  // =========================================================================
  // FR-82: DEVELOPER Access Audit (DEVELOPER role ONLY — registered before :domain)
  // =========================================================================
  app.get(`${prefix}/audit/developer-access`, async (req, reply) => {
    const ctx = await requireDeveloper(req, reply);
    if (!ctx) return;

    const query = req.query as {
      from?: string;
      to?: string;
      reasonCode?: string;
      targetId?: string;
      page?: string;
      pageSize?: string;
    };
    const rangeCheck = validateInclusiveUtcRange(query.from, query.to, MAX_DATE_RANGE_DAYS);
    if (!rangeCheck.ok) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: rangeCheck.message });
    }
    const { page, pageSize, offset } = parsePagination(query.page, query.pageSize);
    const wibDayStart = getWibDayStartIso();

    const where: string[] = [];
    const params: unknown[] = [];

    if (rangeCheck.fromIso) {
      params.push(rangeCheck.fromIso);
      where.push(`dal.accessed_at >= $${params.length}::timestamptz`);
    }
    if (rangeCheck.toExclusiveIso) {
      params.push(rangeCheck.toExclusiveIso);
      where.push(`dal.accessed_at < $${params.length}::timestamptz`);
    }
    if (query.reasonCode && /^[A-Z0-9_]+$/i.test(query.reasonCode.trim())) {
      params.push(query.reasonCode.trim().toUpperCase());
      where.push(`dal.reason_code = $${params.length}`);
    }
    if (query.targetId && query.targetId.trim()) {
      params.push(`%${query.targetId.trim()}%`);
      where.push(`dal.target_id::text ILIKE $${params.length}`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countParams = [...params];
    params.push(pageSize, offset);

    const [kpiRes, countRes, rowsRes] = await Promise.all([
      pool.query<{
        events_today: string;
        critical_events: string;
        unique_actors_7d: string;
        last_action_at: string | Date | null;
      }>(
        `SELECT
           count(*) FILTER (WHERE accessed_at >= $1::timestamptz)::text AS events_today,
           count(*) FILTER (WHERE reason_code IN ('SAFETY_INVESTIGATION','MISCONDUCT_REVIEW'))::text AS critical_events,
           count(DISTINCT developer_user_id) FILTER (WHERE accessed_at >= now() - INTERVAL '7 days')::text AS unique_actors_7d,
           MAX(accessed_at) AS last_action_at
         FROM developer_access_logs`,
        [wibDayStart],
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM developer_access_logs dal ${whereSql}`,
        countParams,
      ),
      pool.query<{
        id: string;
        developer_user_id: string;
        developer_name: string;
        target_type: string;
        target_id: string;
        reason_code: string;
        reason_note: string;
        ip_hash: string;
        accessed_at: string | Date;
      }>(
        `SELECT dal.id, dal.developer_user_id, u.full_name AS developer_name,
                dal.target_type, dal.target_id, dal.reason_code, dal.reason_note,
                dal.ip_hash, dal.accessed_at
         FROM developer_access_logs dal
         JOIN users u ON u.id = dal.developer_user_id
         ${whereSql}
         ORDER BY dal.accessed_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    setNoStoreHeaders(reply);
    return reply.code(200).send({
      domain: 'developer-access',
      kpis: {
        eventsToday: Number(kpi?.events_today ?? 0),
        criticalOverrideEvents: Number(kpi?.critical_events ?? 0),
        uniqueActors7d: Number(kpi?.unique_actors_7d ?? 0),
        lastRecordedActionAt: toIsoOrNull(kpi?.last_action_at),
        lastRecordedActionWib: kpi?.last_action_at
          ? getWibClock(new Date(kpi.last_action_at)).timestampLabel
          : 'No entries yet',
      },
      pagination: {
        page,
        pageSize,
        total: Number(countRes.rows[0]?.cnt ?? 0),
      },
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        developerUserId: r.developer_user_id,
        developerName: r.developer_name,
        targetType: r.target_type,
        targetId: r.target_id,
        reasonCode: r.reason_code,
        reasonNote: r.reason_note,
        ipHashPrefix: r.ip_hash.slice(0, 12),
        accessedAt: new Date(r.accessed_at).toISOString(),
        accessedAtWib: getWibClock(new Date(r.accessed_at)).timestampLabel,
      })),
    });
  });

  // =========================================================================
  // FR-77..FR-81: 7 Admin Manager-Only Immutable Audit Logs
  // =========================================================================
  app.get(`${prefix}/audit/:domain`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    const rawDomain = ((req.params as { domain?: string }).domain ?? '').toLowerCase();
    if (!(rawDomain in AUDIT_DOMAIN_TABLES)) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Audit domain not found' });
    }
    const domain = rawDomain as AuditDomain;
    const tableName = AUDIT_DOMAIN_TABLES[domain];

    const query = req.query as {
      status?: string | string[];
      from?: string;
      to?: string;
      actorId?: string;
      entityId?: string;
      page?: string;
      pageSize?: string;
    };
    const rangeCheck = validateInclusiveUtcRange(query.from, query.to, MAX_DATE_RANGE_DAYS);
    if (!rangeCheck.ok) {
      return reply.code(422).send({ error: 'VALIDATION_ERROR', message: rangeCheck.message });
    }

    const { page, pageSize, offset } = parsePagination(query.page, query.pageSize);
    const wibDayStart = getWibDayStartIso();

    const where: string[] = [];
    const params: unknown[] = [];

    const rawStatuses = Array.isArray(query.status)
      ? query.status
      : typeof query.status === 'string' && query.status.trim()
        ? query.status.split(',')
        : [];
    const statuses = rawStatuses
      .map((s) => s.trim().toUpperCase())
      .filter((s) => ALLOWED_AUDIT_STATUSES.has(s));
    if (statuses.length > 0) {
      params.push(statuses);
      where.push(`a.status::text = ANY($${params.length}::text[])`);
    }

    if (rangeCheck.fromIso) {
      params.push(rangeCheck.fromIso);
      where.push(`a.created_at >= $${params.length}::timestamptz`);
    }
    if (rangeCheck.toExclusiveIso) {
      params.push(rangeCheck.toExclusiveIso);
      where.push(`a.created_at < $${params.length}::timestamptz`);
    }

    const actorFilter = query.actorId?.trim();
    if (actorFilter) {
      if (actorFilter.toUpperCase() === 'SYSTEM') {
        where.push(`a.actor_id IS NULL`);
      } else if (uuidSchema.safeParse(actorFilter).success) {
        params.push(actorFilter);
        where.push(`a.actor_id = $${params.length}::uuid`);
      } else {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'actorId must be a valid opaque UUID or SYSTEM.',
        });
      }
    }

    if (query.entityId && query.entityId.trim()) {
      params.push(`%${query.entityId.trim()}%`);
      where.push(`a.entity_id::text ILIKE $${params.length}`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countParams = [...params];
    params.push(pageSize, offset);

    const [kpiRes, countRes, rowsRes, actorsRes] = await Promise.all([
      pool.query<{
        events_today: string;
        critical_events: string;
        unique_actors_7d: string;
        last_action_at: string | Date | null;
      }>(
        `SELECT
           count(*) FILTER (WHERE created_at >= $1::timestamptz)::text AS events_today,
           count(*) FILTER (WHERE status IN ('DENIED','FAILED','CONFLICT') OR action ILIKE '%VOID%' OR action ILIKE '%OVERRIDE%' OR action ILIKE '%RECONCIL%' OR action ILIKE '%AUTO_24H%')::text AS critical_events,
           count(DISTINCT actor_id) FILTER (WHERE actor_id IS NOT NULL AND created_at >= now() - INTERVAL '7 days')::text AS unique_actors_7d,
           MAX(created_at) AS last_action_at
         FROM ${tableName}`,
        [wibDayStart],
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM ${tableName} a ${whereSql}`,
        countParams,
      ),
      pool.query<{
        id: string;
        actor_id: string | null;
        actor_role: string | null;
        actor_name: string | null;
        entity_id: string;
        action: string;
        status: string;
        before_state: Record<string, unknown> | null;
        after_state: Record<string, unknown> | null;
        metadata: Record<string, unknown> | null;
        created_at: string | Date;
      }>(
        `SELECT a.id, a.actor_id, a.actor_role, u.full_name AS actor_name,
                a.entity_id, a.action, a.status::text,
                a.before_state, a.after_state, a.metadata, a.created_at
         FROM ${tableName} a
         LEFT JOIN users u ON u.id = a.actor_id
         ${whereSql}
         ORDER BY a.created_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
      pool.query<{ id: string; full_name: string; role: string }>(
        `SELECT id, full_name, role::text AS role
         FROM users
         WHERE role IN ('BASIC_ADMIN','ADMIN_MANAGER','DEVELOPER','DOCTOR')
         ORDER BY role ASC, full_name ASC
         LIMIT 100`,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    setNoStoreHeaders(reply);
    return reply.code(200).send({
      domain,
      kpis: {
        eventsToday: Number(kpi?.events_today ?? 0),
        criticalOverrideEvents: Number(kpi?.critical_events ?? 0),
        uniqueActors7d: Number(kpi?.unique_actors_7d ?? 0),
        lastRecordedActionAt: toIsoOrNull(kpi?.last_action_at),
        lastRecordedActionWib: kpi?.last_action_at
          ? getWibClock(new Date(kpi.last_action_at)).timestampLabel
          : 'No entries yet',
      },
      actors: [
        { id: 'SYSTEM', label: 'System', role: 'SYSTEM' },
        ...actorsRes.rows.map((u) => ({
          id: u.id,
          label: `${u.full_name} (${u.role})`,
          role: u.role,
        })),
      ],
      pagination: {
        page,
        pageSize,
        total: Number(countRes.rows[0]?.cnt ?? 0),
      },
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        actorId: r.actor_id ?? 'SYSTEM',
        actorLabel: r.actor_id ? (r.actor_name ?? r.actor_id.slice(0, 8)) : 'System',
        actorRole: r.actor_role ?? 'SYSTEM',
        entityId: r.entity_id,
        action: r.action,
        status: r.status,
        beforeState:
          domain === 'live-chats' ? stripForbiddenAuditKeys(r.before_state) : r.before_state,
        afterState:
          domain === 'live-chats' ? stripForbiddenAuditKeys(r.after_state) : r.after_state,
        metadata: domain === 'live-chats' ? stripForbiddenAuditKeys(r.metadata) : r.metadata,
        createdAt: new Date(r.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
      })),
    });
  });

  // =========================================================================
  // FR-82: UU PDP Pasal 46 Breach Incident Readiness Log (3x24h SLA, zero DELETE)
  // =========================================================================
  app.get(`${prefix}/breach-incidents`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;

    const [kpiRes, rowsRes] = await Promise.all([
      pool.query<{
        total_cnt: string;
        open_cnt: string;
        notified_cnt: string;
        overdue_cnt: string;
      }>(
        `SELECT
           count(*)::text AS total_cnt,
           count(*) FILTER (WHERE status = 'OPEN')::text AS open_cnt,
           count(*) FILTER (WHERE status = 'NOTIFIED')::text AS notified_cnt,
           count(*) FILTER (WHERE status = 'OPEN' AND notice_sla_due_at < now())::text AS overdue_cnt
         FROM uupdp_breach_incidents`,
      ),
      pool.query<{
        id: string;
        actor_id: string;
        actor_name: string;
        exposed_data_scope: string;
        incident_time_and_cause: string;
        remediation_steps: string;
        detected_at: string | Date;
        notice_sla_due_at: string | Date;
        status: string;
      }>(
        `SELECT bi.id, bi.actor_id, u.full_name AS actor_name,
                bi.exposed_data_scope, bi.incident_time_and_cause, bi.remediation_steps,
                bi.detected_at, bi.notice_sla_due_at, bi.status
         FROM uupdp_breach_incidents bi
         JOIN users u ON u.id = bi.actor_id
         ORDER BY bi.detected_at DESC
         LIMIT 100`,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    setNoStoreHeaders(reply);
    return reply.code(200).send({
      kpis: {
        totalIncidents: Number(kpi?.total_cnt ?? 0),
        openIncidents: Number(kpi?.open_cnt ?? 0),
        notifiedIncidents: Number(kpi?.notified_cnt ?? 0),
        overdueSlaCount: Number(kpi?.overdue_cnt ?? 0),
      },
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        actorName: r.actor_name,
        exposedDataScope: r.exposed_data_scope,
        incidentTimeAndCause: r.incident_time_and_cause,
        remediationSteps: r.remediation_steps,
        detectedAt: new Date(r.detected_at).toISOString(),
        detectedAtWib: getWibClock(new Date(r.detected_at)).timestampLabel,
        noticeSlaDueAt: new Date(r.notice_sla_due_at).toISOString(),
        noticeSlaDueAtWib: getWibClock(new Date(r.notice_sla_due_at)).timestampLabel,
        status: r.status,
      })),
    });
  });

  app.post(`${prefix}/breach-incidents`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const parsed = createBreachSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Provide all 3 mandatory UU PDP Pasal 46 notice fields.',
      });
    }

    const scopeClean = sanitizePlainText(parsed.data.exposedDataScope);
    const causeClean = sanitizePlainText(parsed.data.incidentTimeAndCause);
    const remediationClean = sanitizePlainText(parsed.data.remediationSteps);

    if (
      NIK_IN_TEXT_RE.test(scopeClean) ||
      NIK_IN_TEXT_RE.test(causeClean) ||
      NIK_IN_TEXT_RE.test(remediationClean)
    ) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Do not paste raw 16-digit KTP NIK numbers into breach incident notes.',
      });
    }

    const detectedAt = parsed.data.detectedAt ? new Date(parsed.data.detectedAt) : new Date();
    const res = await pool.query<{
      id: string;
      detected_at: string | Date;
      notice_sla_due_at: string | Date;
      status: string;
    }>(
      `INSERT INTO uupdp_breach_incidents (
         actor_id, exposed_data_scope, incident_time_and_cause, remediation_steps,
         detected_at, notice_sla_due_at, status
       ) VALUES ($1, $2, $3, $4, $5::timestamptz, $5::timestamptz + INTERVAL '72 hours', 'OPEN')
       RETURNING id, detected_at, notice_sla_due_at, status`,
      [ctx.userId, scopeClean, causeClean, remediationClean, detectedAt.toISOString()],
    );
    const created = res.rows[0]!;

    setNoStoreHeaders(reply);
    return reply.code(201).send({
      incident: {
        id: created.id,
        exposedDataScope: scopeClean,
        incidentTimeAndCause: causeClean,
        remediationSteps: remediationClean,
        detectedAt: new Date(created.detected_at).toISOString(),
        noticeSlaDueAt: new Date(created.notice_sla_due_at).toISOString(),
        status: created.status,
      },
    });
  });

  app.patch(`${prefix}/breach-incidents/:id`, async (req, reply) => {
    const ctx = await requireManagerOrDev(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Breach incident not found' });
    }
    const parsed = updateBreachSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid breach incident update.',
      });
    }

    const curRes = await pool.query<{ id: string; status: string; remediation_steps: string }>(
      `SELECT id, status, remediation_steps FROM uupdp_breach_incidents WHERE id = $1 LIMIT 1`,
      [idCheck.data],
    );
    const cur = curRes.rows[0];
    if (!cur) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Breach incident not found' });
    }
    const allowed = ALLOWED_BREACH_TRANSITIONS[cur.status] ?? [];
    if (!allowed.includes(parsed.data.status)) {
      return reply.code(409).send({
        error: 'INVALID_STATE_TRANSITION',
        message: `Cannot transition breach incident from ${cur.status} to ${parsed.data.status}.`,
      });
    }

    const nextRemediation = parsed.data.remediationSteps
      ? sanitizePlainText(parsed.data.remediationSteps)
      : cur.remediation_steps;
    if (NIK_IN_TEXT_RE.test(nextRemediation)) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Do not paste raw 16-digit KTP NIK numbers into breach incident notes.',
      });
    }

    const upd = await pool.query<{
      id: string;
      status: string;
      notice_sla_due_at: string | Date;
      remediation_steps: string;
    }>(
      `UPDATE uupdp_breach_incidents
       SET status = $2, remediation_steps = $3
       WHERE id = $1
       RETURNING id, status, notice_sla_due_at, remediation_steps`,
      [cur.id, parsed.data.status, nextRemediation],
    );
    const row = upd.rows[0]!;
    setNoStoreHeaders(reply);
    return reply.code(200).send({
      incident: {
        id: row.id,
        status: row.status,
        noticeSlaDueAt: new Date(row.notice_sla_due_at).toISOString(),
        remediationSteps: row.remediation_steps,
      },
    });
  });
}
