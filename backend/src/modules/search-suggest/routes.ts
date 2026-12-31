import type { FastifyInstance } from 'fastify';
import {
  accountSearchSuggestQuerySchema,
  doctorSearchSuggestQuerySchema,
  escapeLikePattern,
  opsSearchSuggestQuerySchema,
  publicSearchSuggestQuerySchema,
  type SearchSuggestionItem,
} from '@clinic-fourteens/shared';
import { pool } from '../../db/client.js';
import { resolveRequestHostKind } from '../../security/host-guard.js';
import {
  isManagerOrDev,
  maskPatientLabel,
  requireStaff,
} from '../admin-governance/helpers.js';
import {
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
} from '../auth-identity/helpers.js';

const AUDIT_DOMAIN_TABLES: Record<string, string> = {
  orders: 'orders_audit',
  couriers: 'couriers_audit',
  products: 'products_audit',
  tickets: 'support_tickets_audit',
  coupons: 'coupons_audit',
  articles: 'seo_articles_audit',
  'live-chats': 'live_chats_audit',
  'developer-access': 'developer_access_logs',
};

export async function searchSuggestRoutes(app: FastifyInstance) {
  // 1. Public storefront autocomplete (shop.* only; NEVER exposes doctor online status)
  app.get(
    '/api/public/search/suggest',
    { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (resolveRequestHostKind(req) !== 'shop') {
        return sendUniformNotFound(reply);
      }

      const parsed = publicSearchSuggestQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid search suggestion query.',
        });
      }

      const { q, scope, limit } = parsed.data;
      const pattern = `%${escapeLikePattern(q)}%`;
      const perGroupLimit = scope === 'all' ? Math.min(limit, 4) : limit;
      const items: SearchSuggestionItem[] = [];

      const wants = (target: string) => scope === 'all' || scope === target;

      const queries: Array<Promise<void>> = [];

      if (wants('drugs')) {
        queries.push(
          pool
            .query<{
              id: string;
              slug: string;
              name: string;
              category_name: string;
              company_name: string;
            }>(
              `SELECT p.id, p.slug, p.name, mc.name AS category_name, m.company_name
               FROM products p
               JOIN medicine_categories mc ON mc.id = p.category_id
               JOIN manufacturers m ON m.id = p.manufacturer_id
               WHERE p.status = 'PUBLISHED'
                 AND (
                   p.name ILIKE $1 ESCAPE '\\'
                   OR p.active_ingredients ILIKE $1 ESCAPE '\\'
                   OR p.target_symptoms ILIKE $1 ESCAPE '\\'
                   OR p.bpom_nie ILIKE $1 ESCAPE '\\'
                   OR m.company_name ILIKE $1 ESCAPE '\\'
                   OR mc.name ILIKE $1 ESCAPE '\\'
                 )
               ORDER BY p.review_count DESC, p.name ASC
               LIMIT $2`,
              [pattern, perGroupLimit],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `drug:${row.id}`,
                  label: row.name,
                  sublabel: `${row.category_name} · ${row.company_name}`,
                  group: 'Drugs',
                  value: row.name,
                  href: `/pharmacy/${row.slug}`,
                });
              }
            }),
        );
      }

      if (wants('doctors')) {
        // Strict privacy rule: never query or return online/availability status to visitors
        queries.push(
          pool
            .query<{
              id: string;
              full_name: string;
              specialty_name: string;
            }>(
              `SELECT u.id, u.full_name, ds.name AS specialty_name
               FROM doctor_profiles dp
               JOIN users u ON u.id = dp.user_id
               JOIN doctor_specializations ds ON ds.id = dp.specialization_id
               WHERE u.role = 'DOCTOR'
                 AND u.status = 'ACTIVE'
                 AND (
                   u.full_name ILIKE $1 ESCAPE '\\'
                   OR ds.name ILIKE $1 ESCAPE '\\'
                 )
               ORDER BY u.full_name ASC
               LIMIT $2`,
              [pattern, perGroupLimit],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `doctor:${row.id}`,
                  label: row.full_name,
                  sublabel: row.specialty_name,
                  group: 'Doctors',
                  value: row.full_name,
                  href: `/doctors/${row.id}`,
                });
              }
            }),
        );
      }

      if (wants('articles')) {
        queries.push(
          pool
            .query<{
              id: string;
              slug: string;
              title: string;
              category: string;
            }>(
              `SELECT a.id, a.slug, a.title, a.category
               FROM seo_articles a
               WHERE a.status = 'PUBLISHED'
                 AND (
                   a.title ILIKE $1 ESCAPE '\\'
                   OR a.category ILIKE $1 ESCAPE '\\'
                   OR a.slug ILIKE $1 ESCAPE '\\'
                 )
               ORDER BY a.published_at DESC NULLS LAST, a.title ASC
               LIMIT $2`,
              [pattern, perGroupLimit],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `article:${row.id}`,
                  label: row.title,
                  sublabel: row.category,
                  group: 'Health Articles',
                  value: row.title,
                  href: `/articles/${row.slug}`,
                });
              }
            }),
        );
      }

      if (scope === 'writers') {
        queries.push(
          pool
            .query<{ id: string; full_name: string }>(
              `SELECT DISTINCT u.id, u.full_name
               FROM seo_articles a
               JOIN users u ON u.id = a.author_id
               WHERE a.status = 'PUBLISHED'
                 AND u.full_name ILIKE $1 ESCAPE '\\'
               ORDER BY u.full_name ASC
               LIMIT $2`,
              [pattern, perGroupLimit],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `writer:${row.id}`,
                  label: row.full_name,
                  sublabel: 'Article author',
                  group: 'Writers',
                  value: row.full_name,
                });
              }
            }),
        );
      }

      if (scope === 'faqs') {
        queries.push(
          pool
            .query<{ id: string; slug: string; question: string; topic: string }>(
              `SELECT id, slug, question, topic
               FROM faq_entries
               WHERE is_published = true
                 AND (
                   question ILIKE $1 ESCAPE '\\'
                   OR topic ILIKE $1 ESCAPE '\\'
                   OR answer ILIKE $1 ESCAPE '\\'
                 )
               ORDER BY sort_order ASC, question ASC
               LIMIT $2`,
              [pattern, perGroupLimit],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `faq:${row.id}`,
                  label: row.question,
                  sublabel: row.topic,
                  group: 'FAQ',
                  value: row.question,
                });
              }
            }),
        );
      }

      await Promise.all(queries);

      return reply.code(200).send({ query: q, items });
    },
  );

  // 2. Customer account autocomplete (shop.* only, strictly scoped to req.user.id)
  app.get(
    '/api/account/search/suggest',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (resolveRequestHostKind(req) !== 'shop') {
        return sendUniformNotFound(reply);
      }
      const ctx = await loadSessionContext(req);
      if (!ctx) {
        return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Authentication required.' });
      }
      if (ctx.role !== 'CUSTOMER' && ctx.role !== 'DOCTOR') {
        return sendUniformNotFound(reply);
      }

      const parsed = accountSearchSuggestQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid search suggestion query.',
        });
      }

      const { q, scope, limit } = parsed.data;
      const pattern = `%${escapeLikePattern(q)}%`;
      const perGroup = scope === 'all' ? Math.min(limit, 3) : limit;
      const items: SearchSuggestionItem[] = [];
      const wants = (target: string) => scope === 'all' || scope === target;
      const queries: Array<Promise<void>> = [];

      if (wants('orders')) {
        queries.push(
          pool
            .query<{ id: string; order_ref: string; status: string }>(
              `SELECT id, order_ref, status::text AS status
               FROM orders
               WHERE user_id = $1
                 AND (order_ref ILIKE $2 ESCAPE '\\' OR status::text ILIKE $2 ESCAPE '\\')
               ORDER BY created_at DESC
               LIMIT $3`,
              [ctx.userId, pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `order:${row.id}`,
                  label: row.order_ref,
                  sublabel: row.status,
                  group: 'Orders',
                  value: row.order_ref,
                  href: `/account/orders/${row.id}`,
                });
              }
            }),
        );
      }

      if (wants('appointments')) {
        queries.push(
          pool
            .query<{ id: string; appointment_ref: string; visit_reason: string; status: string }>(
              `SELECT id, appointment_ref, visit_reason, status::text AS status
               FROM appointments
               WHERE patient_id = $1
                 AND (appointment_ref ILIKE $2 ESCAPE '\\' OR visit_reason ILIKE $2 ESCAPE '\\')
               ORDER BY slot_start_at DESC
               LIMIT $3`,
              [ctx.userId, pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `appt:${row.id}`,
                  label: row.appointment_ref,
                  sublabel: row.visit_reason.slice(0, 60),
                  group: 'Appointments',
                  value: row.appointment_ref,
                  href: `/account/appointments/${row.id}`,
                });
              }
            }),
        );
      }

      if (wants('tickets')) {
        queries.push(
          pool
            .query<{ id: string; ticket_ref: string; subject: string; status: string }>(
              `SELECT id, ticket_ref, subject, status::text AS status
               FROM support_tickets
               WHERE user_id = $1
                 AND (ticket_ref ILIKE $2 ESCAPE '\\' OR subject ILIKE $2 ESCAPE '\\')
               ORDER BY updated_at DESC
               LIMIT $3`,
              [ctx.userId, pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ticket:${row.id}`,
                  label: row.subject,
                  sublabel: `${row.ticket_ref} · ${row.status}`,
                  group: 'Support Tickets',
                  value: row.ticket_ref,
                  href: `/account/tickets/${row.id}`,
                });
              }
            }),
        );
      }

      if (wants('notifications')) {
        queries.push(
          pool
            .query<{ id: string; title: string; category: string }>(
              `SELECT id, title, category
               FROM notifications
               WHERE user_id = $1
                 AND (title ILIKE $2 ESCAPE '\\' OR category ILIKE $2 ESCAPE '\\')
               ORDER BY created_at DESC
               LIMIT $3`,
              [ctx.userId, pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `notif:${row.id}`,
                  label: row.title,
                  sublabel: row.category,
                  group: 'Notifications',
                  value: row.title,
                  href: '/account/notifications',
                });
              }
            }),
        );
      }

      await Promise.all(queries);
      return reply.code(200).send({ query: q, items });
    },
  );

  // 3. Doctor Workspace autocomplete (doctor.* host-gated; strictly scoped to own doctor_id)
  app.get(
    '/api/doctor/search/suggest',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      const ctx = await loadSessionContext(req);
      if (!ctx) {
        return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Authentication required.' });
      }
      if (ctx.role !== 'DOCTOR') {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Doctor role required.' });
      }

      const parsed = doctorSearchSuggestQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid search suggestion query.',
        });
      }

      const { q, scope, limit } = parsed.data;
      const pattern = `%${escapeLikePattern(q)}%`;
      const perGroup = scope === 'all' ? Math.min(limit, 3) : limit;
      const items: SearchSuggestionItem[] = [];
      const wants = (target: string) => scope === 'all' || scope === target;
      const queries: Array<Promise<void>> = [];

      if (wants('chats')) {
        queries.push(
          pool
            .query<{ id: string; full_name: string; status: string }>(
              `SELECT cs.id, u.full_name, cs.status::text AS status
               FROM consultation_sessions cs
               JOIN users u ON u.id = cs.patient_id
               WHERE cs.doctor_id = $1
                 AND (cs.id::text ILIKE $2 ESCAPE '\\' OR u.full_name ILIKE $2 ESCAPE '\\')
               ORDER BY cs.updated_at DESC
               LIMIT $3`,
              [ctx.userId, pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `chat:${row.id}`,
                  label: maskPatientLabel(row.full_name),
                  sublabel: row.status,
                  group: 'Consultations',
                  value: row.id,
                  href: `/chats/${row.id}`,
                });
              }
            }),
        );
      }

      if (wants('appointments')) {
        queries.push(
          pool
            .query<{ id: string; appointment_ref: string; visit_reason: string; status: string }>(
              `SELECT id, appointment_ref, visit_reason, status::text AS status
               FROM appointments
               WHERE doctor_id = $1
                 AND (appointment_ref ILIKE $2 ESCAPE '\\' OR visit_reason ILIKE $2 ESCAPE '\\')
               ORDER BY slot_start_at DESC
               LIMIT $3`,
              [ctx.userId, pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `doc-appt:${row.id}`,
                  label: row.appointment_ref,
                  sublabel: `${row.visit_reason.slice(0, 48)} · ${row.status}`,
                  group: 'Appointments',
                  value: row.appointment_ref,
                  href: '/calendar',
                });
              }
            }),
        );
      }

      if (wants('prescriptions')) {
        queries.push(
          pool
            .query<{ id: string; pickup_ref_id: string; status: string }>(
              `SELECT id, pickup_ref_id, status::text AS status
               FROM e_prescriptions
               WHERE doctor_id = $1
                 AND pickup_ref_id ILIKE $2 ESCAPE '\\'
               ORDER BY issued_at DESC
               LIMIT $3`,
              [ctx.userId, pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `rx:${row.id}`,
                  label: row.pickup_ref_id,
                  sublabel: row.status,
                  group: 'E-Prescriptions',
                  value: row.pickup_ref_id,
                  href: '/prescriptions',
                });
              }
            }),
        );
      }

      await Promise.all(queries);
      return reply.code(200).send({ query: q, items });
    },
  );

  // 4. Ops Console autocomplete (ops.* host-gated, RBAC-scoped, Clinical Ops privacy wall preserved)
  app.get(
    '/api/ops/search/suggest',
    { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ctx = await requireStaff(req, reply);
      if (!ctx) return;

      const parsed = opsSearchSuggestQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid search suggestion query.',
        });
      }

      const { q, scope, masterType, auditDomain, limit } = parsed.data;
      const managerOrDev = isManagerOrDev(ctx.role);
      const isDev = ctx.role === 'DEVELOPER';

      // RBAC check on privileged single-scope queries
      if (
        (scope === 'staff' ||
          scope === 'discounts' ||
          scope === 'breach_incidents' ||
          scope === 'audits') &&
        !managerOrDev
      ) {
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Admin Manager or Developer role required.',
        });
      }
      if (scope === 'audits' && auditDomain === 'developer-access' && !isDev) {
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Developer role required.',
        });
      }

      const pattern = `%${escapeLikePattern(q)}%`;
      const perGroup = scope === 'all' ? Math.min(limit, 3) : limit;
      const items: SearchSuggestionItem[] = [];
      const wants = (target: string) => scope === 'all' || scope === target;
      const queries: Array<Promise<void>> = [];

      if (wants('orders')) {
        queries.push(
          pool
            .query<{ id: string; order_ref: string; status: string }>(
              `SELECT id, order_ref, status::text AS status
               FROM orders
               WHERE order_ref ILIKE $1 ESCAPE '\\' OR status::text ILIKE $1 ESCAPE '\\'
               ORDER BY created_at DESC
               LIMIT $2`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-order:${row.id}`,
                  label: row.order_ref,
                  sublabel: row.status,
                  group: 'Orders',
                  value: row.order_ref,
                  href: `/orders?q=${encodeURIComponent(row.order_ref)}`,
                });
              }
            }),
        );
      }

      if (wants('products')) {
        queries.push(
          pool
            .query<{ id: string; name: string; bpom_nie: string; company_name: string }>(
              `SELECT p.id, p.name, p.bpom_nie, m.company_name
               FROM products p
               JOIN manufacturers m ON m.id = p.manufacturer_id
               WHERE p.name ILIKE $1 ESCAPE '\\'
                  OR p.bpom_nie ILIKE $1 ESCAPE '\\'
                  OR m.company_name ILIKE $1 ESCAPE '\\'
               ORDER BY p.name ASC
               LIMIT $2`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-product:${row.id}`,
                  label: row.name,
                  sublabel: `${row.bpom_nie} · ${row.company_name}`,
                  group: 'Products',
                  value: row.name,
                  href: `/products?q=${encodeURIComponent(row.name)}`,
                });
              }
            }),
        );
      }

      if (scope === 'batches') {
        queries.push(
          pool
            .query<{ id: string; batch_lot_code: string; product_name: string; alert_status: string }>(
              `SELECT pb.id, pb.batch_lot_code, p.name AS product_name, pb.alert_status::text AS alert_status
               FROM product_batches pb
               JOIN products p ON p.id = pb.product_id
               WHERE pb.batch_lot_code ILIKE $1 ESCAPE '\\' OR p.name ILIKE $1 ESCAPE '\\'
               ORDER BY pb.expiry_date ASC
               LIMIT $2`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-batch:${row.id}`,
                  label: row.batch_lot_code,
                  sublabel: `${row.product_name} · ${row.alert_status}`,
                  group: 'Batches',
                  value: row.batch_lot_code,
                });
              }
            }),
        );
      }

      if (scope === 'reviews') {
        queries.push(
          pool
            .query<{ id: string; product_name: string; rating: number; comment: string }>(
              `SELECT pr.id, p.name AS product_name, pr.rating, pr.comment
               FROM product_reviews pr
               JOIN products p ON p.id = pr.product_id
               WHERE p.name ILIKE $1 ESCAPE '\\'
                  OR pr.comment ILIKE $1 ESCAPE '\\'
                  OR pr.id::text ILIKE $1 ESCAPE '\\'
               ORDER BY pr.created_at DESC
               LIMIT $2`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-review:${row.id}`,
                  label: row.product_name,
                  sublabel: `${row.rating}/5 · ${row.comment.slice(0, 48)}`,
                  group: 'Reviews',
                  value: row.product_name,
                });
              }
            }),
        );
      }

      if (wants('tickets')) {
        queries.push(
          pool
            .query<{ id: string; ticket_ref: string; subject: string; status: string }>(
              `SELECT id, ticket_ref, subject, status::text AS status
               FROM support_tickets
               WHERE ticket_ref ILIKE $1 ESCAPE '\\' OR subject ILIKE $1 ESCAPE '\\'
               ORDER BY updated_at DESC
               LIMIT $2`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-ticket:${row.id}`,
                  label: row.ticket_ref,
                  sublabel: `${row.subject.slice(0, 48)} · ${row.status}`,
                  group: 'Tickets',
                  value: row.ticket_ref,
                  href: `/tickets`,
                });
              }
            }),
        );
      }

      if (wants('articles')) {
        queries.push(
          pool
            .query<{ id: string; title: string; slug: string; category: string }>(
              `SELECT id, title, slug, category
               FROM seo_articles
               WHERE title ILIKE $1 ESCAPE '\\'
                  OR slug ILIKE $1 ESCAPE '\\'
                  OR category ILIKE $1 ESCAPE '\\'
               ORDER BY updated_at DESC
               LIMIT $2`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-article:${row.id}`,
                  label: row.title,
                  sublabel: row.category,
                  group: 'Articles',
                  value: row.title,
                  href: `/articles?q=${encodeURIComponent(row.title)}`,
                });
              }
            }),
        );
      }

      if (scope === 'coupons') {
        queries.push(
          pool
            .query<{ id: string; code: string; discount_type: string; is_active: boolean }>(
              `SELECT id, code, discount_type::text AS discount_type, is_active
               FROM coupons
               WHERE code ILIKE $1 ESCAPE '\\'
               ORDER BY code ASC
               LIMIT $2`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-coupon:${row.id}`,
                  label: row.code,
                  sublabel: `${row.discount_type} · ${row.is_active ? 'Active' : 'Inactive'}`,
                  group: 'Coupons',
                  value: row.code,
                });
              }
            }),
        );
      }

      if (scope === 'staff' && managerOrDev) {
        queries.push(
          pool
            .query<{ id: string; full_name: string; email: string; role: string }>(
              `SELECT u.id, u.full_name, u.email, u.role::text AS role
               FROM users u
               LEFT JOIN doctor_profiles dp ON dp.user_id = u.id
               WHERE u.role::text IN ('DOCTOR', 'BASIC_ADMIN', 'ADMIN_MANAGER', 'DEVELOPER')
                 AND (
                   u.full_name ILIKE $1 ESCAPE '\\'
                   OR u.email ILIKE $1 ESCAPE '\\'
                   OR COALESCE(dp.str_number, '') ILIKE $1 ESCAPE '\\'
                   OR COALESCE(dp.sip_number, '') ILIKE $1 ESCAPE '\\'
                 )
               ORDER BY u.full_name ASC
               LIMIT $2`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-staff:${row.id}`,
                  label: row.full_name,
                  sublabel: `${row.role} · ${row.email}`,
                  group: 'Staff',
                  value: row.full_name,
                });
              }
            }),
        );
      }

      if (scope === 'discounts' && managerOrDev) {
        queries.push(
          pool
            .query<{ id: string; label: string; sublabel: string }>(
              `(SELECT dp.user_id::text AS id, u.full_name AS label, ds.name AS sublabel
                FROM doctor_profiles dp
                JOIN users u ON u.id = dp.user_id
                JOIN doctor_specializations ds ON ds.id = dp.specialization_id
                WHERE u.full_name ILIKE $1 ESCAPE '\\' OR ds.name ILIKE $1 ESCAPE '\\'
                ORDER BY u.full_name ASC
                LIMIT $2)
               UNION ALL
               (SELECT id::text, name AS label, 'Specialty' AS sublabel
                FROM doctor_specializations
                WHERE name ILIKE $1 ESCAPE '\\'
                ORDER BY name ASC
                LIMIT $2)`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows.slice(0, perGroup)) {
                items.push({
                  id: `ops-discount:${row.id}`,
                  label: row.label,
                  sublabel: row.sublabel,
                  group: 'Discounts',
                  value: row.label,
                });
              }
            }),
        );
      }

      if (scope === 'master_data') {
        const tableSpec: Record<string, { sql: string }> = {
          categories: {
            sql: `SELECT id, name AS label, slug AS sublabel FROM medicine_categories WHERE name ILIKE $1 ESCAPE '\\' OR slug ILIKE $1 ESCAPE '\\' ORDER BY name ASC LIMIT $2`,
          },
          'drug-classifications': {
            sql: `SELECT id, display_name AS label, code::text AS sublabel FROM drug_classifications WHERE display_name ILIKE $1 ESCAPE '\\' OR code::text ILIKE $1 ESCAPE '\\' ORDER BY display_name ASC LIMIT $2`,
          },
          'dosage-forms': {
            sql: `SELECT id, name AS label, bpom_code AS sublabel FROM dosage_forms WHERE name ILIKE $1 ESCAPE '\\' OR bpom_code ILIKE $1 ESCAPE '\\' ORDER BY name ASC LIMIT $2`,
          },
          manufacturers: {
            sql: `SELECT id, company_name AS label, city AS sublabel FROM manufacturers WHERE company_name ILIKE $1 ESCAPE '\\' OR city ILIKE $1 ESCAPE '\\' ORDER BY company_name ASC LIMIT $2`,
          },
          specializations: {
            sql: `SELECT id, name AS label, slug AS sublabel FROM doctor_specializations WHERE name ILIKE $1 ESCAPE '\\' OR slug ILIKE $1 ESCAPE '\\' ORDER BY name ASC LIMIT $2`,
          },
        };
        const spec = tableSpec[masterType ?? 'categories'];
        if (spec) {
          queries.push(
            pool.query<{ id: string; label: string; sublabel: string }>(spec.sql, [pattern, perGroup]).then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-md:${row.id}`,
                  label: row.label,
                  sublabel: row.sublabel,
                  group: 'Master Data',
                  value: row.label,
                });
              }
            }),
          );
        }
      }

      if (scope === 'audits' && managerOrDev) {
        const tableName = AUDIT_DOMAIN_TABLES[auditDomain ?? 'orders'];
        if (tableName) {
          const isDevLogs = tableName === 'developer_access_logs';
          const idCol = isDevLogs ? 'target_id' : 'entity_id';
          const labelCol = isDevLogs ? 'reason_code' : 'action';
          queries.push(
            pool
              .query<{ entity_ref: string; action: string }>(
                `SELECT DISTINCT ${idCol}::text AS entity_ref, ${labelCol} AS action
                 FROM ${tableName}
                 WHERE ${idCol}::text ILIKE $1 ESCAPE '\\' OR ${labelCol} ILIKE $1 ESCAPE '\\'
                 ORDER BY entity_ref ASC
                 LIMIT $2`,
                [pattern, perGroup],
              )
              .then((res) => {
                for (const row of res.rows) {
                  items.push({
                    id: `ops-audit:${row.entity_ref}:${row.action}`,
                    label: row.entity_ref,
                    sublabel: row.action,
                    group: 'Audit Logs',
                    value: row.entity_ref,
                  });
                }
              }),
          );
        }
      }

      if (scope === 'breach_incidents' && managerOrDev) {
        queries.push(
          pool
            .query<{ id: string; exposed_data_scope: string; status: string }>(
              `SELECT id, exposed_data_scope, status
               FROM uupdp_breach_incidents
               WHERE exposed_data_scope ILIKE $1 ESCAPE '\\' OR id::text ILIKE $1 ESCAPE '\\'
               ORDER BY detected_at DESC
               LIMIT $2`,
              [pattern, perGroup],
            )
            .then((res) => {
              for (const row of res.rows) {
                items.push({
                  id: `ops-breach:${row.id}`,
                  label: row.exposed_data_scope.slice(0, 60),
                  sublabel: row.status,
                  group: 'Breach Incidents',
                  value: row.id,
                });
              }
            }),
        );
      }

      await Promise.all(queries);
      return reply.code(200).send({ query: q, items });
    },
  );
}
