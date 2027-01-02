import {
  DRUG_CLASSIFICATIONS,
  formatExpiryMonthYear,
  isValidPublicMediaKey,
  productDoctorsQuerySchema,
  publicPharmacyQuerySchema,
  publicProductReviewsQuerySchema,
  resolvePublicMediaUrl,
  type DrugClassification,
} from '@clinic-fourteens/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pool } from '../../db/client.js';
import {
  isStaffRole,
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
  verifyRequestOriginAndCsrf,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { ACTIVE_LIVE_CHAT_STATUSES } from '../live-chat/helpers.js';
import {
  buildDoctorPricing,
  loadDiscountMaps,
} from '../public-seo/consultation-discounts.js';
import {
  computeDoctorAvailability,
  getWibClock,
  MAX_ACTIVE_DOCTOR_CHATS,
} from '../public-seo/helpers.js';
import { resolveRequestHostKind } from '../../security/host-guard.js';
import {
  buildCouponTermsList,
  calculateCartTotalsAndCoupon,
  formatDateOnly,
  normalizeCouponCode,
  parseCsvParam,
  type CouponEvaluationInput,
} from './helpers.js';
import {
  bodyAttemptsPrescriptionAttachment,
  buildObatTerbatasERxBlockedPayload,
  buildQuotaExceededPayload,
  computeWeeklyQuotaUsage,
  lockUserForQuota,
} from './quota.js';
import { fetchProductReviewsPayload } from './reviews-helper.js';

const uuidSchema = z.string().uuid();
const slugSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const wishlistAddBodySchema = z
  .object({
    productId: uuidSchema,
  })
  .strict();

const cartAddBodySchema = z
  .object({
    productId: uuidSchema,
    quantity: z.coerce.number().int().min(1).max(99).default(1),
  })
  .strict();

const cartPatchBodySchema = z
  .object({
    quantity: z.coerce.number().int().min(1).max(99),
  })
  .strict();

const couponApplyBodySchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(3, 'Coupon code must be at least 3 characters')
      .max(32, 'Coupon code must be at most 32 characters')
      .regex(/^[A-Za-z0-9-]+$/, 'Coupon code may only contain letters, numbers, and dashes')
      .transform(normalizeCouponCode),
  })
  .strict();

const PUBLIC_PRODUCT_MEDIA_RE = /^[0-9a-f-]+\.webp$/;

function toProductImageUrls(keys: unknown): string[] {
  if (!Array.isArray(keys)) return [];
  const urls: string[] = [];
  for (const k of keys) {
    if (typeof k !== 'string') continue;
    if (k.startsWith('medicine-image/') && isValidPublicMediaKey(k)) {
      const resolved = resolvePublicMediaUrl(k);
      if (resolved) urls.push(resolved);
      continue;
    }
    const name = k.split('/').pop();
    if (name && PUBLIC_PRODUCT_MEDIA_RE.test(name)) {
      urls.push(`/api/public/media/products/${name}`);
    }
  }
  return urls;
}

const VALID_CLASS_SET = new Set<string>(DRUG_CLASSIFICATIONS);

function checkCsrf(req: FastifyRequest, reply: FastifyReply): boolean {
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

async function requireAuth(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedContext | null> {
  const ctx = await loadSessionContext(req);
  if (!ctx) {
    setNoStoreHeaders(reply);
    void reply.code(401).send({
      error: 'UNAUTHENTICATED',
      message: 'Please sign in to continue',
    });
    return null;
  }
  return ctx;
}

async function getOrCreateCartId(userId: string): Promise<string> {
  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM carts WHERE user_id = $1 LIMIT 1`,
    [userId],
  );
  if (existing.rows[0]) return existing.rows[0].id;
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO carts (user_id) VALUES ($1)
     ON CONFLICT (user_id) DO UPDATE SET updated_at = carts.updated_at
     RETURNING id`,
    [userId],
  );
  return inserted.rows[0]!.id;
}

interface CartRow {
  item_id: string;
  product_id: string;
  slug: string;
  name: string;
  price_idr: string;
  quantity: number;
  prescription_id: string | null;
  is_rx_locked: boolean;
  bpom_nie: string;
  class_code: DrugClassification;
  class_label: string;
  dosage_form: string;
  manufacturer_name: string;
  available_stock: string;
  earliest_lot: string | null;
  earliest_expiry: string | Date | null;
  product_status: string;
  weekly_max_qty_per_account: number | null;
}

interface CouponDbRow {
  id: string;
  code: string;
  scope: string;
  discount_type: 'PERCENTAGE' | 'FIXED_IDR';
  discount_value: string;
  max_discount_idr: string | null;
  min_otc_spend_idr: string;
  max_uses: number;
  used_count: number;
  per_user_limit: number;
  starts_at: string | Date | null;
  ends_at: string | Date | null;
  is_active: boolean;
  user_redemptions: string | number;
}

function toCouponInput(row: CouponDbRow): CouponEvaluationInput {
  return {
    id: row.id,
    code: row.code,
    scope: row.scope,
    discountType: row.discount_type,
    discountValue: BigInt(row.discount_value),
    maxDiscountIdr: row.max_discount_idr !== null ? BigInt(row.max_discount_idr) : null,
    minOtcSpendIdr: BigInt(row.min_otc_spend_idr),
    maxUses: row.max_uses,
    usedCount: row.used_count,
    perUserLimit: row.per_user_limit,
    userRedemptions: Number(row.user_redemptions ?? 0),
    startsAt: row.starts_at ? new Date(row.starts_at) : null,
    endsAt: row.ends_at ? new Date(row.ends_at) : null,
    isActive: row.is_active,
  };
}

async function buildCartPayload(userId: string) {
  const now = new Date();
  const todayWib = getWibClock(now).dateIso;

  const cartRes = await pool.query<{ id: string; coupon_id: string | null }>(
    `SELECT id, coupon_id FROM carts WHERE user_id = $1 LIMIT 1`,
    [userId],
  );
  const cart = cartRes.rows[0];
  if (!cart) {
    return {
      items: [],
      appliedCoupon: null,
      couponWarning: null,
      otcSubtotalIdr: '0',
      rxSubtotalIdr: '0',
      couponDiscountIdr: '0',
      grandSubtotalIdr: '0',
      totalQuantity: 0,
      hasStockWarning: false,
    };
  }

  const itemsRes = await pool.query<CartRow>(
    `SELECT
       ci.id AS item_id,
       p.id AS product_id,
       p.slug,
       p.name,
       p.price_idr::text,
       ci.quantity,
       ci.prescription_id,
       ci.is_rx_locked,
       p.bpom_nie,
       p.status AS product_status,
       p.weekly_max_qty_per_account,
       dc.code AS class_code,
       dc.display_name AS class_label,
       df.name AS dosage_form,
       m.company_name AS manufacturer_name,
       COALESCE(fefo.available_stock, 0)::text AS available_stock,
       fefo.earliest_lot,
       fefo.earliest_expiry
     FROM cart_items ci
     JOIN products p ON p.id = ci.product_id
     JOIN drug_classifications dc ON dc.id = p.classification_id
     JOIN dosage_forms df ON df.id = p.dosage_form_id
     JOIN manufacturers m ON m.id = p.manufacturer_id
     LEFT JOIN LATERAL (
       SELECT
         SUM(b.quantity - b.reserved_quantity) AS available_stock,
         (ARRAY_AGG(b.batch_lot_code ORDER BY b.expiry_date ASC, b.id ASC))[1] AS earliest_lot,
         MIN(b.expiry_date) AS earliest_expiry
       FROM product_batches b
       WHERE b.product_id = p.id
         AND b.expiry_date > $2::date
         AND (b.quantity - b.reserved_quantity) > 0
     ) fefo ON true
     WHERE ci.cart_id = $1
     ORDER BY ci.created_at ASC, ci.id ASC`,
    [cart.id, todayWib],
  );

  let couponInput: CouponEvaluationInput | null = null;
  if (cart.coupon_id) {
    const couponRes = await pool.query<CouponDbRow>(
      `SELECT
         c.id, c.code, c.scope, c.discount_type, c.discount_value::text,
         c.max_discount_idr::text, c.min_otc_spend_idr::text,
         c.max_uses, c.used_count, c.per_user_limit, c.starts_at, c.ends_at, c.is_active,
         (SELECT COUNT(*)::int FROM coupon_redemptions cr WHERE cr.coupon_id = c.id AND cr.user_id = $2) AS user_redemptions
       FROM coupons c
       WHERE c.id = $1
       LIMIT 1`,
      [cart.coupon_id, userId],
    );
    if (couponRes.rows[0]) {
      couponInput = toCouponInput(couponRes.rows[0]);
    }
  }

  let hasStockWarning = false;
  const serializedItems = await Promise.all(
    itemsRes.rows.map(async (row) => {
      const unitPrice = BigInt(row.price_idr);
      const availableFefoStock = Number(row.available_stock ?? 0);
      const isObatKeras = row.class_code === 'OBAT_KERAS';
      const isObatTerbatas = row.class_code === 'OBAT_BEBAS_TERBATAS';
      let stockWarning: 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'EXCEEDS_AVAILABLE' | null = null;
      if (row.product_status !== 'PUBLISHED') {
        stockWarning = 'UNAVAILABLE';
        hasStockWarning = true;
      } else if (availableFefoStock <= 0) {
        stockWarning = 'OUT_OF_STOCK';
        hasStockWarning = true;
      } else if (row.quantity > availableFefoStock) {
        stockWarning = 'EXCEEDS_AVAILABLE';
        hasStockWarning = true;
      }

      const weeklyQuota =
        isObatTerbatas && row.weekly_max_qty_per_account !== null
          ? await computeWeeklyQuotaUsage(pool, {
              userId,
              productId: row.product_id,
              limit: row.weekly_max_qty_per_account,
              now,
              requestedQty: row.quantity,
            })
          : null;

      return {
        itemId: row.item_id,
        productId: row.product_id,
        slug: row.slug,
        name: row.name,
        unitPriceIdr: unitPrice.toString(),
        lineTotalIdr: (unitPrice * BigInt(row.quantity)).toString(),
        quantity: row.quantity,
        availableFefoStock,
        isObatKeras,
        isObatTerbatas,
        isRxLocked: row.is_rx_locked,
        prescriptionId: row.prescription_id,
        bpomNie: row.bpom_nie.trim(),
        classification: { code: row.class_code, label: row.class_label },
        dosageForm: row.dosage_form,
        manufacturerName: row.manufacturer_name,
        earliestLotCode: row.earliest_lot,
        earliestExpiryDate: row.earliest_expiry ? formatDateOnly(row.earliest_expiry) : null,
        stockWarning,
        weeklyQuotaLimit: weeklyQuota?.limit ?? null,
        weeklyQuotaUsed: weeklyQuota?.used ?? null,
        weeklyQuotaRemaining: weeklyQuota?.remaining ?? null,
        weeklyQuotaNextAvailableAt: weeklyQuota?.nextAvailableAt ?? null,
      };
    }),
  );

  const totals = calculateCartTotalsAndCoupon(
    itemsRes.rows.map((row) => ({
      unitPriceIdr: BigInt(row.price_idr),
      quantity: row.quantity,
      isObatKeras: row.class_code === 'OBAT_KERAS',
    })),
    couponInput,
    now,
  );

  return {
    items: serializedItems,
    appliedCoupon: couponInput
      ? {
          code: couponInput.code,
          scope: couponInput.scope,
          discountType: couponInput.discountType,
          discountValue: couponInput.discountValue.toString(),
          maxDiscountIdr: couponInput.maxDiscountIdr !== null ? couponInput.maxDiscountIdr.toString() : null,
          minOtcSpendIdr: couponInput.minOtcSpendIdr.toString(),
          discountAppliedIdr: totals.couponDiscountIdr.toString(),
          valid: totals.couponValid,
        }
      : null,
    couponWarning: couponInput && !totals.couponValid ? totals.couponError : null,
    otcSubtotalIdr: totals.otcSubtotalIdr.toString(),
    rxSubtotalIdr: totals.rxSubtotalIdr.toString(),
    couponDiscountIdr: totals.couponDiscountIdr.toString(),
    grandSubtotalIdr: totals.grandSubtotalIdr.toString(),
    totalQuantity: totals.totalQuantity,
    hasStockWarning,
  };
}

export async function pharmacyOrdersRoutes(app: FastifyInstance) {
  // -------------------------------------------------------------------------
  // 1. Public Pharmacy Catalog (FR-15 / Wave rc1-4)
  // -------------------------------------------------------------------------
  const handlePublicCatalogList = async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = publicPharmacyQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Invalid catalog query parameters',
      });
    }

    const { q, category, inStock, minPriceIdr, maxPriceIdr, sort, page, pageSize } = parsed.data;
    const requestedClasses = parseCsvParam(parsed.data.classification)
      .map((c) => c.toUpperCase())
      .filter((c) => VALID_CLASS_SET.has(c));
    const requestedForms = parseCsvParam(parsed.data.dosageForm).map((f) => f.toLowerCase());

    const todayWib = getWibClock().dateIso;
    const conditions: string[] = [`p.status = 'PUBLISHED'`];
    const values: unknown[] = [todayWib];

    if (q) {
      values.push(`%${q}%`);
      const idx = values.length;
      conditions.push(
        `(p.name ILIKE $${idx} OR p.active_ingredients ILIKE $${idx} OR p.target_symptoms ILIKE $${idx} OR TRIM(p.bpom_nie) ILIKE $${idx} OR m.company_name ILIKE $${idx})`,
      );
    }
    if (category && category.toLowerCase() !== 'all') {
      values.push(category.toLowerCase());
      conditions.push(`LOWER(c.slug) = $${values.length}`);
    }
    if (requestedClasses.length > 0) {
      values.push(requestedClasses);
      conditions.push(`dc.code::text = ANY($${values.length}::text[])`);
    }
    if (requestedForms.length > 0) {
      values.push(requestedForms);
      conditions.push(
        `(LOWER(TRIM(df.bpom_code)) = ANY($${values.length}::text[]) OR LOWER(df.name) = ANY($${values.length}::text[]))`,
      );
    }
    if (minPriceIdr !== undefined) {
      values.push(minPriceIdr.toString());
      conditions.push(`p.price_idr >= $${values.length}::bigint`);
    }
    if (maxPriceIdr !== undefined) {
      values.push(maxPriceIdr.toString());
      conditions.push(`p.price_idr <= $${values.length}::bigint`);
    }
    if (inStock) {
      conditions.push(`COALESCE(fefo.available_stock, 0) > 0`);
    }

    let orderBy = `CASE dc.code WHEN 'OBAT_BEBAS' THEN 0 WHEN 'OBAT_BEBAS_TERBATAS' THEN 1 ELSE 2 END ASC, p.avg_rating DESC, p.name ASC`;
    if (sort === 'price_asc') orderBy = `p.price_idr ASC, p.name ASC`;
    else if (sort === 'price_desc') orderBy = `p.price_idr DESC, p.name ASC`;
    else if (sort === 'top_rated') orderBy = `p.avg_rating DESC, p.review_count DESC, p.name ASC`;

    const fromJoin = `
      FROM products p
      JOIN medicine_categories c ON c.id = p.category_id
      JOIN drug_classifications dc ON dc.id = p.classification_id
      JOIN dosage_forms df ON df.id = p.dosage_form_id
      JOIN manufacturers m ON m.id = p.manufacturer_id
      LEFT JOIN LATERAL (
        SELECT
          SUM(b.quantity - b.reserved_quantity) AS available_stock
        FROM product_batches b
        WHERE b.product_id = p.id
          AND b.expiry_date > $1::date
          AND (b.quantity - b.reserved_quantity) > 0
      ) fefo ON true
      WHERE ${conditions.join(' AND ')}`;

    const countRes = await pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total ${fromJoin}`, values);
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;

    const listValues = [...values, pageSize, offset];
    const [itemsRes, catFacetsRes, classFacetsRes, formFacetsRes, priceBoundsRes] = await Promise.all([
      pool.query<{
        id: string;
        slug: string;
        name: string;
        price_idr: string;
        bpom_nie: string;
        cpob_cert_ref: string;
        image_media_keys: string[];
        avg_rating: string;
        review_count: number;
        category_slug: string;
        category_name: string;
        class_code: DrugClassification;
        class_label: string;
        dosage_form_code: string;
        dosage_form_name: string;
        manufacturer_name: string;
        manufacturer_city: string;
        manufacturer_country: string;
        available_stock: string;
      }>(
        `SELECT
           p.id, p.slug, p.name, p.price_idr::text, p.bpom_nie, p.cpob_cert_ref, p.image_media_keys,
           p.avg_rating::text, p.review_count,
           c.slug AS category_slug, c.name AS category_name,
           dc.code AS class_code, dc.display_name AS class_label,
           df.bpom_code AS dosage_form_code, df.name AS dosage_form_name,
           m.company_name AS manufacturer_name, m.city AS manufacturer_city, m.country AS manufacturer_country,
           COALESCE(fefo.available_stock, 0)::text AS available_stock
         ${fromJoin}
         ORDER BY ${orderBy}
         LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
        listValues,
      ),
      pool.query<{ slug: string; name: string }>(
        `SELECT slug, name FROM medicine_categories WHERE is_active = true ORDER BY name ASC`,
      ),
      pool.query<{ code: DrugClassification; display_name: string }>(
        `SELECT code, display_name FROM drug_classifications ORDER BY CASE code WHEN 'OBAT_BEBAS' THEN 0 WHEN 'OBAT_BEBAS_TERBATAS' THEN 1 ELSE 2 END ASC`,
      ),
      pool.query<{ bpom_code: string; name: string }>(
        `SELECT bpom_code, name FROM dosage_forms WHERE is_active = true ORDER BY name ASC`,
      ),
      pool.query<{ min_idr: string; max_idr: string }>(
        `SELECT COALESCE(MIN(price_idr), 0)::text AS min_idr, COALESCE(MAX(price_idr), 100000)::text AS max_idr
         FROM products WHERE status = 'PUBLISHED'`,
      ),
    ]);

    const boundsRow = priceBoundsRes.rows[0];
    return reply.code(200).send({
      items: itemsRes.rows.map((p) => {
        const stockAvailable = Number(p.available_stock ?? 0) > 0;
        return {
          id: p.id,
          slug: p.slug,
          name: p.name,
          priceIdr: String(p.price_idr),
          bpomNie: p.bpom_nie.trim(),
          bpomVerified: true,
          cpobCertRef: p.cpob_cert_ref,
          imageUrls: toProductImageUrls(p.image_media_keys),
          avgRating: Number(p.avg_rating),
          reviewCount: p.review_count,
          category: { slug: p.category_slug, name: p.category_name },
          classification: { code: p.class_code, label: p.class_label },
          dosageForm: { bpomCode: p.dosage_form_code.trim(), name: p.dosage_form_name },
          manufacturer: {
            companyName: p.manufacturer_name,
            city: p.manufacturer_city,
            country: p.manufacturer_country,
          },
          isObatKeras: p.class_code === 'OBAT_KERAS',
          isObatTerbatas: p.class_code === 'OBAT_BEBAS_TERBATAS',
          stockAvailable,
          inStock: stockAvailable,
        };
      }),
      facets: {
        categories: catFacetsRes.rows,
        classifications: classFacetsRes.rows.map((c) => ({
          code: c.code,
          label: c.display_name,
        })),
        dosageForms: formFacetsRes.rows.map((f) => ({
          bpomCode: f.bpom_code.trim(),
          name: f.name,
        })),
        priceBounds: {
          minIdr: boundsRow?.min_idr ?? '0',
          maxIdr: boundsRow?.max_idr ?? '100000',
        },
      },
      pagination: { page, pageSize, total, totalItems: total, totalPages },
    });
  };

  app.get(
    '/api/public/pharmacy',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handlePublicCatalogList,
  );
  app.get(
    '/api/public/pharmacy/products',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handlePublicCatalogList,
  );

  async function fetchRecommendedDoctorsForProduct(
    productId: string,
    page: number,
    pageSize: number,
    now: Date,
    isAuthenticated: boolean,
  ) {
    const offset = (page - 1) * pageSize;
    const [countRes, docsRes] = await Promise.all([
      pool.query<{ total: string }>(
        `SELECT COUNT(DISTINCT dp.user_id)::text AS total
         FROM product_specialties ps
         JOIN doctor_profiles dp ON dp.specialization_id = ps.specialty_id
         JOIN users u ON u.id = dp.user_id
         WHERE ps.product_id = $1 AND u.status = 'ACTIVE' AND u.role = 'DOCTOR'`,
        [productId],
      ),
      pool.query<{
        id: string;
        full_name: string;
        specialization_id: string;
        specialization_slug: string;
        specialization_name: string;
        general_chat_fee_idr: string;
        obat_keras_chat_fee_idr: string;
        appointment_fee_idr: string;
        availability_status: 'ONLINE' | 'LEMBUR' | 'OFFLINE';
        show_online_indicator: boolean;
        break_blocked: boolean;
        active_chat_count: number;
      }>(
        `SELECT
           u.id, u.full_name,
           dp.specialization_id,
           ds.slug AS specialization_slug, ds.name AS specialization_name,
           dp.general_chat_fee_idr::text, dp.obat_keras_chat_fee_idr::text,
           dp.appointment_fee_idr::text,
           dp.availability_status, dp.show_online_indicator, dp.break_blocked,
           COUNT(cs.id) FILTER (
             WHERE cs.status = ANY($4::chat_status_enum[])
           )::int AS active_chat_count
         FROM product_specialties ps
         JOIN doctor_profiles dp ON dp.specialization_id = ps.specialty_id
         JOIN users u ON u.id = dp.user_id
         JOIN doctor_specializations ds ON ds.id = dp.specialization_id
         LEFT JOIN consultation_sessions cs ON cs.doctor_id = dp.user_id
         WHERE ps.product_id = $1 AND u.status = 'ACTIVE' AND u.role = 'DOCTOR'
         GROUP BY u.id, u.full_name, dp.specialization_id, ds.slug, ds.name,
                  dp.general_chat_fee_idr, dp.obat_keras_chat_fee_idr,
                  dp.appointment_fee_idr,
                  dp.availability_status, dp.show_online_indicator, dp.break_blocked, dp.str_number
         ORDER BY dp.str_number ASC
         LIMIT $2 OFFSET $3`,
        [productId, pageSize, offset, [...ACTIVE_LIVE_CHAT_STATUSES]],
      ),
    ]);

    const discountMaps = await loadDiscountMaps(pool, {
      doctorIds: docsRes.rows.map((d) => d.id),
      specialtyIds: docsRes.rows.map((d) => d.specialization_id),
    });

    const totalItems = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const items = docsRes.rows.map((d) => {
      const activeChatCount = Number(d.active_chat_count ?? 0);
      const avail = computeDoctorAvailability({
        storedStatus: d.availability_status,
        activeChatCount,
        breakBlocked: d.break_blocked,
        now,
      });
      const canRevealOnline = isAuthenticated && Boolean(d.show_online_indicator);
      const { pricing, hasDiscount } = buildDoctorPricing(
        {
          doctorId: d.id,
          specialtyId: d.specialization_id,
          appointmentFeeIdr: d.appointment_fee_idr,
          obatKerasChatFeeIdr: d.obat_keras_chat_fee_idr,
          generalChatFeeIdr: d.general_chat_fee_idr,
        },
        discountMaps,
      );
      return {
        doctorId: d.id,
        fullName: d.full_name,
        specialty: { slug: d.specialization_slug, name: d.specialization_name },
        generalChatFeeIdr: String(d.general_chat_fee_idr),
        obatKerasChatFeeIdr: String(d.obat_keras_chat_fee_idr),
        pricing,
        hasDiscount,
        availabilityStatus: canRevealOnline ? avail.status : null,
        onlineBadgeVisible: canRevealOnline,
        activeChatCount: canRevealOnline ? activeChatCount : null,
        maxActiveChats: MAX_ACTIVE_DOCTOR_CHATS,
      };
    });

    return {
      items,
      pagination: { page, pageSize, total: totalItems, totalItems, totalPages },
    };
  }

  // -------------------------------------------------------------------------
  // 2a. Paginated Recommended Doctors for Specific Product (Wave rc1-4)
  // -------------------------------------------------------------------------
  const handleProductDoctors = async (req: FastifyRequest, reply: FastifyReply) => {
    const params = req.params as { slug?: string };
    const parsedSlug = slugSchema.safeParse(params.slug);
    if (!parsedSlug.success) return sendUniformNotFound(reply);

    const parsedQuery = productDoctorsQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: 'Invalid pagination parameters.',
      });
    }

    const page = parsedQuery.data.page ?? parsedQuery.data.doctorPage ?? 1;
    const pageSize = parsedQuery.data.pageSize ?? parsedQuery.data.doctorPageSize ?? 4;

    const [prodRes, authCtx] = await Promise.all([
      pool.query<{ id: string }>(
        `SELECT id FROM products WHERE slug = $1 AND status = 'PUBLISHED' LIMIT 1`,
        [parsedSlug.data],
      ),
      loadSessionContext(req),
    ]);
    const prod = prodRes.rows[0];
    if (!prod) return sendUniformNotFound(reply);

    const result = await fetchRecommendedDoctorsForProduct(
      prod.id,
      page,
      pageSize,
      new Date(),
      Boolean(authCtx),
    );
    return reply.code(200).send(result);
  };

  app.get(
    '/api/public/pharmacy/:slug/doctors',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handleProductDoctors,
  );
  app.get(
    '/api/public/pharmacy/products/:slug/doctors',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handleProductDoctors,
  );

  // -------------------------------------------------------------------------
  // 2b. Public Pharmacy Product Detail (FR-16, FR-17 / Wave rc1-4)
  // -------------------------------------------------------------------------
  const handlePublicProductDetail = async (req: FastifyRequest, reply: FastifyReply) => {
    const params = req.params as { slug?: string };
    const parsedSlug = slugSchema.safeParse(params.slug);
    if (!parsedSlug.success) {
      return sendUniformNotFound(reply);
    }

    const parsedDocQuery = productDoctorsQuerySchema.safeParse(req.query);
    const doctorPage = parsedDocQuery.success
      ? (parsedDocQuery.data.doctorPage ?? parsedDocQuery.data.page ?? 1)
      : 1;
    const doctorPageSize = parsedDocQuery.success
      ? (parsedDocQuery.data.doctorPageSize ?? parsedDocQuery.data.pageSize ?? 4)
      : 4;

    const now = new Date();
    const todayWib = getWibClock(now).dateIso;

    const prodRes = await pool.query<{
      id: string;
      slug: string;
      name: string;
      price_idr: string;
      category_id: string;
      bpom_nie: string;
      bpom_issue_date: string | Date;
      bpom_valid_until: string | Date;
      cpob_cert_ref: string;
      active_ingredients: string;
      indications: string;
      target_symptoms: string;
      dosage_administration: string;
      contraindications: string;
      side_effects: string;
      storage_conditions: string;
      image_media_keys: string[];
      avg_rating: string;
      review_count: number;
      weekly_max_qty_per_account: number | null;
      category_slug: string;
      category_name: string;
      class_code: DrugClassification;
      class_label: string;
      dosage_form_code: string;
      dosage_form_name: string;
      manufacturer_name: string;
      manufacturer_city: string;
      manufacturer_country: string;
      manufacturer_notes: string | null;
    }>(
      `SELECT
         p.id, p.slug, p.name, p.price_idr::text, p.category_id,
         p.bpom_nie, p.bpom_issue_date, p.bpom_valid_until, p.cpob_cert_ref,
         p.active_ingredients, p.indications, p.target_symptoms,
         p.dosage_administration, p.contraindications, p.side_effects, p.storage_conditions, p.image_media_keys,
         p.avg_rating::text, p.review_count, p.weekly_max_qty_per_account,
         c.slug AS category_slug, c.name AS category_name,
         dc.code AS class_code, dc.display_name AS class_label,
         df.bpom_code AS dosage_form_code, df.name AS dosage_form_name,
         m.company_name AS manufacturer_name, m.city AS manufacturer_city,
         m.country AS manufacturer_country, m.default_cpob_notes AS manufacturer_notes
       FROM products p
       JOIN medicine_categories c ON c.id = p.category_id
       JOIN drug_classifications dc ON dc.id = p.classification_id
       JOIN dosage_forms df ON df.id = p.dosage_form_id
       JOIN manufacturers m ON m.id = p.manufacturer_id
       WHERE p.slug = $1 AND p.status = 'PUBLISHED'
       LIMIT 1`,
      [parsedSlug.data],
    );

    const p = prodRes.rows[0];
    if (!p) {
      return sendUniformNotFound(reply);
    }

    const viewerCtx = await loadSessionContext(req);
    if (viewerCtx) {
      setNoStoreHeaders(reply);
    }
    const [stockRes, earliestBatchRes, reviewsPayload, relatedArticlesRes, doctorsResult] =
      await Promise.all([
        pool.query<{ available: string }>(
          `SELECT COALESCE(SUM(quantity - reserved_quantity), 0)::text AS available
           FROM product_batches
           WHERE product_id = $1 AND expiry_date > $2::date AND (quantity - reserved_quantity) > 0`,
          [p.id, todayWib],
        ),
        pool.query<{
          manufacture_date: string | Date;
          expiry_date: string | Date;
          available_quantity: number;
        }>(
          `SELECT
             manufacture_date, expiry_date,
             (quantity - reserved_quantity)::int AS available_quantity
           FROM product_batches
           WHERE product_id = $1 AND expiry_date > $2::date AND (quantity - reserved_quantity) > 0
           ORDER BY expiry_date ASC, id ASC
           LIMIT 1`,
          [p.id, todayWib],
        ),
        fetchProductReviewsPayload({
          productId: p.id,
          viewerUserId: viewerCtx?.userId ?? null,
          page: 1,
          pageSize: 10,
          sort: 'newest',
        }),
        pool.query<{
          slug: string;
          title: string;
          category: string;
          article_tag: string;
          author_name: string;
          published_at: string | Date | null;
        }>(
          `SELECT
             a.slug, a.title, a.category, adc.article_tag,
             u.full_name AS author_name, a.published_at
           FROM article_drug_categories adc
           JOIN seo_articles a ON a.id = adc.article_id
           JOIN users u ON u.id = a.author_id
           WHERE adc.category_id = $1 AND a.status = 'PUBLISHED'
           ORDER BY
             CASE adc.article_tag
               WHEN 'FACT_CHECK' THEN 0
               WHEN 'DISEASE_TOPIC' THEN 1
               WHEN 'MEDICATION_GUIDE' THEN 2
               ELSE 3
             END ASC,
             a.published_at DESC NULLS LAST,
             a.title ASC
           LIMIT 6`,
          [p.category_id],
        ),
        fetchRecommendedDoctorsForProduct(
          p.id,
          doctorPage,
          doctorPageSize,
          now,
          Boolean(viewerCtx),
        ),
      ]);

    const availableStock = Number(stockRes.rows[0]?.available ?? 0);
    const isObatKeras = p.class_code === 'OBAT_KERAS';
    const isObatTerbatas = p.class_code === 'OBAT_BEBAS_TERBATAS';
    const earliest = earliestBatchRes.rows[0] ?? null;
    const earliestExpiryDate = earliest ? formatDateOnly(earliest.expiry_date) : null;
    const earliestExpiryLabel = formatExpiryMonthYear(earliestExpiryDate);
    const weeklyQuotaLimit = isObatTerbatas ? p.weekly_max_qty_per_account : null;
    const viewerQuota =
      viewerCtx && isObatTerbatas && weeklyQuotaLimit !== null
        ? await computeWeeklyQuotaUsage(pool, {
            userId: viewerCtx.userId,
            productId: p.id,
            limit: weeklyQuotaLimit,
            now,
          })
        : null;

    return reply.code(200).send({
      id: p.id,
      slug: p.slug,
      name: p.name,
      priceIdr: String(p.price_idr),
      category: { slug: p.category_slug, name: p.category_name },
      classification: { code: p.class_code, label: p.class_label },
      dosageForm: { bpomCode: p.dosage_form_code.trim(), name: p.dosage_form_name },
      manufacturer: {
        companyName: p.manufacturer_name,
        city: p.manufacturer_city,
        country: p.manufacturer_country,
        defaultCpobNotes: p.manufacturer_notes ?? '',
      },
      bpomNie: p.bpom_nie.trim(),
      bpomVerified: true,
      bpomIssueDate: formatDateOnly(p.bpom_issue_date),
      bpomValidUntil: formatDateOnly(p.bpom_valid_until),
      cpobCertRef: p.cpob_cert_ref,
      // Customer-facing expiry summary only — internal batch/lot codes stay restricted to ops.*
      earliestExpiryDate,
      earliestExpiryLabel,
      earliestBatch: earliest
        ? {
            manufactureDate: formatDateOnly(earliest.manufacture_date),
            expiryDate: earliestExpiryDate,
            expiryLabel: earliestExpiryLabel,
            availableQuantity: earliest.available_quantity,
          }
        : null,
      activeIngredients: p.active_ingredients,
      indications: p.indications,
      targetSymptoms: p.target_symptoms,
      dosageAdministration: p.dosage_administration,
      contraindications: p.contraindications,
      sideEffects: p.side_effects,
      storageConditions: p.storage_conditions,
      imageUrls: toProductImageUrls(p.image_media_keys),
      avgRating: Number(p.avg_rating),
      reviewCount: p.review_count,
      availableStock,
      inStock: availableStock > 0,
      stockAvailable: availableStock > 0,
      isObatTerbatas,
      isObatKeras,
      weeklyQuotaLimit,
      ...(viewerQuota
        ? {
            weeklyQuotaUsed: viewerQuota.used,
            weeklyQuotaRemaining: viewerQuota.remaining,
            weeklyQuotaNextAvailableAt: viewerQuota.nextAvailableAt,
          }
        : {}),
      recommendedSpecialists: doctorsResult.items,
      recommendedSpecialistsPagination: doctorsResult.pagination,
      relatedArticles: relatedArticlesRes.rows.map((a) => ({
        slug: a.slug,
        title: a.title,
        category: a.category,
        articleTag: a.article_tag,
        authorName: a.author_name,
        publishedAt: a.published_at ? new Date(a.published_at).toISOString() : null,
        publishedAtWib: a.published_at ? getWibClock(new Date(a.published_at)).dateIso : null,
      })),
      reviewSummary: reviewsPayload.summary,
      reviews: reviewsPayload.items,
      reviewsPagination: reviewsPayload.pagination,
    });
  };

  app.get(
    '/api/public/pharmacy/:slug',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handlePublicProductDetail,
  );
  app.get(
    '/api/public/pharmacy/products/:slug',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handlePublicProductDetail,
  );

  // -------------------------------------------------------------------------
  // 2c. Public Product Reviews (summary, satisfaction %, filters, sort)
  // -------------------------------------------------------------------------
  const handlePublicProductReviews = async (req: FastifyRequest, reply: FastifyReply) => {
    const params = req.params as { slug?: string };
    const parsedSlug = slugSchema.safeParse(params.slug);
    if (!parsedSlug.success) {
      return sendUniformNotFound(reply);
    }

    const parsedQuery = publicProductReviewsQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: parsedQuery.error.issues[0]?.message ?? 'Invalid review filter parameters.',
      });
    }

    const prodRes = await pool.query<{ id: string }>(
      `SELECT id FROM products WHERE slug = $1 AND status = 'PUBLISHED' LIMIT 1`,
      [parsedSlug.data],
    );
    const prod = prodRes.rows[0];
    if (!prod) {
      return sendUniformNotFound(reply);
    }

    const viewerCtx = await loadSessionContext(req);
    if (viewerCtx) {
      setNoStoreHeaders(reply);
    }
    const payload = await fetchProductReviewsPayload({
      productId: prod.id,
      viewerUserId: viewerCtx?.userId ?? null,
      stars: parsedQuery.data.stars,
      topic: parsedQuery.data.topic,
      hasMedia: parsedQuery.data.hasMedia,
      sort: parsedQuery.data.sort,
      page: parsedQuery.data.page,
      pageSize: parsedQuery.data.pageSize,
    });
    return reply.code(200).send(payload);
  };

  app.get(
    '/api/public/pharmacy/:slug/reviews',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handlePublicProductReviews,
  );
  app.get(
    '/api/public/pharmacy/products/:slug/reviews',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    handlePublicProductReviews,
  );

  // -------------------------------------------------------------------------
  // 2d. Authenticated Review Helpful Thumb-Up Toggle (atomic FOR UPDATE)
  // -------------------------------------------------------------------------
  app.post(
    '/api/pharmacy/reviews/:reviewId/helpful',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { reviewId?: string };
      const parsedId = uuidSchema.safeParse(params.reviewId);
      if (!parsedId.success) {
        return sendUniformNotFound(reply);
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const revRes = await client.query<{ id: string; user_id: string }>(
          `SELECT id, user_id FROM product_reviews WHERE id = $1 FOR UPDATE`,
          [parsedId.data],
        );
        const review = revRes.rows[0];
        if (!review) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }
        if (review.user_id === ctx.userId) {
          await client.query('ROLLBACK');
          return reply.code(403).send({
            error: 'FORBIDDEN',
            message: 'You cannot vote your own review as helpful.',
          });
        }

        const deleted = await client.query<{ review_id: string }>(
          `DELETE FROM review_helpful_votes WHERE review_id = $1 AND user_id = $2 RETURNING review_id`,
          [review.id, ctx.userId],
        );

        let viewerHasVotedHelpful = false;
        if (deleted.rows.length === 0) {
          await client.query(
            `INSERT INTO review_helpful_votes (review_id, user_id) VALUES ($1, $2) ON CONFLICT (review_id, user_id) DO NOTHING`,
            [review.id, ctx.userId],
          );
          viewerHasVotedHelpful = true;
        }

        const countRes = await client.query<{ helpful_count: number }>(
          `UPDATE product_reviews
           SET helpful_count = (SELECT COUNT(*)::int FROM review_helpful_votes WHERE review_id = $1)
           WHERE id = $1
           RETURNING helpful_count`,
          [review.id],
        );

        await client.query('COMMIT');
        return reply.code(200).send({
          reviewId: review.id,
          helpfulCount: Number(countRes.rows[0]?.helpful_count ?? 0),
          viewerHasVotedHelpful,
        });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // -------------------------------------------------------------------------
  // 3. Wishlist CRUD (FR-18, Auth required)
  // -------------------------------------------------------------------------
  app.get('/api/account/wishlist', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;

    const todayWib = getWibClock().dateIso;
    const res = await pool.query<{
      product_id: string;
      slug: string;
      name: string;
      price_idr: string;
      bpom_nie: string;
      image_media_keys: string[];
      class_code: DrugClassification;
      class_label: string;
      dosage_form: string;
      manufacturer_name: string;
      available_stock: string;
      earliest_lot: string | null;
      earliest_expiry: string | Date | null;
      created_at: string | Date;
    }>(
      `SELECT
         w.product_id,
         p.slug,
         p.name,
         p.price_idr::text,
         p.bpom_nie,
         p.image_media_keys,
         dc.code AS class_code,
         dc.display_name AS class_label,
         df.name AS dosage_form,
         m.company_name AS manufacturer_name,
         COALESCE(fefo.available_stock, 0)::text AS available_stock,
         fefo.earliest_lot,
         fefo.earliest_expiry,
         w.created_at
       FROM wishlists w
       JOIN products p ON p.id = w.product_id
       JOIN drug_classifications dc ON dc.id = p.classification_id
       JOIN dosage_forms df ON df.id = p.dosage_form_id
       JOIN manufacturers m ON m.id = p.manufacturer_id
       LEFT JOIN LATERAL (
         SELECT
           SUM(b.quantity - b.reserved_quantity) AS available_stock,
           (ARRAY_AGG(b.batch_lot_code ORDER BY b.expiry_date ASC, b.id ASC))[1] AS earliest_lot,
           MIN(b.expiry_date) AS earliest_expiry
         FROM product_batches b
         WHERE b.product_id = p.id
           AND b.expiry_date > $2::date
           AND (b.quantity - b.reserved_quantity) > 0
       ) fefo ON true
       WHERE w.user_id = $1 AND p.status = 'PUBLISHED'
       ORDER BY w.created_at DESC, w.product_id DESC`,
      [ctx.userId, todayWib],
    );

    return reply.code(200).send({
      items: res.rows.map((r) => {
        const availableStock = Number(r.available_stock ?? 0);
        const isObatKeras = r.class_code === 'OBAT_KERAS';
        return {
          productId: r.product_id,
          slug: r.slug,
          name: r.name,
          priceIdr: String(r.price_idr),
          bpomNie: r.bpom_nie.trim(),
          imageUrls: toProductImageUrls(r.image_media_keys),
          classification: { code: r.class_code, label: r.class_label },
          dosageForm: r.dosage_form,
          manufacturerName: r.manufacturer_name,
          isObatKeras,
          availableStock,
          inStock: availableStock > 0,
          canMoveToCart: !isObatKeras && availableStock > 0,
          earliestLotCode: r.earliest_lot,
          earliestExpiryDate: r.earliest_expiry ? formatDateOnly(r.earliest_expiry) : null,
          savedAt: new Date(r.created_at).toISOString(),
        };
      }),
    });
  });

  app.post(
    '/api/account/wishlist',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsed = wishlistAddBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({ error: 'VALIDATION_ERROR', message: 'Invalid product ID.' });
      }

      const prodRes = await pool.query<{ id: string }>(
        `SELECT id FROM products WHERE id = $1 AND status = 'PUBLISHED' LIMIT 1`,
        [parsed.data.productId],
      );
      if (!prodRes.rows[0]) {
        return sendUniformNotFound(reply);
      }

      await pool.query(
        `INSERT INTO wishlists (user_id, product_id) VALUES ($1, $2) ON CONFLICT (user_id, product_id) DO NOTHING`,
        [ctx.userId, parsed.data.productId],
      );

      return reply.code(201).send({ saved: true, productId: parsed.data.productId });
    },
  );

  app.delete(
    '/api/account/wishlist/:productId',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { productId?: string };
      const parsedId = uuidSchema.safeParse(params.productId);
      if (!parsedId.success) {
        return sendUniformNotFound(reply);
      }

      const deleted = await pool.query<{ product_id: string }>(
        `DELETE FROM wishlists WHERE user_id = $1 AND product_id = $2 RETURNING product_id`,
        [ctx.userId, parsedId.data],
      );
      if (!deleted.rows[0]) {
        return sendUniformNotFound(reply);
      }

      return reply.code(200).send({ removed: true, productId: parsedId.data });
    },
  );

  // -------------------------------------------------------------------------
  // 4. Server-Validated Cart CRUD & Obat Keras Guard (FR-19)
  // -------------------------------------------------------------------------
  app.get('/api/cart', async (req, reply) => {
    setNoStoreHeaders(reply);
    const ctx = await requireAuth(req, reply);
    if (!ctx) return;
    const payload = await buildCartPayload(ctx.userId);
    return reply.code(200).send(payload);
  });

  app.post(
    '/api/cart/items',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const attemptsRx = bodyAttemptsPrescriptionAttachment(req.body);
      const parsed = cartAddBodySchema.safeParse(req.body);
      if (!parsed.success && !attemptsRx) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Invalid cart item payload.',
        });
      }

      const rawBody = (req.body ?? {}) as Record<string, unknown>;
      const productIdCandidate = parsed.success ? parsed.data.productId : String(rawBody.productId ?? '');
      const quantity = parsed.success ? parsed.data.quantity : Number(rawBody.quantity ?? 1);
      if (!uuidSchema.safeParse(productIdCandidate).success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Invalid cart item payload.',
        });
      }
      const productId = productIdCandidate;

      const prodRes = await pool.query<{
        id: string;
        name: string;
        class_code: DrugClassification;
        weekly_max_qty_per_account: number | null;
      }>(
        `SELECT p.id, p.name, dc.code AS class_code, p.weekly_max_qty_per_account
         FROM products p
         JOIN drug_classifications dc ON dc.id = p.classification_id
         WHERE p.id = $1 AND p.status = 'PUBLISHED'
         LIMIT 1`,
        [productId],
      );
      const product = prodRes.rows[0];
      if (!product) {
        return sendUniformNotFound(reply);
      }

      if (product.class_code === 'OBAT_BEBAS_TERBATAS' && attemptsRx) {
        return reply.code(422).send(buildObatTerbatasERxBlockedPayload());
      }
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Invalid cart item payload.',
        });
      }

      if (product.class_code === 'OBAT_KERAS') {
        return reply.code(403).send({
          error: 'OBAT_KERAS_REQUIRES_RX',
          message:
            'Obat Keras requires a valid doctor-signed E-Prescription before adding to cart.',
        });
      }

      const now = new Date();
      const todayWib = getWibClock(now).dateIso;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        if (product.class_code === 'OBAT_BEBAS_TERBATAS' && product.weekly_max_qty_per_account !== null) {
          await lockUserForQuota(client, ctx.userId, productId);
        }

        const stockRes = await client.query<{ available: string }>(
          `SELECT COALESCE(SUM(quantity - reserved_quantity), 0)::text AS available
           FROM product_batches
           WHERE product_id = $1
             AND expiry_date > $2::date
             AND (quantity - reserved_quantity) > 0`,
          [productId, todayWib],
        );
        const available = Number(stockRes.rows[0]?.available ?? 0);
        if (available <= 0) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'This medicine is currently out of unexpired stock.',
          });
        }

        const cartInsertRes = await client.query<{ id: string }>(
          `INSERT INTO carts (user_id) VALUES ($1)
           ON CONFLICT (user_id) DO UPDATE SET updated_at = carts.updated_at
           RETURNING id`,
          [ctx.userId],
        );
        const cartId = cartInsertRes.rows[0]!.id;

        const existingRes = await client.query<{ id: string; quantity: number }>(
          `SELECT id, quantity FROM cart_items
           WHERE cart_id = $1 AND product_id = $2 AND is_rx_locked = false
           LIMIT 1`,
          [cartId, productId],
        );
        const existing = existingRes.rows[0];
        const nextQty = (existing?.quantity ?? 0) + quantity;

        if (nextQty > available) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: `Only ${available} unit(s) currently available in unexpired stock.`,
          });
        }

        if (product.class_code === 'OBAT_BEBAS_TERBATAS' && product.weekly_max_qty_per_account !== null) {
          const quota = await computeWeeklyQuotaUsage(client, {
            userId: ctx.userId,
            productId,
            limit: product.weekly_max_qty_per_account,
            now,
            requestedQty: nextQty,
          });
          if (quota.used + nextQty > quota.limit) {
            await client.query('ROLLBACK');
            return reply.code(409).send(buildQuotaExceededPayload(product.name, quota));
          }
        }

        if (existing) {
          await client.query(`UPDATE cart_items SET quantity = $2 WHERE id = $1`, [existing.id, nextQty]);
        } else {
          await client.query(
            `INSERT INTO cart_items (cart_id, product_id, quantity, is_rx_locked) VALUES ($1, $2, $3, false)`,
            [cartId, productId, nextQty],
          );
        }
        await client.query(`UPDATE carts SET updated_at = now() WHERE id = $1`, [cartId]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      const payload = await buildCartPayload(ctx.userId);
      return reply.code(200).send(payload);
    },
  );

  app.patch(
    '/api/cart/items/:itemId',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { itemId?: string };
      const parsedId = uuidSchema.safeParse(params.itemId);
      if (!parsedId.success) {
        return sendUniformNotFound(reply);
      }

      const attemptsRx = bodyAttemptsPrescriptionAttachment(req.body);
      const parsed = cartPatchBodySchema.safeParse(req.body);
      if (!parsed.success && !attemptsRx) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Quantity must be a whole number between 1 and 99.',
        });
      }

      const now = new Date();
      const todayWib = getWibClock(now).dateIso;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const itemRes = await client.query<{
          id: string;
          cart_id: string;
          product_id: string;
          product_name: string;
          quantity: number;
          is_rx_locked: boolean;
          prescription_id: string | null;
          class_code: DrugClassification;
          weekly_max_qty_per_account: number | null;
        }>(
          `SELECT ci.id, ci.cart_id, ci.product_id, p.name AS product_name,
                  ci.quantity, ci.is_rx_locked, ci.prescription_id,
                  dc.code AS class_code, p.weekly_max_qty_per_account
           FROM cart_items ci
           JOIN carts c ON c.id = ci.cart_id
           JOIN products p ON p.id = ci.product_id
           JOIN drug_classifications dc ON dc.id = p.classification_id
           WHERE ci.id = $1 AND c.user_id = $2
           FOR UPDATE OF ci`,
          [parsedId.data, ctx.userId],
        );
        const item = itemRes.rows[0];
        if (!item) {
          await client.query('ROLLBACK');
          return sendUniformNotFound(reply);
        }

        if (item.class_code === 'OBAT_BEBAS_TERBATAS' && (attemptsRx || item.prescription_id)) {
          await client.query('ROLLBACK');
          return reply.code(422).send(buildObatTerbatasERxBlockedPayload());
        }
        if (!parsed.success) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Quantity must be a whole number between 1 and 99.',
          });
        }

        if (item.is_rx_locked && parsed.data.quantity > item.quantity) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: 'Prescribed Obat Keras quantities cannot be increased beyond the signed E-Prescription.',
          });
        }

        if (item.class_code === 'OBAT_BEBAS_TERBATAS' && item.weekly_max_qty_per_account !== null) {
          await lockUserForQuota(client, ctx.userId, item.product_id);
        }

        const stockRes = await client.query<{ available: string }>(
          `SELECT COALESCE(SUM(quantity - reserved_quantity), 0)::text AS available
           FROM product_batches
           WHERE product_id = $1
             AND expiry_date > $2::date
             AND (quantity - reserved_quantity) > 0`,
          [item.product_id, todayWib],
        );
        const available = Number(stockRes.rows[0]?.available ?? 0);
        if (parsed.data.quantity > available) {
          await client.query('ROLLBACK');
          return reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: `Only ${available} unit(s) currently available in unexpired stock.`,
          });
        }

        if (item.class_code === 'OBAT_BEBAS_TERBATAS' && item.weekly_max_qty_per_account !== null) {
          const quota = await computeWeeklyQuotaUsage(client, {
            userId: ctx.userId,
            productId: item.product_id,
            limit: item.weekly_max_qty_per_account,
            now,
            requestedQty: parsed.data.quantity,
          });
          if (quota.used + parsed.data.quantity > quota.limit) {
            await client.query('ROLLBACK');
            return reply.code(409).send(buildQuotaExceededPayload(item.product_name, quota));
          }
        }

        await client.query(`UPDATE cart_items SET quantity = $2 WHERE id = $1`, [item.id, parsed.data.quantity]);
        await client.query(`UPDATE carts SET updated_at = now() WHERE id = $1`, [item.cart_id]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      const payload = await buildCartPayload(ctx.userId);
      return reply.code(200).send(payload);
    },
  );

  app.delete(
    '/api/cart/items/:itemId',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { itemId?: string };
      const parsedId = uuidSchema.safeParse(params.itemId);
      if (!parsedId.success) {
        return sendUniformNotFound(reply);
      }

      const deleted = await pool.query<{ cart_id: string }>(
        `DELETE FROM cart_items ci
         USING carts c
         WHERE ci.id = $1 AND ci.cart_id = c.id AND c.user_id = $2
         RETURNING ci.cart_id`,
        [parsedId.data, ctx.userId],
      );
      if (!deleted.rows[0]) {
        return sendUniformNotFound(reply);
      }
      await pool.query(`UPDATE carts SET updated_at = now() WHERE id = $1`, [deleted.rows[0].cart_id]);

      const payload = await buildCartPayload(ctx.userId);
      return reply.code(200).send(payload);
    },
  );

  app.delete(
    '/api/cart',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const cartRes = await pool.query<{ id: string }>(
        `SELECT id FROM carts WHERE user_id = $1 LIMIT 1`,
        [ctx.userId],
      );
      if (cartRes.rows[0]) {
        await pool.query(`DELETE FROM cart_items WHERE cart_id = $1`, [cartRes.rows[0].id]);
        await pool.query(`UPDATE carts SET coupon_id = NULL, updated_at = now() WHERE id = $1`, [
          cartRes.rows[0].id,
        ]);
      }

      const payload = await buildCartPayload(ctx.userId);
      return reply.code(200).send(payload);
    },
  );

  // -------------------------------------------------------------------------
  // 5a. Active Public OTC Coupons & Terms (Item #37, shop.* host-gated)
  // -------------------------------------------------------------------------
  app.get(
    '/api/public/coupons',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (resolveRequestHostKind(req) !== 'shop') {
        return sendUniformNotFound(reply);
      }

      const now = new Date();
      const fmtWib = (value: string | Date | null): string | null => {
        if (!value) return null;
        const d = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(d.getTime())) return null;
        return `${new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Jakarta',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(d)} WIB`;
      };

      const rows = await pool.query<{
        code: string;
        scope: string;
        discount_type: 'PERCENTAGE' | 'FIXED_IDR';
        discount_value: string;
        max_discount_idr: string | null;
        min_otc_spend_idr: string;
        max_uses: number;
        used_count: number;
        per_user_limit: number;
        starts_at: string | Date | null;
        ends_at: string | Date | null;
      }>(
        `SELECT
           code, scope, discount_type, discount_value::text,
           max_discount_idr::text, min_otc_spend_idr::text,
           max_uses, used_count, per_user_limit, starts_at, ends_at
         FROM coupons
         WHERE is_active = true
           AND scope = 'OTC_ONLY'
           AND (starts_at IS NULL OR starts_at <= $1::timestamptz)
           AND (ends_at IS NULL OR ends_at >= $1::timestamptz)
           AND used_count < max_uses
         ORDER BY
           CASE WHEN ends_at IS NULL THEN 1 ELSE 0 END ASC,
           ends_at ASC,
           code ASC`,
        [now.toISOString()],
      );

      reply.header('Cache-Control', 'no-store');
      return reply.code(200).send({
        items: rows.rows.map((row) => {
          const startsAtWib = fmtWib(row.starts_at);
          const endsAtWib = fmtWib(row.ends_at);
          const remainingCount = Math.max(0, row.max_uses - row.used_count);
          return {
            code: row.code,
            scope: 'OTC_ONLY' as const,
            discountType: row.discount_type,
            discountValue: row.discount_value,
            minOtcSpendIdr: row.min_otc_spend_idr,
            maxDiscountIdr: row.max_discount_idr,
            startsAt: row.starts_at ? new Date(row.starts_at).toISOString() : null,
            endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : null,
            startsAtWib,
            endsAtWib,
            perUserLimit: row.per_user_limit,
            usageLimit: row.max_uses,
            remainingCount,
            isAvailable: remainingCount > 0,
            terms: buildCouponTermsList({
              code: row.code,
              discountType: row.discount_type,
              discountValue: BigInt(row.discount_value),
              minOtcSpendIdr: BigInt(row.min_otc_spend_idr),
              maxDiscountIdr: row.max_discount_idr !== null ? BigInt(row.max_discount_idr) : null,
              perUserLimit: row.per_user_limit,
              startsAtWib,
              endsAtWib,
            }),
          };
        }),
      });
    },
  );

  // -------------------------------------------------------------------------
  // 5. OTC-Only Single-Coupon Engine (FR-21, Auth required)
  // -------------------------------------------------------------------------
  app.post(
    '/api/cart/coupon',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsed = couponApplyBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid coupon code format.',
        });
      }

      const cartId = await getOrCreateCartId(ctx.userId);
      const cartStateRes = await pool.query<{ coupon_id: string | null }>(
        `SELECT coupon_id FROM carts WHERE id = $1 LIMIT 1`,
        [cartId],
      );
      const currentCouponId = cartStateRes.rows[0]?.coupon_id ?? null;

      const couponRes = await pool.query<CouponDbRow>(
        `SELECT
           c.id, c.code, c.scope, c.discount_type, c.discount_value::text,
           c.max_discount_idr::text, c.min_otc_spend_idr::text,
           c.max_uses, c.used_count, c.per_user_limit, c.starts_at, c.ends_at, c.is_active,
           (SELECT COUNT(*)::int FROM coupon_redemptions cr WHERE cr.coupon_id = c.id AND cr.user_id = $2) AS user_redemptions
         FROM coupons c
         WHERE UPPER(c.code) = $1
         LIMIT 1`,
        [parsed.data.code, ctx.userId],
      );
      const couponRow = couponRes.rows[0];
      if (!couponRow) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Coupon code was not found.',
        });
      }

      if (currentCouponId && currentCouponId !== couponRow.id) {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'Only 1 coupon may be applied per cart. Remove the current coupon first.',
        });
      }

      const itemsRes = await pool.query<{ price_idr: string; quantity: number; class_code: DrugClassification }>(
        `SELECT p.price_idr::text, ci.quantity, dc.code AS class_code
         FROM cart_items ci
         JOIN products p ON p.id = ci.product_id
         JOIN drug_classifications dc ON dc.id = p.classification_id
         WHERE ci.cart_id = $1`,
        [cartId],
      );

      if (itemsRes.rows.length === 0) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: 'Add an OTC medicine to your cart before applying a coupon.',
        });
      }

      const evalResult = calculateCartTotalsAndCoupon(
        itemsRes.rows.map((r) => ({
          unitPriceIdr: BigInt(r.price_idr),
          quantity: r.quantity,
          isObatKeras: r.class_code === 'OBAT_KERAS',
        })),
        toCouponInput(couponRow),
      );

      if (!evalResult.couponValid) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: evalResult.couponError ?? 'Coupon cannot be applied to this cart.',
        });
      }

      await pool.query(`UPDATE carts SET coupon_id = $2, updated_at = now() WHERE id = $1`, [
        cartId,
        couponRow.id,
      ]);

      const payload = await buildCartPayload(ctx.userId);
      return reply.code(200).send(payload);
    },
  );

  app.delete(
    '/api/cart/coupon',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      await pool.query(`UPDATE carts SET coupon_id = NULL, updated_at = now() WHERE user_id = $1`, [
        ctx.userId,
      ]);

      const payload = await buildCartPayload(ctx.userId);
      return reply.code(200).send(payload);
    },
  );

  // Public product image streaming (path-traversal guarded .webp inside MEDIA_LOCAL_DIR)
  const productStorage = createMediaStorageAdapter();
  app.get('/api/public/media/products/:key', async (req, reply) => {
    const rawKey = (req.params as { key?: string }).key ?? '';
    if (!PUBLIC_PRODUCT_MEDIA_RE.test(rawKey)) {
      return sendUniformNotFound(reply);
    }
    const storageKey = `products/${rawKey}`;
    const res = await pool.query<{ status: string }>(
      `SELECT status FROM products WHERE image_media_keys ? $1 LIMIT 1`,
      [storageKey],
    );
    const product = res.rows[0];
    if (!product) {
      return sendUniformNotFound(reply);
    }
    const isPublished = product.status === 'PUBLISHED';
    if (!isPublished) {
      const ctx = await loadSessionContext(req);
      if (!ctx || !isStaffRole(ctx.role)) {
        return sendUniformNotFound(reply);
      }
    }
    const bytes = await productStorage.getObject(storageKey);
    if (!bytes) {
      return sendUniformNotFound(reply);
    }
    reply.header('Content-Type', 'image/webp');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', isPublished ? 'public, max-age=86400' : 'no-store, private');
    return reply.code(200).send(bytes);
  });
}
