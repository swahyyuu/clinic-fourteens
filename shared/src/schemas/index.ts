import { z } from 'zod';
import {
  APPOINTMENT_STATUSES,
  ARTICLE_DRUG_TAGS,
  AUDIT_STATUSES,
  CONSULTATION_DISCOUNT_TYPES,
  DRUG_CLASSIFICATIONS,
  INDONESIA_BOUNDS,
  ORDER_STATUSES,
  REVIEW_MEDIA_STATUSES,
  REVIEW_SORTS,
  REVIEW_TOPICS,
  RX_FULFILLMENT_PATHS,
  RX_STATUSES,
  TICKET_CATEGORIES,
  TICKET_STATUSES,
  USER_ROLES,
  type ConsultationDiscountSource,
} from '../constants/enums.js';

// BPOM NIE 15-character registration code: e.g., DBL2514000110A1
export const BPOM_NIE_REGEX = /^[DG][BTK][LI][0-9]{2}[0-9]{3}[0-9]{3}[0-9]{2}[A-Z][1-9]$/;
export const bpomNieSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(BPOM_NIE_REGEX, 'Invalid 15-character BPOM NIE format');

// Pharmacy batch lot code: LOT-YYYYMM-XXXX
export const BATCH_LOT_REGEX = /^LOT-[0-9]{6}-[0-9]{4}$/;
export const batchLotSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(BATCH_LOT_REGEX, 'Invalid batch lot format (expected LOT-YYYYMM-XXXX)');

// 16-digit Indonesian KTP NIK
export const NIK_REGEX = /^[0-9]{16}$/;
export const nikSchema = z.string().trim().regex(NIK_REGEX, 'Indonesian KTP NIK must be exactly 16 digits');

// Doctor STR (16 digits, lifetime) & SIP (Clinic Fourteens formatted reference)
export const STR_REGEX = /^[0-9]{16}$/;
export const strNumberSchema = z.string().trim().regex(STR_REGEX, 'STR number must be exactly 16 digits');

export const SIP_REGEX = /^[A-Z0-9./-]{8,40}$/;
export const sipNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(SIP_REGEX, 'Invalid SIP number format');

// Exact IDR bigint helpers (never floating point)
export const idrBigIntSchema = z.union([
  z.bigint().nonnegative(),
  z
    .string()
    .regex(/^[0-9]+$/, 'IDR amount must be a non-negative integer string')
    .transform((v) => BigInt(v)),
  z
    .number()
    .int()
    .safe()
    .nonnegative()
    .transform((v) => BigInt(v)),
]);

export function formatIdr(amount: bigint | number | string): string {
  const value = typeof amount === 'bigint' ? amount : BigInt(amount);
  const abs = value < 0n ? -value : value;
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return value < 0n ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

export function parseIdrToBigInt(raw: string): bigint {
  const cleaned = raw.replace(/[^0-9-]/g, '');
  if (!/^-?[0-9]+$/.test(cleaned)) {
    throw new Error(`Invalid IDR integer string: ${raw}`);
  }
  return BigInt(cleaned);
}

// Indonesia geographic coordinate bounds
export const indonesiaCoordsSchema = z.object({
  latitude: z.number().min(INDONESIA_BOUNDS.LAT_MIN).max(INDONESIA_BOUNDS.LAT_MAX),
  longitude: z.number().min(INDONESIA_BOUNDS.LNG_MIN).max(INDONESIA_BOUNDS.LNG_MAX),
});

export const uuidV4OrV7Schema = z.string().uuid();

export const userRoleSchema = z.enum(USER_ROLES);
export const drugClassificationSchema = z.enum(DRUG_CLASSIFICATIONS);
export const orderStatusSchema = z.enum(ORDER_STATUSES);
export const auditStatusSchema = z.enum(AUDIT_STATUSES);
export const couponScopeSchema = z.literal('OTC_ONLY');
export const idempotencyKeySchema = z.string().uuid('Idempotency-Key must be a valid UUID');

export const wibDateOnlySchema = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);

// Indonesian phone number (+62 or 08, 10-15 digits after normalization)
export function normalizeIndonesianPhone(raw: string): string {
  const compact = raw.replace(/[\s\-()]/g, '');
  if (compact.startsWith('+62')) return `0${compact.slice(3)}`;
  if (compact.startsWith('62')) return `0${compact.slice(2)}`;
  return compact;
}

export const indonesianPhoneSchema = z
  .string()
  .trim()
  .transform(normalizeIndonesianPhone)
  .refine(
    (val) => /^08[0-9]{8,13}$/.test(val),
    'Enter a valid Indonesian phone number (+62 or 08, 10-15 digits)',
  );

export function maskIndonesianPhone(raw: string): string {
  const normalized = normalizeIndonesianPhone(raw);
  if (normalized.length <= 7) return `${normalized.slice(0, 2)}****`;
  return `${normalized.slice(0, 4)}****${normalized.slice(-3)}`;
}

// Strong password (>= 10 chars, uppercase, lowercase, number, symbol; never trimmed or mutated)
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export const PASSWORD_RULE_SPECS = [
  { id: 'length', label: 'At least 10 characters', test: (v: string) => v.length >= PASSWORD_MIN_LENGTH && v.length <= PASSWORD_MAX_LENGTH },
  { id: 'upper', label: 'Uppercase letter (A-Z)', test: (v: string) => /[A-Z]/.test(v) },
  { id: 'lower', label: 'Lowercase letter (a-z)', test: (v: string) => /[a-z]/.test(v) },
  { id: 'number', label: 'Number (0-9)', test: (v: string) => /[0-9]/.test(v) },
  { id: 'symbol', label: 'Symbol (!@#$...)', test: (v: string) => /[^A-Za-z0-9]/.test(v) },
] as const;

export function evaluatePasswordRules(password: string) {
  const rules = PASSWORD_RULE_SPECS.map((spec) => ({
    id: spec.id,
    label: spec.label,
    passed: spec.test(password),
  }));
  const score = rules.filter((r) => r.passed).length;
  const label = score <= 2 ? 'Weak' : score <= 4 ? 'Fair' : 'Strong';
  return { rules, score, maxScore: rules.length, label, allPassed: score === rules.length };
}

export const strongPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, 'Password must be at least 10 characters')
  .max(PASSWORD_MAX_LENGTH, 'Password must be at most 128 characters')
  .regex(/[a-z]/, 'Password must include a lowercase letter')
  .regex(/[A-Z]/, 'Password must include an uppercase letter')
  .regex(/[0-9]/, 'Password must include a number')
  .regex(/[^A-Za-z0-9]/, 'Password must include a symbol');

// 6-digit numeric PIN & OTP code
export const pinSchema = z.string().trim().regex(/^[0-9]{6}$/, 'PIN must be exactly 6 numeric digits');
export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{6}$/, 'Verification code must be exactly 6 digits');

// Reject external, protocol-relative, backslash, or non-path redirects
export function isSafeRelativeRedirect(raw: string | null | undefined): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return false;
  if (/[\r\n\0]/.test(raw)) return false;
  return true;
}

export const POLICY_VERSION_UUPDP = '2026-01-v1';
export const WALLET_PROVIDERS = ['OVO', 'GOPAY', 'DANA'] as const;
export type WalletProvider = (typeof WALLET_PROVIDERS)[number];

const slugSegmentSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid category slug format');

function normalizeMultiParam(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  const list = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') return [String(item)];
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out.length > 0 ? Array.from(new Set(out)) : undefined;
}

export const articleDrugTagSchema = z.enum(ARTICLE_DRUG_TAGS);

export const publicArticlesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(24).default(12),
  category: z.string().trim().max(80).optional(),
  q: z.string().trim().max(100).optional(),
  writerQ: z.string().trim().max(80).optional(),
  drugCategory: z
    .unknown()
    .transform(normalizeMultiParam)
    .pipe(z.array(slugSegmentSchema).max(20).optional()),
  tag: z
    .unknown()
    .transform((raw) => normalizeMultiParam(raw)?.map((v) => v.toUpperCase()))
    .pipe(z.array(articleDrugTagSchema).max(10).optional()),
  writer: z
    .unknown()
    .transform(normalizeMultiParam)
    .pipe(z.array(z.string().uuid()).max(20).optional()),
});

export const publicArticleWritersQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
});

// ---------------------------------------------------------------------------
// Iteration 2 (Wave rc1-4) — Public Pharmacy Catalog & Drug Detail Queries
// ---------------------------------------------------------------------------
export const pharmacyPriceStringSchema = z
  .string()
  .trim()
  .refine((val) => val === '' || /^[0-9]+$/.test(val), 'Price must be a non-negative whole number');

const nonNegBigIntParamSchema = z
  .union([z.string(), z.number()])
  .transform((val) => String(val).trim())
  .refine((val) => /^[0-9]+$/.test(val), 'Price filter must be a non-negative integer')
  .transform((val) => BigInt(val));

export const publicPharmacyQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: z.string().trim().max(80).optional(),
    classification: z.union([z.string(), z.array(z.string())]).optional(),
    dosageForm: z.union([z.string(), z.array(z.string())]).optional(),
    inStock: z
      .enum(['true', 'false', '1', '0'])
      .optional()
      .transform((v) => v === 'true' || v === '1'),
    minPriceIdr: nonNegBigIntParamSchema.optional(),
    maxPriceIdr: nonNegBigIntParamSchema.optional(),
    sort: z.enum(['relevance', 'price_asc', 'price_desc', 'top_rated']).default('relevance'),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(24).default(12),
  })
  .superRefine((data, ctx) => {
    if (
      data.minPriceIdr !== undefined &&
      data.maxPriceIdr !== undefined &&
      data.minPriceIdr > data.maxPriceIdr
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['minPriceIdr'],
        message: 'Minimum price cannot exceed maximum price.',
      });
    }
  });

export const productDoctorsQuerySchema = z.object({
  doctorPage: z.coerce.number().int().min(1).max(1000).optional(),
  doctorPageSize: z.coerce.number().int().min(1).max(24).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(24).optional(),
});

// ---------------------------------------------------------------------------
// Iteration 2 (Wave rc1-5) — Product Reviews, Media Moderation & Helpful Votes
// ---------------------------------------------------------------------------
export const reviewTopicSchema = z.enum(REVIEW_TOPICS);
export const reviewMediaStatusSchema = z.enum(REVIEW_MEDIA_STATUSES);
export const reviewSortSchema = z.enum(REVIEW_SORTS);

export interface StarDistribution {
  1: number;
  2: number;
  3: number;
  4: number;
  5: number;
}

export function calculateSatisfactionPercent(dist: StarDistribution): number | null {
  const total = dist[1] + dist[2] + dist[3] + dist[4] + dist[5];
  if (total <= 0) return null;
  return Math.round(((dist[4] + dist[5]) / total) * 100);
}

const optionalBoolQuerySchema = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true' || v === '1'));

export const publicProductReviewsQuerySchema = z.object({
  stars: z
    .unknown()
    .transform((raw) => {
      const tokens = normalizeMultiParam(raw);
      if (!tokens) return undefined;
      return tokens.map((t) => Number(t));
    })
    .pipe(z.array(z.number().int().min(1).max(5)).max(5).optional()),
  topic: z
    .unknown()
    .transform((raw) => normalizeMultiParam(raw)?.map((v) => v.toUpperCase()))
    .pipe(z.array(reviewTopicSchema).max(5).optional()),
  hasMedia: optionalBoolQuerySchema,
  sort: reviewSortSchema.default('newest'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(24).default(10),
});

export const adminReviewsQuerySchema = z.object({
  status: z
    .unknown()
    .transform((raw) => normalizeMultiParam(raw)?.map((v) => v.toUpperCase()))
    .pipe(z.array(reviewMediaStatusSchema).max(4).optional()),
  topic: z
    .unknown()
    .transform((raw) => normalizeMultiParam(raw)?.map((v) => v.toUpperCase()))
    .pipe(z.array(reviewTopicSchema).max(5).optional()),
  hasMedia: optionalBoolQuerySchema,
  from: wibDateOnlySchema.optional(),
  to: wibDateOnlySchema.optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const adminReviewModerationSchema = z
  .object({
    status: z.enum(['APPROVED', 'HIDDEN', 'REJECTED']),
    reasonNote: z.string().trim().max(300).optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Iteration 2 (Wave rc1-6) — Consultation Discounts, Experiences & Directory Filters
// ---------------------------------------------------------------------------
export const consultationDiscountTypeSchema = z.enum(CONSULTATION_DISCOUNT_TYPES);

export interface ResolvedConsultationDiscount {
  originalFeeIdr: bigint;
  discountPercent: number;
  finalFeeIdr: bigint;
  discountSource: ConsultationDiscountSource;
}

/**
 * Single non-stackable discount resolver.
 * Precedence: active per-doctor override (>0%) replaces specialty default (>0%); never stacks.
 * Computes rounded integer IDR floored at 0 using exact bigint arithmetic.
 */
export function resolveEffectiveConsultationDiscount(
  originalFeeIdr: bigint,
  specialtyPercent: number | null | undefined,
  doctorPercent: number | null | undefined,
): ResolvedConsultationDiscount {
  const safeOriginal = originalFeeIdr < 0n ? 0n : originalFeeIdr;
  const docPct =
    typeof doctorPercent === 'number' && Number.isInteger(doctorPercent) && doctorPercent > 0
      ? Math.min(90, doctorPercent)
      : 0;
  const specPct =
    typeof specialtyPercent === 'number' &&
    Number.isInteger(specialtyPercent) &&
    specialtyPercent > 0
      ? Math.min(90, specialtyPercent)
      : 0;

  let discountPercent = 0;
  let discountSource: ConsultationDiscountSource = 'NONE';
  if (docPct > 0) {
    discountPercent = docPct;
    discountSource = 'DOCTOR_OVERRIDE';
  } else if (specPct > 0) {
    discountPercent = specPct;
    discountSource = 'SPECIALTY_DEFAULT';
  }

  const finalFeeIdr =
    discountPercent > 0
      ? (safeOriginal * BigInt(100 - discountPercent) + 50n) / 100n
      : safeOriginal;

  return {
    originalFeeIdr: safeOriginal,
    discountPercent,
    finalFeeIdr: finalFeeIdr < 0n ? 0n : finalFeeIdr,
    discountSource,
  };
}

export const discountPercentInputSchema = z
  .union([z.number(), z.string()])
  .transform((val) => {
    const str = String(val).trim();
    if (!/^[0-9]+$/.test(str)) return Number.NaN;
    return Number(str);
  })
  .refine(
    (num) => Number.isInteger(num) && num >= 0 && num <= 90,
    'Discount percent must be a whole number between 0 and 90.',
  );

export const discountUpsertSchema = z
  .object({
    consultationType: consultationDiscountTypeSchema,
    discountPercent: discountPercentInputSchema,
    isActive: z.boolean().default(true),
  })
  .strict();

const SAFE_EXPERIENCE_TEXT_RE = /^[^<>]+$/;

const experienceYearInputSchema = z
  .union([z.number(), z.string()])
  .transform((val) => {
    const str = String(val).trim();
    if (!/^[0-9]{4}$/.test(str)) return Number.NaN;
    return Number(str);
  })
  .refine(
    (num) => Number.isInteger(num) && num >= 1950 && num <= 2100,
    'Year must be a 4-digit year between 1950 and 2100.',
  );

const experienceEndYearInputSchema = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === null || val === undefined || String(val).trim() === '') return null;
    const str = String(val).trim();
    if (!/^[0-9]{4}$/.test(str)) return Number.NaN;
    return Number(str);
  })
  .refine(
    (num) => num === null || (Number.isInteger(num) && num >= 1950 && num <= 2100),
    'End year must be blank (Present) or a 4-digit year between 1950 and 2100.',
  );

export const doctorExperienceInputSchema = z
  .object({
    institution: z
      .string()
      .trim()
      .min(2, 'Institution must be at least 2 characters.')
      .max(120, 'Institution must be at most 120 characters.')
      .regex(SAFE_EXPERIENCE_TEXT_RE, 'Institution cannot contain angle brackets.'),
    roleTitle: z
      .string()
      .trim()
      .min(2, 'Role title must be at least 2 characters.')
      .max(120, 'Role title must be at most 120 characters.')
      .regex(SAFE_EXPERIENCE_TEXT_RE, 'Role title cannot contain angle brackets.'),
    startYear: experienceYearInputSchema,
    endYear: experienceEndYearInputSchema.default(null),
    sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.endYear !== null && data.endYear < data.startYear) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endYear'],
        message: 'End year must be greater than or equal to start year.',
      });
    }
  });

const EXPIRY_MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

/**
 * Formats a YYYY-MM-DD expiry date as customer-friendly "Expiry: MMM YYYY"
 * without timezone drift or internal batch/lot codes.
 */
export function formatExpiryMonthYear(dateIso: string | null | undefined): string {
  if (!dateIso || typeof dateIso !== 'string') return 'Expiry unavailable';
  const match = /^(\d{4})-(\d{2})(?:-\d{2})?/.exec(dateIso.trim());
  if (!match) return 'Expiry unavailable';
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const monthLabel = EXPIRY_MONTH_NAMES[monthIdx];
  if (!monthLabel) return 'Expiry unavailable';
  return `Expiry: ${monthLabel} ${year}`;
}

export const publicDoctorsQuerySchema = z
  .object({
    specialty: z
      .unknown()
      .transform((raw) => {
        const list = normalizeMultiParam(raw)?.map((v) => v.toLowerCase()).filter((v) => v !== 'all');
        return list && list.length > 0 ? list : undefined;
      })
      .pipe(z.array(slugSegmentSchema).max(20).optional()),
    specialtyIds: z
      .unknown()
      .transform(normalizeMultiParam)
      .pipe(z.array(z.string().uuid()).max(20).optional()),
    availability: z.enum(['ALL', 'ONLINE', 'LEMBUR', 'all', 'online', 'lembur']).optional(),
    q: z.string().trim().max(100).optional(),
    consultationTypes: z
      .unknown()
      .transform((raw) => normalizeMultiParam(raw)?.map((v) => v.toUpperCase()))
      .pipe(z.array(consultationDiscountTypeSchema).max(3).optional()),
    hasDiscount: optionalBoolQuerySchema,
    onlineNow: optionalBoolQuerySchema,
    minFeeIdr: nonNegBigIntParamSchema.optional(),
    maxFeeIdr: nonNegBigIntParamSchema.optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(24).default(12),
  })
  .superRefine((data, ctx) => {
    if (
      data.minFeeIdr !== undefined &&
      data.maxFeeIdr !== undefined &&
      data.minFeeIdr > data.maxFeeIdr
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['minFeeIdr'],
        message: 'Minimum fee cannot exceed maximum fee.',
      });
    }
  });

// ---------------------------------------------------------------------------
// Iteration 3 (Wave rc2-2) — Global Search Autocomplete Contracts & Safety
// ---------------------------------------------------------------------------
export const AUTOCOMPLETE_MAX_LIMIT = 8;
export const AUTOCOMPLETE_MAX_QUERY_LEN = 80;

/**
 * Escapes SQL LIKE/ILIKE wildcard characters (%, _, \) before wrapping with %...%.
 * Always pair with `ESCAPE '\\'` in parameterized SQL queries.
 */
export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

const suggestBaseSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1, 'Search query must be at least 1 character.')
    .max(AUTOCOMPLETE_MAX_QUERY_LEN, `Search query must be at most ${AUTOCOMPLETE_MAX_QUERY_LEN} characters.`),
  limit: z.coerce.number().int().min(1).max(AUTOCOMPLETE_MAX_LIMIT).default(6),
});

export const PUBLIC_SUGGEST_SCOPES = ['all', 'drugs', 'doctors', 'articles', 'writers', 'faqs'] as const;
export const publicSearchSuggestQuerySchema = suggestBaseSchema.extend({
  scope: z.enum(PUBLIC_SUGGEST_SCOPES).default('all'),
});

export const ACCOUNT_SUGGEST_SCOPES = [
  'all',
  'orders',
  'appointments',
  'tickets',
  'notifications',
] as const;
export const accountSearchSuggestQuerySchema = suggestBaseSchema.extend({
  scope: z.enum(ACCOUNT_SUGGEST_SCOPES).default('all'),
});

export const DOCTOR_SUGGEST_SCOPES = ['all', 'chats', 'appointments', 'prescriptions'] as const;
export const doctorSearchSuggestQuerySchema = suggestBaseSchema.extend({
  scope: z.enum(DOCTOR_SUGGEST_SCOPES).default('all'),
});

export const OPS_SUGGEST_SCOPES = [
  'all',
  'orders',
  'products',
  'batches',
  'reviews',
  'tickets',
  'articles',
  'staff',
  'master_data',
  'coupons',
  'discounts',
  'audits',
  'breach_incidents',
] as const;

export const OPS_MASTER_DATA_TYPES = [
  'categories',
  'drug-classifications',
  'dosage-forms',
  'manufacturers',
  'specializations',
] as const;

export const opsSearchSuggestQuerySchema = suggestBaseSchema.extend({
  scope: z.enum(OPS_SUGGEST_SCOPES).default('all'),
  masterType: z.enum(OPS_MASTER_DATA_TYPES).optional(),
  auditDomain: z.string().trim().max(40).optional(),
});

export interface SearchSuggestionItem {
  id: string;
  label: string;
  sublabel?: string;
  group: string;
  value: string;
  href?: string;
  badge?: string;
}

export interface SearchSuggestionResponse {
  query: string;
  items: SearchSuggestionItem[];
}

// ---------------------------------------------------------------------------
// Iteration 3 (Wave rc2-3) — Obat Bebas Terbatas Weekly Buying Quota
// ---------------------------------------------------------------------------
export const WEEKLY_QUOTA_WINDOW_DAYS = 7;
export const DEFAULT_OBAT_TERBATAS_WEEKLY_QUOTA = 2;

export const WEEKLY_QUOTA_CONSUMING_ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'PAID_PROCESSING',
  'PACKING',
  'SHIPPED',
  'READY_FOR_PICKUP',
  'DELIVERED',
  'COLLECTED',
  'COMPLETED',
  'DISPUTED',
] as const;

export const weeklyMaxQtyPerAccountSchema = z
  .union([z.number(), z.string()])
  .transform((val) => {
    if (typeof val === 'number') {
      return Number.isInteger(val) && Number.isFinite(val) ? val : Number.NaN;
    }
    const trimmed = val.trim();
    if (!/^[0-9]+$/.test(trimmed)) return Number.NaN;
    return Number(trimmed);
  })
  .refine(
    (num) => Number.isInteger(num) && num >= 1,
    'Weekly buying quota must be a positive whole number (>= 1).',
  );

export function validateWeeklyQuotaForClassification(
  classCode: string,
  rawQuota: number | null | undefined,
): { ok: true; value: number | null } | { ok: false; message: string } {
  if (classCode === 'OBAT_BEBAS_TERBATAS') {
    if (rawQuota === null || rawQuota === undefined) {
      return { ok: true, value: DEFAULT_OBAT_TERBATAS_WEEKLY_QUOTA };
    }
    const parsed = weeklyMaxQtyPerAccountSchema.safeParse(rawQuota);
    if (!parsed.success) {
      return {
        ok: false,
        message: parsed.error.issues[0]?.message ?? 'Weekly buying quota must be a positive whole number (>= 1).',
      };
    }
    return { ok: true, value: parsed.data };
  }

  if (rawQuota !== null && rawQuota !== undefined) {
    return {
      ok: false,
      message: 'Weekly buying quota applies only to Obat Bebas Terbatas products.',
    };
  }
  return { ok: true, value: null };
}

// ---------------------------------------------------------------------------
// Iteration 3 (Wave rc2-5) — Addresses Validation & Account Multi-Select Filters
// ---------------------------------------------------------------------------
export const RECIPIENT_NAME_REGEX = /^[\p{L}\p{M} .'’-]+$/u;
export const recipientNameSchema = z
  .string()
  .trim()
  .min(2, 'Recipient name must be at least 2 characters.')
  .max(100, 'Recipient name must be at most 100 characters.')
  .regex(
    RECIPIENT_NAME_REGEX,
    'Recipient name may only contain letters, spaces, apostrophes, dots, or hyphens.',
  );

export const indonesianPostalCodeSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{5}$/, 'Postal code must be exactly 5 digits.');

export const recipientPhoneStrictSchema = z
  .string()
  .trim()
  .regex(/^[0-9]+$/, 'Recipient phone must contain digits only.')
  .transform(normalizeIndonesianPhone)
  .refine(
    (val) => /^08[0-9]{8,13}$/.test(val),
    'Enter a valid Indonesian phone number starting with 08 or 62 (10-15 digits).',
  );

export const addressStep1Schema = z.object({
  label: z.string().trim().min(1, 'Address label is required.').max(40, 'Label must be at most 40 characters.'),
  recipientName: recipientNameSchema,
  recipientPhone: recipientPhoneStrictSchema,
});

export const addressStep2Schema = z.object({
  province: z.string().trim().min(2, 'Province is required.').max(80),
  city: z.string().trim().min(2, 'City / Regency is required.').max(80),
  district: z.string().trim().min(2, 'District is required.').max(80),
  postalCode: indonesianPostalCodeSchema,
});

export const addressStep3Schema = z.object({
  streetAddress: z
    .string()
    .trim()
    .min(10, 'Full street address must be at least 10 characters.')
    .max(300, 'Full street address must be at most 300 characters.'),
  latitude: z.number().min(INDONESIA_BOUNDS.LAT_MIN).max(INDONESIA_BOUNDS.LAT_MAX),
  longitude: z.number().min(INDONESIA_BOUNDS.LNG_MIN).max(INDONESIA_BOUNDS.LNG_MAX),
  courierNotes: z.string().trim().max(200).optional().default(''),
});

export const CUSTOMER_NOTIFICATION_AREA_KEYS = [
  'Orders',
  'Appointments',
  'Live Chat',
  'Doctor Online',
  'Tickets',
  'Promos',
] as const;

export type CustomerNotificationAreaKey = (typeof CUSTOMER_NOTIFICATION_AREA_KEYS)[number];

export const DOCTOR_NOTIFICATION_AREA_KEYS = [
  'Live Chat',
  'Appointments',
  'System',
] as const;

export const accountOrdersQuerySchema = z.object({
  status: z
    .unknown()
    .transform((raw) => {
      const list = normalizeMultiParam(raw)?.map((v) => v.toUpperCase()).filter((v) => v !== 'ALL');
      return list && list.length > 0 ? list : undefined;
    })
    .pipe(z.array(z.enum(ORDER_STATUSES)).max(ORDER_STATUSES.length).optional()),
  classification: z
    .unknown()
    .transform((raw) => {
      const list = normalizeMultiParam(raw)?.map((v) => v.toUpperCase()).filter((v) => v !== 'ALL');
      return list && list.length > 0 ? list : undefined;
    })
    .pipe(z.array(z.enum(DRUG_CLASSIFICATIONS)).max(DRUG_CLASSIFICATIONS.length).optional()),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(24).default(12),
});

export const accountTicketsQuerySchema = z.object({
  status: z
    .unknown()
    .transform((raw) => {
      const list = normalizeMultiParam(raw)?.map((v) => v.toUpperCase()).filter((v) => v !== 'ALL');
      return list && list.length > 0 ? list : undefined;
    })
    .pipe(z.array(z.enum(TICKET_STATUSES)).max(TICKET_STATUSES.length).optional()),
  category: z
    .unknown()
    .transform((raw) => {
      const list = normalizeMultiParam(raw)?.map((v) => v.toUpperCase()).filter((v) => v !== 'ALL');
      return list && list.length > 0 ? list : undefined;
    })
    .pipe(z.array(z.enum(TICKET_CATEGORIES)).max(TICKET_CATEGORIES.length).optional()),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(12),
  pageSize: z.coerce.number().int().min(1).max(24).optional(),
});

export const accountAppointmentsQuerySchema = z.object({
  status: z
    .unknown()
    .transform((raw) => {
      const list = normalizeMultiParam(raw)?.map((v) => v.toUpperCase()).filter((v) => v !== 'ALL');
      return list && list.length > 0 ? list : undefined;
    })
    .pipe(z.array(z.enum(APPOINTMENT_STATUSES)).max(APPOINTMENT_STATUSES.length).optional()),
  specialty: z
    .unknown()
    .transform((raw) => {
      const list = normalizeMultiParam(raw)?.map((v) => v.toLowerCase()).filter((v) => v !== 'all');
      return list && list.length > 0 ? list : undefined;
    })
    .pipe(z.array(slugSegmentSchema).max(20).optional()),
  specialtyIds: z
    .unknown()
    .transform(normalizeMultiParam)
    .pipe(z.array(z.string().uuid()).max(20).optional()),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(12),
});

export function isValidIsoCalendarDate(raw: string): boolean {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(raw);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

const strictWibDateParamSchema = z
  .string()
  .trim()
  .refine(isValidIsoCalendarDate, 'Date must be a valid YYYY-MM-DD calendar date.');

export const accountPrescriptionsQuerySchema = z
  .object({
    status: z
      .unknown()
      .transform((raw) => {
        const list = normalizeMultiParam(raw)?.map((v) => v.toUpperCase()).filter((v) => v !== 'ALL');
        return list && list.length > 0 ? list : undefined;
      })
      .pipe(z.array(z.enum(RX_STATUSES)).max(RX_STATUSES.length).optional()),
    path: z
      .unknown()
      .transform((raw) => {
        const list = normalizeMultiParam(raw)?.map((v) => v.toUpperCase()).filter((v) => v !== 'ALL');
        return list && list.length > 0 ? list : undefined;
      })
      .pipe(z.array(z.enum(RX_FULFILLMENT_PATHS)).max(RX_FULFILLMENT_PATHS.length).optional()),
    fromDate: strictWibDateParamSchema.optional(),
    toDate: strictWibDateParamSchema.optional(),
    page: z.coerce.number().int().min(1).max(500).default(1),
    pageSize: z.coerce.number().int().min(1).max(24).default(12),
  })
  .superRefine((data, ctx) => {
    if (data.fromDate && data.toDate && data.fromDate > data.toDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fromDate'],
        message: 'Start date cannot be after end date.',
      });
    }
  });

export function canonicalizeNotificationFilterToken(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (cleaned === 'orders' || cleaned === 'order') return 'Orders';
  if (cleaned === 'appointments' || cleaned === 'appointment') return 'Appointments';
  if (cleaned === 'live chat' || cleaned === 'live consultation' || cleaned === 'live consultations') {
    return 'Live Chat';
  }
  if (cleaned === 'doctor online') return 'Doctor Online';
  if (cleaned === 'tickets' || cleaned === 'ticket') return 'Tickets';
  if (cleaned === 'promos' || cleaned === 'promo') return 'Promos';
  if (cleaned === 'system') return 'System';
  return null;
}

export const accountNotificationsQuerySchema = z.object({
  category: z
    .unknown()
    .transform((raw) => {
      const list = normalizeMultiParam(raw);
      if (!list) return undefined;
      const filtered = list.filter((v) => v.toLowerCase() !== 'all');
      return filtered.length > 0 ? filtered : undefined;
    })
    .pipe(z.array(z.string().min(1).max(60)).max(10).optional()),
  unreadOnly: optionalBoolQuerySchema,
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(20),
  pageSize: z.coerce.number().int().min(1).max(30).optional(),
});

// ---------------------------------------------------------------------------
// Wave rc2-6: Profile Security (Email/Phone OTP + Password Change)
// ---------------------------------------------------------------------------
const profileEmailSchema = z.string().trim().toLowerCase().email('Enter a valid email address').max(160);

export const emailChangeRequestSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(PASSWORD_MAX_LENGTH),
    newEmail: profileEmailSchema,
  })
  .strict();

export const emailChangeConfirmSchema = z
  .object({
    newEmail: profileEmailSchema,
    otpCode: otpCodeSchema,
  })
  .strict();

export const phoneChangeRequestSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(PASSWORD_MAX_LENGTH),
    newPhone: indonesianPhoneSchema,
  })
  .strict();

export const phoneChangeConfirmSchema = z
  .object({
    newPhone: indonesianPhoneSchema,
    otpCode: otpCodeSchema,
  })
  .strict();

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(PASSWORD_MAX_LENGTH),
    newPassword: strongPasswordSchema,
    confirmPassword: z.string().min(1, 'Confirm your new password').max(PASSWORD_MAX_LENGTH),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.newPassword !== data.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Password confirmation does not match.',
      });
    }
    if (data.newPassword === data.currentPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['newPassword'],
        message: 'New password must be different from your current password.',
      });
    }
  });

// ---------------------------------------------------------------------------
// Wave rc2-6: Appointments Google Calendar URL & RFC 5545 .ics Helpers
// ---------------------------------------------------------------------------
export const CLINIC_APPOINTMENT_LOCATION =
  'Clinic Fourteens, Jl. Kesehatan No. 14, Kebayoran Baru, Jakarta Selatan 12120';

export const INACTIVE_APPOINTMENT_CALENDAR_STATUSES = [
  'DECLINED_BY_DOCTOR',
  'EXPIRED_UNPAID',
  'CANCELLED_UNPAID',
  'CANCELLED_SYSTEM',
] as const;

export function isAppointmentCalendarExportable(status: string): boolean {
  return !(INACTIVE_APPOINTMENT_CALENDAR_STATUSES as readonly string[]).includes(
    status.toUpperCase(),
  );
}

export function formatIcsUtc(input: string | Date): string {
  const dt = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(dt.getTime())) {
    throw new Error('Invalid date supplied for calendar formatting');
  }
  return dt
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

export function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function sanitizeCalendarFilenameSegment(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '');
  return cleaned.slice(0, 40) || 'visit';
}

export interface AppointmentCalendarPayload {
  id?: string;
  appointmentRef: string;
  doctorName: string;
  specialtyName: string;
  slotStartAt: string | Date;
  slotEndAt: string | Date;
  location?: string;
  dtStamp?: string | Date;
}

export function buildGoogleCalendarUrl(input: AppointmentCalendarPayload): string {
  const startUtc = formatIcsUtc(input.slotStartAt);
  const endUtc = formatIcsUtc(input.slotEndAt);
  const title = `Clinic Fourteens Visit - ${input.doctorName}`;
  // Privacy-safe description: zero KTP NIK or sensitive medical complaint text
  const details = `Booking ref: ${input.appointmentRef}\nSpecialist: ${input.doctorName} (${input.specialtyName})\nDuration: 30 minutes\nPlease arrive 10 minutes early at the clinic counter.`;
  const location = input.location ?? CLINIC_APPOINTMENT_LOCATION;

  const qs = [
    `action=TEMPLATE`,
    `text=${encodeURIComponent(title)}`,
    `dates=${encodeURIComponent(`${startUtc}/${endUtc}`)}`,
    `details=${encodeURIComponent(details)}`,
    `location=${encodeURIComponent(location)}`,
  ].join('&');
  return `https://calendar.google.com/calendar/render?${qs}`;
}

export function buildAppointmentIcs(input: AppointmentCalendarPayload): string {
  const uidBase = sanitizeCalendarFilenameSegment(input.id ?? input.appointmentRef);
  const dtStamp = formatIcsUtc(input.dtStamp ?? new Date());
  const dtStart = formatIcsUtc(input.slotStartAt);
  const dtEnd = formatIcsUtc(input.slotEndAt);
  const summary = `Clinic Fourteens Visit - ${input.doctorName}`;
  const description = `Booking ref: ${input.appointmentRef}\nSpecialist: ${input.doctorName} (${input.specialtyName})\nDuration: 30 minutes\nPlease arrive 10 minutes early at the clinic counter.`;
  const location = input.location ?? CLINIC_APPOINTMENT_LOCATION;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Clinic Fourteens//Appointments//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uidBase}@clinicfourteens.id`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `LOCATION:${escapeIcsText(location)}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------
// Iteration 4 (Wave rc3-4) — Doctor Storefront, Profile, Credentials & Alerts
// ---------------------------------------------------------------------------
export const OPS_ORDER_BUYER_ROLES = ['CUSTOMER', 'DOCTOR'] as const;
export type OpsOrderBuyerRole = (typeof OPS_ORDER_BUYER_ROLES)[number];
export const opsOrdersBuyerRoleSchema = z.enum(OPS_ORDER_BUYER_ROLES);

export const doctorProfileUpdateSchema = z
  .object({
    bio: z
      .string()
      .trim()
      .min(10, 'Bio must be at least 10 characters.')
      .max(1500, 'Bio must be at most 1500 characters.'),
  })
  .strict();

export const doctorCredentialTypeSchema = z.enum(['STR', 'SIP']);
export type DoctorCredentialType = z.infer<typeof doctorCredentialTypeSchema>;

export const doctorCredentialUploadMetaSchema = z
  .object({
    credentialType: doctorCredentialTypeSchema,
    licenseNumber: z.string().trim().max(40).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.licenseNumber) return;
    if (data.credentialType === 'STR' && !STR_REGEX.test(data.licenseNumber)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['licenseNumber'],
        message: 'STR number must be exactly 16 digits.',
      });
    }
    if (data.credentialType === 'SIP' && !SIP_REGEX.test(data.licenseNumber.toUpperCase())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['licenseNumber'],
        message: 'Invalid SIP number format.',
      });
    }
  });

export const doctorNotificationsQuerySchema = z.object({
  categories: z
    .unknown()
    .transform((raw) => {
      const list = normalizeMultiParam(raw);
      if (!list) return undefined;
      const filtered = list.filter((v) => v.toLowerCase() !== 'all');
      return filtered.length > 0 ? filtered : undefined;
    })
    .pipe(z.array(z.enum(DOCTOR_NOTIFICATION_AREA_KEYS)).max(DOCTOR_NOTIFICATION_AREA_KEYS.length).optional()),
  category: z
    .unknown()
    .transform((raw) => {
      const list = normalizeMultiParam(raw);
      if (!list) return undefined;
      const filtered = list.filter((v) => v.toLowerCase() !== 'all');
      return filtered.length > 0 ? filtered : undefined;
    })
    .pipe(z.array(z.enum(DOCTOR_NOTIFICATION_AREA_KEYS)).max(DOCTOR_NOTIFICATION_AREA_KEYS.length).optional()),
  unreadOnly: optionalBoolQuerySchema,
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(30).default(12),
  limit: z.coerce.number().int().min(1).max(30).optional(),
});
