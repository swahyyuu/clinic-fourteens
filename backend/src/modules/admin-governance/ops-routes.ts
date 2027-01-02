import { opsOrdersBuyerRoleSchema } from '@clinic-fourteens/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../../db/client.js';
import {
  sweepBatchExpiryStatuses,
  sweepDoctorSipExpiryAlerts,
} from '../../jobs/expiry-sweeps.js';
import { getWibClock } from '../public-seo/helpers.js';
import {
  ALLOWED_PAID_ORDER_TRANSITIONS,
  checkAdminCsrf,
  getAdminBellCategories,
  getAdminSidebarAlertDots,
  getWibDayStartIso,
  isAllowedAdminCategoryForRole,
  isManagerOrDev,
  MANAGER_ONLY_BELL_CATEGORIES,
  maskPatientLabel,
  parseDateRange,
  parsePagination,
  requireStaff,
  sanitizeAdminTargetUrl,
  toIsoOrNull,
} from './helpers.js';

const uuidSchema = z.string().uuid();

const notifReadSchema = z
  .object({
    notificationId: uuidSchema.optional(),
    category: z.string().trim().min(1).max(60).optional(),
    markAll: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) => Boolean(v.notificationId) || Boolean(v.category) || v.markAll === true,
    'Provide notificationId, category, or markAll: true.',
  );

const updateOrderSchema = z
  .object({
    status: z.enum([
      'PAID_PROCESSING',
      'PACKING',
      'SHIPPED',
      'READY_FOR_PICKUP',
      'COLLECTED',
      'CANCELLED_UNPAID',
    ]),
    courierCode: z.string().trim().min(2).max(40).optional(),
    trackingNumber: z.string().trim().min(4).max(64).optional(),
    note: z.string().trim().max(240).optional(),
  })
  .strict();

const updateCourierConfigSchema = z
  .object({
    baseRateIdr: z.number().int().min(0).max(5_000_000).optional(),
    etaLabel: z.string().trim().min(2).max(80).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) => v.baseRateIdr !== undefined || v.etaLabel !== undefined || v.isActive !== undefined,
    'Provide at least one field to update.',
  );

const updateShipmentSchema = z
  .object({
    milestone: z.enum(['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'DELAYED']),
    trackingNumber: z.string().trim().min(4).max(64).optional(),
    note: z.string().trim().max(240).optional(),
  })
  .strict();

export async function adminOpsRoutes(app: FastifyInstance) {
  const prefix = '/api/ops';

  // -------------------------------------------------------------------------
  // FR-56 / FR-57 / FR-70: Overview & Live KPI Aggregates
  // -------------------------------------------------------------------------
  app.get(`${prefix}/overview`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    await sweepBatchExpiryStatuses();
    await sweepDoctorSipExpiryAlerts();
    const wibDayStart = getWibDayStartIso();
    const isMgr = isManagerOrDev(ctx.role);

    const [
      revenueOrdersRes,
      revenueChatsRes,
      revenueApptsRes,
      pendingOrdersRes,
      activePickupsRes,
      activeChatsRes,
      activeApptsRes,
      expiringBatchesRes,
      uupdpTicketsRes,
      sessionCountRes,
      recentOrdersRes,
      recentTicketsRes,
    ] = await Promise.all([
      pool.query<{ total: string }>(
        `SELECT COALESCE(SUM(grand_total_idr), 0)::text AS total
         FROM orders
         WHERE paid_at IS NOT NULL AND paid_at >= $1::timestamptz`,
        [wibDayStart],
      ),
      pool.query<{ total: string }>(
        `SELECT COALESCE(SUM(fee_idr), 0)::text AS total
         FROM consultation_sessions
         WHERE status IN ('WAITING_DOCTOR','ACTIVE','WRAP_UP','DOCTOR_CLOSE_PENDING','PATIENT_CLOSE_PENDING','CLOSED_DUAL','CLOSED_AUTO_24H')
           AND created_at >= $1::timestamptz`,
        [wibDayStart],
      ),
      pool.query<{ total: string }>(
        `SELECT COALESCE(SUM(fee_idr), 0)::text AS total
         FROM appointments
         WHERE paid_at IS NOT NULL AND paid_at >= $1::timestamptz`,
        [wibDayStart],
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM orders
         WHERE status IN ('PAID_PROCESSING','PACKING','SHIPPED','READY_FOR_PICKUP')`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM e_prescriptions
         WHERE status = 'ACTIVE_PICKUP' AND expires_at > now()`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM consultation_sessions
         WHERE status IN ('WAITING_DOCTOR','ACTIVE','WRAP_UP')`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM appointments
         WHERE status IN ('PENDING_DOCTOR_CONFIRM','AWAITING_PAYMENT_24H','CONFIRMED_PAID','CHECKED_IN')`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM product_batches
         WHERE quantity > 0
           AND expiry_date > CURRENT_DATE
           AND expiry_date <= (CURRENT_DATE + INTERVAL '90 days')::date`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM support_tickets
         WHERE category = 'PRIVACY_DATA_RIGHTS_UUPDP'
           AND status IN ('OPEN','IN_REVIEW','IN_PROGRESS','AWAITING_CUSTOMER','WAITING_USER')`,
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM user_sessions WHERE user_id = $1`,
        [ctx.userId],
      ),
      pool.query<{
        id: string;
        order_ref: string;
        fulfillment_mode: string;
        grand_total_idr: string;
        status: string;
        full_name: string;
        updated_at: string | Date;
      }>(
        `SELECT o.id, o.order_ref, o.fulfillment_mode, o.grand_total_idr::text, o.status,
                u.full_name, o.updated_at
         FROM orders o
         JOIN users u ON u.id = o.user_id
         ORDER BY o.updated_at DESC
         LIMIT 6`,
      ),
      pool.query<{
        id: string;
        ticket_ref: string;
        category: string;
        priority: string;
        status: string;
        updated_at: string | Date;
      }>(
        `SELECT id, ticket_ref, category, priority, status, updated_at
         FROM support_tickets
         ORDER BY updated_at DESC
         LIMIT 4`,
      ),
    ]);

    const todayRevenueIdr =
      Number(revenueOrdersRes.rows[0]?.total ?? 0) +
      Number(revenueChatsRes.rows[0]?.total ?? 0) +
      Number(revenueApptsRes.rows[0]?.total ?? 0);
    const pendingOrders = Number(pendingOrdersRes.rows[0]?.cnt ?? 0);
    const activePickups = Number(activePickupsRes.rows[0]?.cnt ?? 0);
    const activeChats = Number(activeChatsRes.rows[0]?.cnt ?? 0);
    const activeAppts = Number(activeApptsRes.rows[0]?.cnt ?? 0);
    const expiringBatches90d = Number(expiringBatchesRes.rows[0]?.cnt ?? 0);
    const openUupdpTickets = Number(uupdpTicketsRes.rows[0]?.cnt ?? 0);

    const quickAlerts: Record<string, number> = {
      expiringBatches90d,
      pendingPickupSlips: activePickups,
      openUupdpTickets,
    };

    if (isMgr) {
      const [pendingArticlesRes, sipWarningsRes, openReconRes, ktpMismatchRes] = await Promise.all([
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
          `SELECT count(*)::text AS cnt
           FROM kyc_verification_attempts
           WHERE outcome = 'NIK_MISMATCH'`,
        ),
      ]);
      quickAlerts.pendingArticleReviews = Number(pendingArticlesRes.rows[0]?.cnt ?? 0);
      quickAlerts.sipExpiring90d = Number(sipWarningsRes.rows[0]?.cnt ?? 0);
      quickAlerts.openReconciliationAlerts = Number(openReconRes.rows[0]?.cnt ?? 0);
      quickAlerts.blockedKtpMismatches = Number(ktpMismatchRes.rows[0]?.cnt ?? 0);
    }

    const recentActivity = [
      ...recentOrdersRes.rows.map((r) => ({
        id: r.id,
        ref: r.order_ref,
        type: 'ORDER' as const,
        label: `Order (${r.fulfillment_mode.replace(/_/g, ' ')})`,
        actorLabel: maskPatientLabel(r.full_name),
        amountIdr: Number(r.grand_total_idr),
        status: r.status,
        timestamp: new Date(r.updated_at).toISOString(),
        timestampWib: getWibClock(new Date(r.updated_at)).timestampLabel,
      })),
      ...recentTicketsRes.rows.map((t) => ({
        id: t.id,
        ref: t.ticket_ref,
        type: 'TICKET' as const,
        label: t.category === 'PRIVACY_DATA_RIGHTS_UUPDP' ? 'UU PDP Privacy Ticket' : 'Support Ticket',
        actorLabel: `Priority: ${t.priority}`,
        amountIdr: null,
        status: t.status,
        timestamp: new Date(t.updated_at).toISOString(),
        timestampWib: getWibClock(new Date(t.updated_at)).timestampLabel,
      })),
    ]
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
      .slice(0, 8);

    const firstTimeGreeting = Number(sessionCountRes.rows[0]?.cnt ?? 0) <= 1;
    const sidebarAlertDots = await getAdminSidebarAlertDots(ctx.role);

    return reply.code(200).send({
      role: ctx.role,
      staffName: ctx.user.full_name,
      firstTimeGreeting,
      kpis: [
        {
          id: 'today-revenue',
          label: "Today's Revenue (Rp)",
          valueIdr: todayRevenueIdr,
          trend: 'Paid orders, chats & appointments (WIB)',
          tooltip: 'Total settled IDR revenue recorded since 00:00 WIB across pharmacy, chat, and appointments.',
          tone: 'success',
        },
        {
          id: 'pending-orders-pickups',
          label: 'Pending Orders & Pickups',
          value: pendingOrders + activePickups,
          trend: `${pendingOrders} orders · ${activePickups} pickup slips`,
          tooltip: 'Paid orders awaiting packing/shipping/collection plus active unredeemed counter pickup slips.',
          tone: 'default',
        },
        {
          id: 'active-chats-appts',
          label: 'Active Chats / Appointments',
          value: activeChats + activeAppts,
          trend: `${activeChats} live chats · ${activeAppts} clinic slots`,
          tooltip: 'Active 15-minute live consultations and open 30-minute clinic appointment bookings.',
          tone: 'default',
        },
        {
          id: 'expiring-batches-90d',
          label: 'Expiring Batches (<=90d)',
          value: expiringBatches90d,
          trend: expiringBatches90d > 0 ? 'BPOM batches require FEFO priority' : 'All batches beyond 90 days',
          tooltip: 'Active stocked product batches expiring within the next 90 calendar days.',
          tone: expiringBatches90d > 0 ? 'warning' : 'default',
        },
      ],
      quickAlerts,
      recentActivity,
      sidebarAlertDots,
    });
  });

  // -------------------------------------------------------------------------
  // FR-58: Categorized Admin Notification Bells & Read State
  // -------------------------------------------------------------------------
  app.get(`${prefix}/notifications`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const query = req.query as { category?: string; unreadOnly?: string };
    const allowedCategories = getAdminBellCategories(ctx.role);

    if (query.category && query.category !== 'ALL') {
      if (
        ctx.role === 'BASIC_ADMIN' &&
        MANAGER_ONLY_BELL_CATEGORIES.has(query.category)
      ) {
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'This notification category is restricted to Admin Manager and Developer roles.',
        });
      }
      if (!isAllowedAdminCategoryForRole(query.category, ctx.role)) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: 'Unsupported notification category.',
        });
      }
    }

    const params: unknown[] = [ctx.userId, [...allowedCategories]];
    const where: string[] = [
      'user_id = $1',
      'category = ANY($2::text[])',
    ];

    if (query.category && query.category !== 'ALL') {
      params.push(query.category);
      where.push(`category = $${params.length}`);
    }
    if (query.unreadOnly === 'true') {
      where.push('read_at IS NULL');
    }

    const [itemsRes, unreadCountsRes, sidebarAlertDots] = await Promise.all([
      pool.query<{
        id: string;
        category: string;
        title: string;
        body: string;
        target_url: string | null;
        read_at: string | Date | null;
        created_at: string | Date;
      }>(
        `SELECT id, category, title, body, target_url, read_at, created_at
         FROM notifications
         WHERE ${where.join(' AND ')}
         ORDER BY created_at DESC
         LIMIT 50`,
        params,
      ),
      pool.query<{ category: string; unread: string }>(
        `SELECT category, count(*)::text AS unread
         FROM notifications
         WHERE user_id = $1
           AND category = ANY($2::text[])
           AND read_at IS NULL
         GROUP BY category`,
        [ctx.userId, [...allowedCategories]],
      ),
      getAdminSidebarAlertDots(ctx.role),
    ]);

    const unreadByCategory: Record<string, number> = {};
    let totalUnread = 0;
    for (const c of allowedCategories) unreadByCategory[c] = 0;
    for (const row of unreadCountsRes.rows) {
      const n = Number(row.unread);
      unreadByCategory[row.category] = n;
      totalUnread += n;
    }

    return reply.code(200).send({
      categories: [...allowedCategories],
      unreadByCategory,
      totalUnread,
      sidebarAlertDots,
      items: itemsRes.rows.map((r) => ({
        id: r.id,
        category: r.category,
        title: r.title,
        body: r.body,
        targetUrl: sanitizeAdminTargetUrl(r.target_url),
        readAt: toIsoOrNull(r.read_at),
        isRead: Boolean(r.read_at),
        createdAt: new Date(r.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
      })),
    });
  });

  app.patch(`${prefix}/notifications/read`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const parsed = notifReadSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid request payload.',
      });
    }

    const allowedCategories = getAdminBellCategories(ctx.role);
    const { notificationId, category, markAll } = parsed.data;

    if (category) {
      if (ctx.role === 'BASIC_ADMIN' && MANAGER_ONLY_BELL_CATEGORIES.has(category)) {
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Cannot modify Manager-only notification category.',
        });
      }
      if (!isAllowedAdminCategoryForRole(category, ctx.role)) {
        return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid category.' });
      }
      const res = await pool.query(
        `UPDATE notifications
         SET read_at = now()
         WHERE user_id = $1 AND category = $2 AND read_at IS NULL`,
        [ctx.userId, category],
      );
      return reply.code(200).send({ updated: res.rowCount ?? 0 });
    }

    if (notificationId) {
      const res = await pool.query(
        `UPDATE notifications
         SET read_at = now()
         WHERE id = $1 AND user_id = $2 AND category = ANY($3::text[]) AND read_at IS NULL`,
        [notificationId, ctx.userId, [...allowedCategories]],
      );
      return reply.code(200).send({ updated: res.rowCount ?? 0 });
    }

    if (markAll) {
      const res = await pool.query(
        `UPDATE notifications
         SET read_at = now()
         WHERE user_id = $1 AND category = ANY($2::text[]) AND read_at IS NULL`,
        [ctx.userId, [...allowedCategories]],
      );
      return reply.code(200).send({ updated: res.rowCount ?? 0 });
    }

    return reply.code(200).send({ updated: 0 });
  });

  // -------------------------------------------------------------------------
  // FR-59: Orders Ops (Strict Paid Finality — zero refund / paid-cancel)
  // -------------------------------------------------------------------------
  app.get(`${prefix}/orders`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const query = req.query as {
      status?: string;
      fulfillmentMode?: string;
      placedByRole?: string;
      buyerRole?: string;
      from?: string;
      to?: string;
      q?: string;
      page?: string;
      pageSize?: string;
    };

    const { page, pageSize, offset } = parsePagination(query.page, query.pageSize);
    const { fromIso, toExclusiveIso } = parseDateRange(query.from, query.to);
    const where: string[] = [];
    const params: unknown[] = [];

    const rawBuyerRole = query.placedByRole ?? query.buyerRole;
    if (rawBuyerRole !== undefined && rawBuyerRole.trim() !== '' && rawBuyerRole.trim().toUpperCase() !== 'ALL') {
      const roleCheck = opsOrdersBuyerRoleSchema.safeParse(rawBuyerRole.trim().toUpperCase());
      if (!roleCheck.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'placedByRole filter must be CUSTOMER or DOCTOR.',
        });
      }
      params.push(roleCheck.data);
      where.push(`o.placed_by_role::text = $${params.length}`);
    }

    if (query.status) {
      const statuses = query.status
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z_]+$/.test(s));
      if (statuses.length > 0) {
        params.push(statuses);
        where.push(`o.status::text = ANY($${params.length}::text[])`);
      }
    }
    if (query.fulfillmentMode && /^[A-Z_]+$/.test(query.fulfillmentMode.toUpperCase())) {
      params.push(query.fulfillmentMode.toUpperCase());
      where.push(`o.fulfillment_mode::text = $${params.length}`);
    }
    if (fromIso) {
      params.push(fromIso);
      where.push(`o.created_at >= $${params.length}::timestamptz`);
    }
    if (toExclusiveIso) {
      params.push(toExclusiveIso);
      where.push(`o.created_at < $${params.length}::timestamptz`);
    }
    if (query.q && query.q.trim()) {
      params.push(`%${query.q.trim()}%`);
      where.push(`(o.order_ref ILIKE $${params.length} OR o.id::text ILIKE $${params.length})`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countParams = [...params];
    params.push(pageSize, offset);

    const [kpiRes, countRes, rowsRes] = await Promise.all([
      pool.query<{
        awaiting_packing: string;
        ready_pickup: string;
        in_delivery: string;
        unpaid_expired_7d: string;
      }>(
        `SELECT
           count(*) FILTER (WHERE status IN ('PAID_PROCESSING','PACKING'))::text AS awaiting_packing,
           count(*) FILTER (WHERE status = 'READY_FOR_PICKUP')::text AS ready_pickup,
           count(*) FILTER (WHERE status = 'SHIPPED')::text AS in_delivery,
           count(*) FILTER (WHERE status IN ('PAYMENT_EXPIRED','CANCELLED_UNPAID') AND updated_at >= now() - INTERVAL '7 days')::text AS unpaid_expired_7d
         FROM orders`,
      ),
      pool.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM orders o ${whereSql}`, countParams),
      pool.query<{
        id: string;
        order_ref: string;
        fulfillment_mode: string;
        courier_code: string | null;
        tracking_number: string | null;
        grand_total_idr: string;
        otc_subtotal_idr: string;
        rx_subtotal_idr: string;
        coupon_discount_idr: string;
        shipping_fee_idr: string;
        status: string;
        prescription_id: string | null;
        placed_by_role: string;
        full_name: string;
        paid_at: string | Date | null;
        created_at: string | Date;
        updated_at: string | Date;
      }>(
        `SELECT o.id, o.order_ref, o.fulfillment_mode, o.courier_code, o.tracking_number,
                o.grand_total_idr::text, o.otc_subtotal_idr::text, o.rx_subtotal_idr::text,
                o.coupon_discount_idr::text, o.shipping_fee_idr::text,
                o.status, o.prescription_id, o.placed_by_role::text AS placed_by_role,
                u.full_name, o.paid_at, o.created_at, o.updated_at
         FROM orders o
         JOIN users u ON u.id = o.user_id
         ${whereSql}
         ORDER BY o.created_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    return reply.code(200).send({
      kpis: {
        awaitingPacking: Number(kpi?.awaiting_packing ?? 0),
        readyForPickup: Number(kpi?.ready_pickup ?? 0),
        inDelivery: Number(kpi?.in_delivery ?? 0),
        unpaidExpiredCancelled7d: Number(kpi?.unpaid_expired_7d ?? 0),
      },
      pagination: {
        page,
        pageSize,
        total: Number(countRes.rows[0]?.cnt ?? 0),
      },
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        orderRef: r.order_ref,
        customerLabel: maskPatientLabel(r.full_name),
        placedByRole: r.placed_by_role,
        fulfillmentMode: r.fulfillment_mode,
        courierCode: r.courier_code,
        trackingNumber: r.tracking_number,
        otcSubtotalIdr: Number(r.otc_subtotal_idr),
        rxSubtotalIdr: Number(r.rx_subtotal_idr),
        couponDiscountIdr: Number(r.coupon_discount_idr),
        shippingFeeIdr: Number(r.shipping_fee_idr),
        grandTotalIdr: Number(r.grand_total_idr),
        status: r.status,
        hasEPrescription: Boolean(r.prescription_id),
        paidAt: toIsoOrNull(r.paid_at),
        createdAt: new Date(r.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
      })),
    });
  });

  app.get(`${prefix}/orders/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Order not found' });
    }

    const orderRes = await pool.query<{
      id: string;
      order_ref: string;
      fulfillment_mode: string;
      courier_code: string | null;
      tracking_number: string | null;
      shipping_address_snapshot: Record<string, unknown> | null;
      otc_subtotal_idr: string;
      rx_subtotal_idr: string;
      coupon_discount_idr: string;
      shipping_fee_idr: string;
      grand_total_idr: string;
      status: string;
      prescription_id: string | null;
      rx_status: string | null;
      rx_pickup_ref: string | null;
      placed_by_role: string;
      full_name: string;
      paid_at: string | Date | null;
      completed_at: string | Date | null;
      created_at: string | Date;
    }>(
      `SELECT o.id, o.order_ref, o.fulfillment_mode, o.courier_code, o.tracking_number,
              o.shipping_address_snapshot,
              o.otc_subtotal_idr::text, o.rx_subtotal_idr::text, o.coupon_discount_idr::text,
              o.shipping_fee_idr::text, o.grand_total_idr::text, o.status,
              o.prescription_id, ep.status::text AS rx_status, ep.pickup_ref_id AS rx_pickup_ref,
              o.placed_by_role::text AS placed_by_role,
              u.full_name, o.paid_at, o.completed_at, o.created_at
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN e_prescriptions ep ON ep.id = o.prescription_id
       WHERE o.id = $1
       LIMIT 1`,
      [idCheck.data],
    );
    const o = orderRes.rows[0];
    if (!o) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Order not found' });
    }

    const itemsRes = await pool.query<{
      id: string;
      product_name: string;
      bpom_nie: string;
      batch_lot_code: string;
      expiry_date: string | Date;
      quantity: number;
      unit_price_idr: string;
      line_total_idr: string;
      is_obat_keras: boolean;
    }>(
      `SELECT oi.id, p.name AS product_name, p.bpom_nie, pb.batch_lot_code, pb.expiry_date,
              oi.quantity, oi.unit_price_idr::text, oi.line_total_idr::text, oi.is_obat_keras
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
       JOIN product_batches pb ON pb.id = oi.batch_id
       WHERE oi.order_id = $1
       ORDER BY oi.id ASC`,
      [o.id],
    );

    // Strip any raw phone/coordinates if present; expose safe fulfillment destination summary
    const addr = o.shipping_address_snapshot ?? {};
    const safeDestination = {
      city: typeof addr.city === 'string' ? addr.city : null,
      district: typeof addr.district === 'string' ? addr.district : null,
      postalCode: typeof addr.postalCode === 'string' ? addr.postalCode : null,
      streetAddress: typeof addr.streetAddress === 'string' ? addr.streetAddress : null,
    };

    return reply.code(200).send({
      order: {
        id: o.id,
        orderRef: o.order_ref,
        customerLabel: maskPatientLabel(o.full_name),
        placedByRole: o.placed_by_role,
        fulfillmentMode: o.fulfillment_mode,
        courierCode: o.courier_code,
        trackingNumber: o.tracking_number,
        destination: safeDestination,
        otcSubtotalIdr: Number(o.otc_subtotal_idr),
        rxSubtotalIdr: Number(o.rx_subtotal_idr),
        couponDiscountIdr: Number(o.coupon_discount_idr),
        shippingFeeIdr: Number(o.shipping_fee_idr),
        grandTotalIdr: Number(o.grand_total_idr),
        status: o.status,
        allowedNextStatuses: ALLOWED_PAID_ORDER_TRANSITIONS[o.status] ?? [],
        ePrescriptionVerified: Boolean(o.prescription_id),
        ePrescriptionRef: o.rx_pickup_ref,
        ePrescriptionStatus: o.rx_status,
        paidAt: toIsoOrNull(o.paid_at),
        completedAt: toIsoOrNull(o.completed_at),
        createdAt: new Date(o.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(o.created_at)).timestampLabel,
        items: itemsRes.rows.map((it) => ({
          id: it.id,
          productName: it.product_name,
          bpomNie: it.bpom_nie.trim(),
          batchLotCode: it.batch_lot_code,
          batchExpiryDate:
            typeof it.expiry_date === 'string'
              ? it.expiry_date.slice(0, 10)
              : new Date(it.expiry_date).toISOString().slice(0, 10),
          quantity: it.quantity,
          unitPriceIdr: Number(it.unit_price_idr),
          lineTotalIdr: Number(it.line_total_idr),
          isObatKeras: it.is_obat_keras,
        })),
      },
    });
  });

  app.patch(`${prefix}/orders/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Order not found' });
    }
    const parsed = updateOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid order transition payload.',
      });
    }

    const { status: targetStatus, courierCode, trackingNumber, note } = parsed.data;
    if (targetStatus === 'CANCELLED_UNPAID') {
      return reply.code(409).send({
        error: 'PAID_FINALITY_VIOLATION',
        message: 'Paid orders cannot be cancelled or refunded in Clinic Fourteens.',
      });
    }

    if (targetStatus === 'SHIPPED' && (!courierCode || !trackingNumber)) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Both courierCode and trackingNumber are required to mark an order SHIPPED.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        order_ref: string;
        user_id: string;
        status: string;
        fulfillment_mode: string;
        courier_code: string | null;
        tracking_number: string | null;
      }>(
        `SELECT id, order_ref, user_id, status, fulfillment_mode, courier_code, tracking_number
         FROM orders
         WHERE id = $1
         FOR UPDATE`,
        [idCheck.data],
      );
      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Order not found' });
      }

      const allowedNext = ALLOWED_PAID_ORDER_TRANSITIONS[cur.status] ?? [];
      if (!allowedNext.includes(targetStatus)) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'INVALID_STATE_TRANSITION',
          message: `Cannot transition order from ${cur.status} to ${targetStatus}.`,
        });
      }

      const updatedCourier = courierCode ?? cur.courier_code;
      const updatedTracking = trackingNumber ?? cur.tracking_number;

      const updRes = await client.query<{ status: string; updated_at: string | Date }>(
        `UPDATE orders
         SET status = $2::order_status_enum,
             courier_code = $3,
             tracking_number = $4,
             updated_at = now()
         WHERE id = $1
         RETURNING status, updated_at`,
        [cur.id, targetStatus, updatedCourier, updatedTracking],
      );

      await client.query(
        `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'ORDER_STATUS_UPDATED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          cur.id,
          JSON.stringify({
            status: cur.status,
            courierCode: cur.courier_code,
            trackingNumber: cur.tracking_number,
          }),
          JSON.stringify({
            status: targetStatus,
            courierCode: updatedCourier,
            trackingNumber: updatedTracking,
          }),
          JSON.stringify({ orderRef: cur.order_ref, note: note ?? null }),
        ],
      );

      const statusMsg =
        targetStatus === 'PACKING'
          ? `Order ${cur.order_ref} is now being packed at our pharmacy.`
          : targetStatus === 'SHIPPED'
            ? `Order ${cur.order_ref} has shipped (${updatedCourier} · ${updatedTracking}).`
            : targetStatus === 'READY_FOR_PICKUP'
              ? `Order ${cur.order_ref} is ready for Clinic Self-Pickup.`
              : `Order ${cur.order_ref} has been marked collected.`;

      await client.query(
        `INSERT INTO notifications (user_id, category, title, body, target_url)
         VALUES ($1, 'Orders', $2, $3, $4)`,
        [cur.user_id, `Order update: ${cur.order_ref}`, statusMsg, `/account/orders/${cur.id}`],
      );

      await client.query('COMMIT');
      return reply.code(200).send({
        order: {
          id: cur.id,
          orderRef: cur.order_ref,
          status: updRes.rows[0]!.status,
          courierCode: updatedCourier,
          trackingNumber: updatedTracking,
          updatedAt: new Date(updRes.rows[0]!.updated_at).toISOString(),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // -------------------------------------------------------------------------
  // FR-61: Couriers Ops & Shipment Milestones
  // -------------------------------------------------------------------------
  app.get(`${prefix}/couriers`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;

    const [servicesRes, shipmentsRes, kpiRes] = await Promise.all([
      pool.query<{
        id: string;
        code: string;
        display_name: string;
        fulfillment_mode: string;
        base_rate_idr: string;
        eta_label: string;
        logo_slot: string;
        is_active: boolean;
        updated_at: string | Date;
      }>(
        `SELECT id, code, display_name, fulfillment_mode, base_rate_idr::text, eta_label,
                logo_slot, is_active, updated_at
         FROM courier_services
         ORDER BY base_rate_idr ASC`,
      ),
      pool.query<{
        id: string;
        order_ref: string;
        fulfillment_mode: string;
        courier_code: string | null;
        tracking_number: string | null;
        status: string;
        full_name: string;
        updated_at: string | Date;
      }>(
        `SELECT o.id, o.order_ref, o.fulfillment_mode, o.courier_code, o.tracking_number,
                o.status, u.full_name, o.updated_at
         FROM orders o
         JOIN users u ON u.id = o.user_id
         WHERE o.status IN ('SHIPPED','DELIVERED')
         ORDER BY o.updated_at DESC
         LIMIT 50`,
      ),
      pool.query<{
        active_couriers: string;
        instant_transit: string;
        regular_transit: string;
        delayed_count: string;
      }>(
        `SELECT
           (SELECT count(*) FROM courier_services WHERE is_active = true)::text AS active_couriers,
           (SELECT count(*) FROM orders WHERE status = 'SHIPPED' AND fulfillment_mode IN ('INSTANT','SAME_DAY'))::text AS instant_transit,
           (SELECT count(*) FROM orders WHERE status = 'SHIPPED' AND fulfillment_mode = 'REGULAR')::text AS regular_transit,
           (SELECT count(*) FROM orders WHERE status = 'SHIPPED' AND updated_at < now() - INTERVAL '3 days')::text AS delayed_count`,
      ),
    ]);

    const kpi = kpiRes.rows[0];
    return reply.code(200).send({
      kpis: {
        activeCouriers: Number(kpi?.active_couriers ?? 0),
        instantInTransit: Number(kpi?.instant_transit ?? 0),
        regularInTransit: Number(kpi?.regular_transit ?? 0),
        delayedShipments: Number(kpi?.delayed_count ?? 0),
      },
      services: servicesRes.rows.map((s) => ({
        id: s.id,
        code: s.code,
        displayName: s.display_name,
        fulfillmentMode: s.fulfillment_mode,
        baseRateIdr: Number(s.base_rate_idr),
        etaLabel: s.eta_label,
        logoSlot: s.logo_slot,
        isActive: s.is_active,
        updatedAt: new Date(s.updated_at).toISOString(),
      })),
      shipments: shipmentsRes.rows.map((o) => ({
        orderId: o.id,
        orderRef: o.order_ref,
        customerLabel: maskPatientLabel(o.full_name),
        fulfillmentMode: o.fulfillment_mode,
        courierCode: o.courier_code,
        trackingNumber: o.tracking_number,
        status: o.status,
        delayed: o.status === 'SHIPPED' && Date.now() - new Date(o.updated_at).getTime() > 3 * 86_400_000,
        updatedAt: new Date(o.updated_at).toISOString(),
        updatedAtWib: getWibClock(new Date(o.updated_at)).timestampLabel,
      })),
    });
  });

  app.patch(`${prefix}/couriers/:id`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { id: string }).id);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Courier service not found' });
    }
    const parsed = updateCourierConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid courier config update.',
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        code: string;
        base_rate_idr: string;
        eta_label: string;
        is_active: boolean;
      }>(
        `SELECT id, code, base_rate_idr::text, eta_label, is_active
         FROM courier_services WHERE id = $1 FOR UPDATE`,
        [idCheck.data],
      );
      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Courier service not found' });
      }

      const nextRate = parsed.data.baseRateIdr ?? Number(cur.base_rate_idr);
      const nextEta = parsed.data.etaLabel ?? cur.eta_label;
      const nextActive = parsed.data.isActive ?? cur.is_active;

      const updRes = await client.query<{
        id: string;
        code: string;
        display_name: string;
        fulfillment_mode: string;
        base_rate_idr: string;
        eta_label: string;
        logo_slot: string;
        is_active: boolean;
        updated_at: string | Date;
      }>(
        `UPDATE courier_services
         SET base_rate_idr = $2::bigint,
             eta_label = $3,
             is_active = $4,
             updated_at = now()
         WHERE id = $1
         RETURNING id, code, display_name, fulfillment_mode, base_rate_idr::text, eta_label, logo_slot, is_active, updated_at`,
        [cur.id, nextRate.toString(), nextEta, nextActive],
      );

      await client.query(
        `INSERT INTO couriers_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'COURIER_CONFIG_UPDATED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          cur.id,
          JSON.stringify({
            baseRateIdr: Number(cur.base_rate_idr),
            etaLabel: cur.eta_label,
            isActive: cur.is_active,
          }),
          JSON.stringify({
            baseRateIdr: nextRate,
            etaLabel: nextEta,
            isActive: nextActive,
          }),
          JSON.stringify({ code: cur.code }),
        ],
      );

      await client.query('COMMIT');
      const s = updRes.rows[0]!;
      return reply.code(200).send({
        service: {
          id: s.id,
          code: s.code,
          displayName: s.display_name,
          fulfillmentMode: s.fulfillment_mode,
          baseRateIdr: Number(s.base_rate_idr),
          etaLabel: s.eta_label,
          logoSlot: s.logo_slot,
          isActive: s.is_active,
          updatedAt: new Date(s.updated_at).toISOString(),
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch(`${prefix}/couriers/shipments/:orderId`, async (req, reply) => {
    const ctx = await requireStaff(req, reply);
    if (!ctx) return;
    if (!checkAdminCsrf(req, reply)) return;

    const idCheck = uuidSchema.safeParse((req.params as { orderId: string }).orderId);
    if (!idCheck.success) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Shipment order not found' });
    }
    const parsed = updateShipmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid shipment milestone payload.',
      });
    }

    const { milestone, trackingNumber, note } = parsed.data;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query<{
        id: string;
        order_ref: string;
        user_id: string;
        status: string;
        tracking_number: string | null;
      }>(
        `SELECT id, order_ref, user_id, status, tracking_number
         FROM orders WHERE id = $1 FOR UPDATE`,
        [idCheck.data],
      );
      const cur = curRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Shipment order not found' });
      }
      if (!['SHIPPED', 'DELIVERED'].includes(cur.status)) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'INVALID_STATE_TRANSITION',
          message: `Shipments can only be updated while SHIPPED (current: ${cur.status}).`,
        });
      }

      const nextTracking = trackingNumber ?? cur.tracking_number;
      const nextOrderStatus = milestone === 'DELIVERED' ? 'DELIVERED' : cur.status;

      await client.query(
        `UPDATE orders
         SET status = $2::order_status_enum,
             tracking_number = $3,
             updated_at = now()
         WHERE id = $1`,
        [cur.id, nextOrderStatus, nextTracking],
      );

      await client.query(
        `INSERT INTO couriers_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'SHIPMENT_MILESTONE_UPDATED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          ctx.userId,
          ctx.role,
          cur.id,
          JSON.stringify({ status: cur.status, trackingNumber: cur.tracking_number }),
          JSON.stringify({ status: nextOrderStatus, milestone, trackingNumber: nextTracking }),
          JSON.stringify({ orderRef: cur.order_ref, note: note ?? null }),
        ],
      );

      if (milestone === 'DELIVERED' && cur.status !== 'DELIVERED') {
        await client.query(
          `INSERT INTO orders_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
           VALUES ($1, $2, $3, 'ORDER_MARKED_DELIVERED', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            cur.id,
            JSON.stringify({ status: cur.status }),
            JSON.stringify({ status: 'DELIVERED' }),
            JSON.stringify({ orderRef: cur.order_ref, source: 'COURIERS_OPS' }),
          ],
        );

        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'Orders', $2, $3, $4)`,
          [
            cur.user_id,
            `Order delivered: ${cur.order_ref}`,
            `Your order ${cur.order_ref} has been delivered. Confirm receipt to unlock product reviews.`,
            `/account/orders/${cur.id}`,
          ],
        );
      }

      await client.query('COMMIT');
      return reply.code(200).send({
        shipment: {
          orderId: cur.id,
          orderRef: cur.order_ref,
          milestone,
          status: nextOrderStatus,
          trackingNumber: nextTracking,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });
}
