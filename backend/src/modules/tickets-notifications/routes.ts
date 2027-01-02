import {
  MAX_MEDIA_BYTES,
  accountNotificationsQuerySchema,
  accountTicketsQuerySchema,
  canonicalizeNotificationFilterToken,
  doctorNotificationsQuerySchema,
} from '@clinic-fourteens/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createMediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { pool } from '../../db/client.js';
import { sanitizeAndConvertToWebp } from '../../security/media.js';
import {
  loadSessionContext,
  sendUniformNotFound,
  setNoStoreHeaders,
  verifyRequestOriginAndCsrf,
  type AuthenticatedContext,
} from '../auth-identity/helpers.js';
import { getWibClock } from '../public-seo/helpers.js';
import {
  EVIDENCE_FILENAME_RE,
  MAX_TICKET_EVIDENCE_FILES,
  TICKET_CATEGORY_VALUES,
  TICKET_PROGRESS_STAGES,
  generateTicketRef,
  getCategoriesForRole,
  getTicketStageIndex,
  normalizeNotificationCategory,
  normalizeTicketCategory,
  normalizeTicketStatus,
  sanitizePlainText,
  sanitizeTargetUrl,
  toTicketAttachmentUrl,
} from './helpers.js';

const uuidSchema = z.string().uuid();
const STAFF_ROLES = new Set(['BASIC_ADMIN', 'ADMIN_MANAGER', 'DEVELOPER']);
const ESCALATION_ROLES = ['ADMIN_MANAGER', 'DEVELOPER'] as const;

const createTicketSchema = z
  .object({
    category: z.enum(TICKET_CATEGORY_VALUES),
    linkedRefId: z
      .string()
      .trim()
      .max(64)
      .regex(/^[A-Za-z0-9._:-]*$/, 'Reference ID contains invalid characters.')
      .optional(),
    subject: z.string().trim().min(5, 'Subject must be 5–120 characters.').max(120),
    description: z.string().trim().min(20, 'Description must be 20–2000 characters.').max(2000),
  })
  .strict();

const replyTicketSchema = z
  .object({
    body: z.string().trim().min(1, 'Reply message cannot be empty.').max(1500),
  })
  .strict();

const notifReadBodySchema = z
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

async function requireAuth(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedContext | null> {
  const ctx = await loadSessionContext(req);
  if (!ctx) {
    reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Authentication required.' });
    return null;
  }
  return ctx;
}

function checkCsrf(req: FastifyRequest, reply: FastifyReply): boolean {
  if (!verifyRequestOriginAndCsrf(req)) {
    reply.code(403).send({ error: 'FORBIDDEN', message: 'CSRF validation failed.' });
    return false;
  }
  return true;
}

interface ParsedMultipartResult {
  fields: Record<string, string>;
  files: Buffer[];
}

async function parseMultipartOrJson(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<ParsedMultipartResult | null> {
  if (!req.isMultipart()) {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === 'string') {
        fields[k] = v;
      } else if (v !== undefined && v !== null) {
        fields[k] = String(v);
      }
    }
    return { fields, files: [] };
  }

  const fields: Record<string, string> = {};
  const files: Buffer[] = [];
  try {
    const parts = req.parts({
      limits: {
        fileSize: MAX_MEDIA_BYTES,
        files: MAX_TICKET_EVIDENCE_FILES + 1,
      },
    });
    for await (const part of parts) {
      if (part.type === 'file') {
        if (files.length >= MAX_TICKET_EVIDENCE_FILES) {
          // Consume stream before returning 422
          part.file.resume();
          reply.code(422).send({
            error: 'VALIDATION_ERROR',
            message: `Maximum ${MAX_TICKET_EVIDENCE_FILES} evidence images allowed per message.`,
          });
          return null;
        }
        const buf = await part.toBuffer();
        if (part.file.truncated || buf.byteLength > MAX_MEDIA_BYTES) {
          reply.code(422).send({
            error: 'INVALID_MEDIA',
            message: 'Each evidence image must be 5 MB or smaller.',
          });
          return null;
        }
        if (buf.byteLength > 0) {
          files.push(buf);
        }
      } else {
        fields[part.fieldname] = typeof part.value === 'string' ? part.value : String(part.value ?? '');
      }
    }
  } catch (err) {
    const code = (err as { code?: string }).code ?? '';
    if (code === 'FST_FILES_LIMIT') {
      reply.code(422).send({
        error: 'VALIDATION_ERROR',
        message: `Maximum ${MAX_TICKET_EVIDENCE_FILES} evidence images allowed per message.`,
      });
      return null;
    }
    if (code === 'FST_REQ_FILE_TOO_LARGE') {
      reply.code(422).send({
        error: 'INVALID_MEDIA',
        message: 'Each evidence image must be 5 MB or smaller.',
      });
      return null;
    }
    reply.code(422).send({
      error: 'VALIDATION_ERROR',
      message: 'Could not parse uploaded form data.',
    });
    return null;
  }

  return { fields, files };
}

async function computeRoleUnreadSummary(userId: string, role: string) {
  const categories = getCategoriesForRole(role);
  const countsByCategory: Record<string, number> = {};
  for (const cat of categories) {
    countsByCategory[cat] = 0;
  }

  const rowsRes = await pool.query<{ category: string; cnt: number }>(
    `SELECT category, COUNT(*)::int AS cnt
     FROM notifications
     WHERE user_id = $1 AND read_at IS NULL
     GROUP BY category`,
    [userId],
  );

  let totalUnreadCount = 0;
  for (const row of rowsRes.rows) {
    const normalized = normalizeNotificationCategory(row.category, role);
    countsByCategory[normalized] = (countsByCategory[normalized] ?? 0) + row.cnt;
    totalUnreadCount += row.cnt;
  }

  return { categories, countsByCategory, totalUnreadCount };
}

export async function ticketsNotificationsRoutes(app: FastifyInstance) {
  const storage = createMediaStorageAdapter();

  // -------------------------------------------------------------------------
  // 1. List Own Support Tickets (FR-50, FR-51)
  // -------------------------------------------------------------------------
  app.get(
    '/api/tickets',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsed = accountTicketsQuerySchema.safeParse(req.query ?? {});
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid ticket filter parameters.',
        });
      }
      const { page, limit, pageSize: rawPageSize, status: statusList, category: categoryList } =
        parsed.data;
      const effectivePageSize = rawPageSize ?? limit;
      const offset = (page - 1) * effectivePageSize;

      const conditions = ['st.user_id = $1'];
      const values: unknown[] = [ctx.userId];

      if (statusList && statusList.length > 0) {
        const expandedStatuses = new Set<string>();
        for (const st of statusList) {
          expandedStatuses.add(st);
          if (st === 'IN_REVIEW') expandedStatuses.add('IN_PROGRESS');
          if (st === 'AWAITING_CUSTOMER') expandedStatuses.add('WAITING_USER');
        }
        values.push(Array.from(expandedStatuses));
        conditions.push(`st.status::text = ANY($${values.length}::text[])`);
      }

      if (categoryList && categoryList.length > 0) {
        const expandedCats = new Set<string>();
        for (const cat of categoryList) {
          expandedCats.add(cat);
          if (cat === 'ORDER_DELIVERY') expandedCats.add('ORDER_FULFILLMENT');
          if (cat === 'PAID_CHAT_APPOINTMENT_ISSUE') {
            expandedCats.add('LIVE_CHAT_CLINICAL');
            expandedCats.add('APPOINTMENT');
          }
          if (cat === 'OBAT_KERAS_KYC') expandedCats.add('E_PRESCRIPTION_KYC');
          if (cat === 'OTHER') expandedCats.add('GENERAL');
        }
        values.push(Array.from(expandedCats));
        conditions.push(`st.category::text = ANY($${values.length}::text[])`);
      }

      const whereSql = conditions.join(' AND ');
      const [countRes, listRes] = await Promise.all([
        pool.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM support_tickets st WHERE ${whereSql}`,
          values,
        ),
        pool.query<{
          id: string;
          ticket_ref: string;
          category: string;
          priority: string;
          status: string;
          linked_ref_id: string | null;
          subject: string;
          sla_due_at: string | Date | null;
          created_at: string | Date;
          updated_at: string | Date;
          reply_count: number;
        }>(
          `SELECT st.id, st.ticket_ref, st.category::text, st.priority::text, st.status::text,
                  st.linked_ref_id, st.subject, st.sla_due_at, st.created_at, st.updated_at,
                  (
                    SELECT COUNT(*)::int
                    FROM support_ticket_messages stm
                    WHERE stm.ticket_id = st.id AND stm.is_internal = false
                  ) AS reply_count
           FROM support_tickets st
           WHERE ${whereSql}
           ORDER BY st.created_at DESC, st.id DESC
           LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, effectivePageSize, offset],
        ),
      ]);

      const total = countRes.rows[0]?.cnt ?? 0;
      const totalPages = Math.max(1, Math.ceil(total / effectivePageSize));
      return reply.code(200).send({
        page,
        limit: effectivePageSize,
        pageSize: effectivePageSize,
        total,
        totalPages,
        pagination: { page, pageSize: effectivePageSize, total, totalPages },
        items: listRes.rows.map((r) => {
          const status = normalizeTicketStatus(r.status);
          return {
            id: r.id,
            ticketRef: r.ticket_ref,
            category: normalizeTicketCategory(r.category),
            priority: r.priority,
            status,
            stageIndex: getTicketStageIndex(status),
            linkedRefId: r.linked_ref_id,
            subject: r.subject,
            slaDueAt: r.sla_due_at ? new Date(r.sla_due_at).toISOString() : null,
            replyCount: r.reply_count,
            createdAt: new Date(r.created_at).toISOString(),
            createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
            updatedAt: new Date(r.updated_at).toISOString(),
          };
        }),
      });
    },
  );

  // -------------------------------------------------------------------------
  // 2. Create Support Ticket + Optional 0..3 .webp Evidence (FR-50)
  // -------------------------------------------------------------------------
  app.post(
    '/api/tickets',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsedMultipart = await parseMultipartOrJson(req, reply);
      if (!parsedMultipart) return;

      const parsedBody = createTicketSchema.safeParse({
        category: parsedMultipart.fields.category,
        linkedRefId: parsedMultipart.fields.linkedRefId || undefined,
        subject: parsedMultipart.fields.subject,
        description: parsedMultipart.fields.description,
      });
      if (!parsedBody.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsedBody.error.issues[0]?.message ?? 'Invalid support ticket details.',
        });
      }

      // Process 0..3 evidence images through strict sharp .webp pipeline before DB tx
      const storedKeys: string[] = [];
      try {
        for (const rawBuf of parsedMultipart.files) {
          const webpBuf = await sanitizeAndConvertToWebp(rawBuf);
          const key = storage.generateTicketEvidenceKey();
          await storage.putObject(key, webpBuf);
          storedKeys.push(key);
        }
      } catch (err) {
        for (const key of storedKeys) {
          await storage.deleteObject(key);
        }
        const message =
          err instanceof Error && err.message.includes('INVALID_MEDIA')
            ? 'Invalid evidence image. Upload PNG, JPEG, or WebP files only (SVG/HTML blocked).'
            : 'Evidence image could not be processed.';
        return reply.code(422).send({ error: 'INVALID_MEDIA', message });
      }

      const category = parsedBody.data.category;
      const isUuPdp = category === 'PRIVACY_DATA_RIGHTS_UUPDP';
      const cleanSubject = sanitizePlainText(parsedBody.data.subject);
      const cleanDescription = sanitizePlainText(parsedBody.data.description);
      const linkedRefId = parsedBody.data.linkedRefId ? parsedBody.data.linkedRefId.trim() : null;
      const ticketRef = generateTicketRef();

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const insertTicket = await client.query<{
          id: string;
          ticket_ref: string;
          category: string;
          priority: string;
          status: string;
          linked_ref_id: string | null;
          subject: string;
          sla_due_at: string | Date | null;
          created_at: string | Date;
        }>(
          `INSERT INTO support_tickets (
             ticket_ref, user_id, category, priority, status, linked_ref_id, subject, sla_due_at
           )
           VALUES (
             $1, $2, $3::ticket_cat_enum, 'NORMAL'::ticket_prio_enum, 'OPEN'::ticket_status_enum,
             $4, $5,
             CASE WHEN $6::boolean THEN now() + INTERVAL '72 hours' ELSE NULL END
           )
           RETURNING id, ticket_ref, category::text, priority::text, status::text,
                     linked_ref_id, subject, sla_due_at, created_at`,
          [ticketRef, ctx.userId, category, linkedRefId, cleanSubject, isUuPdp],
        );

        const ticket = insertTicket.rows[0]!;

        await client.query(
          `INSERT INTO support_ticket_messages (ticket_id, sender_id, body, attachment_webp_keys, is_internal)
           VALUES ($1, $2, $3, $4::jsonb, false)`,
          [ticket.id, ctx.userId, cleanDescription, JSON.stringify(storedKeys)],
        );

        await client.query(
          `INSERT INTO support_tickets_audit (
             actor_id, actor_role, entity_id, action, status, after_state, metadata
           )
           VALUES ($1, $2, $3, 'TICKET_CREATED', 'SUCCESS', $4::jsonb, $5::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            ticket.id,
            JSON.stringify({
              ticketRef: ticket.ticket_ref,
              category,
              status: 'OPEN',
              priority: 'NORMAL',
              slaDueAt: ticket.sla_due_at ? new Date(ticket.sla_due_at).toISOString() : null,
            }),
            JSON.stringify({
              attachmentCount: storedKeys.length,
              linkedRefId,
              isUuPdpPrivacyRights: isUuPdp,
            }),
          ],
        );

        if (isUuPdp) {
          const staffRes = await client.query<{ id: string }>(
            `SELECT id FROM users
             WHERE role::text = ANY($1::text[]) AND status = 'ACTIVE'`,
            [ESCALATION_ROLES],
          );
          for (const staff of staffRes.rows) {
            await client.query(
              `INSERT INTO notifications (user_id, category, title, body, target_url)
               VALUES ($1, 'Tickets', $2, $3, NULL)`,
              [
                staff.id,
                'UU PDP Privacy/Data Rights Ticket (3x24h SLA)',
                `Ticket ${ticket.ticket_ref} requires response within 72 hours (UU PDP Pasal 40-41).`,
              ],
            );
          }
        }

        await client.query('COMMIT');

        return reply.code(201).send({
          id: ticket.id,
          ticketRef: ticket.ticket_ref,
          category: normalizeTicketCategory(ticket.category),
          priority: ticket.priority,
          status: normalizeTicketStatus(ticket.status),
          stageIndex: 0,
          stages: TICKET_PROGRESS_STAGES,
          linkedRefId: ticket.linked_ref_id,
          subject: ticket.subject,
          slaDueAt: ticket.sla_due_at ? new Date(ticket.sla_due_at).toISOString() : null,
          attachmentUrls: storedKeys
            .map((k) => toTicketAttachmentUrl(ticket.id, k))
            .filter((u): u is string => Boolean(u)),
          createdAt: new Date(ticket.created_at).toISOString(),
          createdAtWib: getWibClock(new Date(ticket.created_at)).timestampLabel,
        });
      } catch (err) {
        await client.query('ROLLBACK');
        for (const key of storedKeys) {
          await storage.deleteObject(key);
        }
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // -------------------------------------------------------------------------
  // 3. Get Own Support Ticket Detail (Uniform 404, never leaks is_internal)
  // -------------------------------------------------------------------------
  app.get(
    '/api/tickets/:id',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const ticketRes = await pool.query<{
        id: string;
        ticket_ref: string;
        user_id: string;
        category: string;
        priority: string;
        status: string;
        linked_ref_id: string | null;
        subject: string;
        sla_due_at: string | Date | null;
        created_at: string | Date;
        updated_at: string | Date;
      }>(
        `SELECT id, ticket_ref, user_id, category::text, priority::text, status::text,
                linked_ref_id, subject, sla_due_at, created_at, updated_at
         FROM support_tickets
         WHERE id = $1 AND user_id = $2
         LIMIT 1`,
        [parsedId.data, ctx.userId],
      );

      const ticket = ticketRes.rows[0];
      if (!ticket) return sendUniformNotFound(reply);

      // Strictly filter is_internal = false so internal staff notes never leak
      const msgRes = await pool.query<{
        id: string;
        sender_id: string;
        sender_name: string;
        sender_role: string;
        body: string;
        attachment_webp_keys: string[] | null;
        created_at: string | Date;
      }>(
        `SELECT m.id, m.sender_id, u.full_name AS sender_name, u.role::text AS sender_role,
                m.body, m.attachment_webp_keys, m.created_at
         FROM support_ticket_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.ticket_id = $1 AND m.is_internal = false
         ORDER BY m.created_at ASC, m.id ASC`,
        [ticket.id],
      );

      const normalizedStatus = normalizeTicketStatus(ticket.status);
      return reply.code(200).send({
        id: ticket.id,
        ticketRef: ticket.ticket_ref,
        category: normalizeTicketCategory(ticket.category),
        priority: ticket.priority,
        status: normalizedStatus,
        stageIndex: getTicketStageIndex(normalizedStatus),
        stages: TICKET_PROGRESS_STAGES,
        linkedRefId: ticket.linked_ref_id,
        subject: ticket.subject,
        slaDueAt: ticket.sla_due_at ? new Date(ticket.sla_due_at).toISOString() : null,
        createdAt: new Date(ticket.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(ticket.created_at)).timestampLabel,
        updatedAt: new Date(ticket.updated_at).toISOString(),
        updatedAtWib: getWibClock(new Date(ticket.updated_at)).timestampLabel,
        replies: msgRes.rows.map((m) => {
          const isStaffReply = STAFF_ROLES.has(m.sender_role);
          const keys = Array.isArray(m.attachment_webp_keys) ? m.attachment_webp_keys : [];
          return {
            id: m.id,
            senderRole: isStaffReply ? 'SUPPORT' : 'CUSTOMER',
            senderLabel: isStaffReply ? 'Clinic Fourteens Support' : m.sender_name,
            body: m.body,
            attachmentUrls: keys
              .map((k) => toTicketAttachmentUrl(ticket.id, k))
              .filter((u): u is string => Boolean(u)),
            createdAt: new Date(m.created_at).toISOString(),
            createdAtWib: getWibClock(new Date(m.created_at)).timestampLabel,
          };
        }),
      });
    },
  );

  // -------------------------------------------------------------------------
  // 4. Post Customer Reply (Auto AWAITING_CUSTOMER -> IN_REVIEW, 409 CLOSED)
  // -------------------------------------------------------------------------
  app.post(
    '/api/tickets/:id/replies',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsedId = uuidSchema.safeParse((req.params as { id?: string }).id);
      if (!parsedId.success) return sendUniformNotFound(reply);

      const parsedMultipart = await parseMultipartOrJson(req, reply);
      if (!parsedMultipart) return;

      const parsedBody = replyTicketSchema.safeParse({
        body: parsedMultipart.fields.body,
      });
      if (!parsedBody.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsedBody.error.issues[0]?.message ?? 'Invalid reply message.',
        });
      }

      const storedKeys: string[] = [];
      try {
        for (const rawBuf of parsedMultipart.files) {
          const webpBuf = await sanitizeAndConvertToWebp(rawBuf);
          const key = storage.generateTicketEvidenceKey();
          await storage.putObject(key, webpBuf);
          storedKeys.push(key);
        }
      } catch (err) {
        for (const key of storedKeys) {
          await storage.deleteObject(key);
        }
        const message =
          err instanceof Error && err.message.includes('INVALID_MEDIA')
            ? 'Invalid evidence image. Upload PNG, JPEG, or WebP files only (SVG/HTML blocked).'
            : 'Evidence image could not be processed.';
        return reply.code(422).send({ error: 'INVALID_MEDIA', message });
      }

      const cleanBody = sanitizePlainText(parsedBody.data.body);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const ticketRes = await client.query<{
          id: string;
          ticket_ref: string;
          user_id: string;
          status: string;
          category: string;
        }>(
          `SELECT id, ticket_ref, user_id, status::text, category::text
           FROM support_tickets
           WHERE id = $1 AND user_id = $2
           FOR UPDATE`,
          [parsedId.data, ctx.userId],
        );

        const ticket = ticketRes.rows[0];
        if (!ticket) {
          await client.query('ROLLBACK');
          for (const key of storedKeys) await storage.deleteObject(key);
          return sendUniformNotFound(reply);
        }

        const currentStatus = normalizeTicketStatus(ticket.status);
        if (currentStatus === 'CLOSED') {
          await client.query('ROLLBACK');
          for (const key of storedKeys) await storage.deleteObject(key);
          return reply.code(409).send({
            error: 'CONFLICT',
            message: 'This support ticket is closed and cannot receive new replies.',
          });
        }

        const msgInsert = await client.query<{
          id: string;
          body: string;
          created_at: string | Date;
        }>(
          `INSERT INTO support_ticket_messages (ticket_id, sender_id, body, attachment_webp_keys, is_internal)
           VALUES ($1, $2, $3, $4::jsonb, false)
           RETURNING id, body, created_at`,
          [ticket.id, ctx.userId, cleanBody, JSON.stringify(storedKeys)],
        );

        const reopenedToReview = currentStatus === 'AWAITING_CUSTOMER';
        const nextStatus = reopenedToReview ? 'IN_REVIEW' : currentStatus;

        await client.query(
          `UPDATE support_tickets
           SET status = $2::ticket_status_enum, updated_at = now()
           WHERE id = $1`,
          [ticket.id, nextStatus],
        );

        await client.query(
          `INSERT INTO support_tickets_audit (
             actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata
           )
           VALUES ($1, $2, $3, $4, 'SUCCESS', $5::jsonb, $6::jsonb, $7::jsonb)`,
          [
            ctx.userId,
            ctx.role,
            ticket.id,
            reopenedToReview ? 'CUSTOMER_REPLIED_REOPENED_REVIEW' : 'CUSTOMER_REPLIED',
            JSON.stringify({ status: currentStatus }),
            JSON.stringify({ status: nextStatus }),
            JSON.stringify({
              ticketRef: ticket.ticket_ref,
              messageId: msgInsert.rows[0]!.id,
              attachmentCount: storedKeys.length,
            }),
          ],
        );

        if (reopenedToReview) {
          const staffRes = await client.query<{ id: string }>(
            `SELECT id FROM users
             WHERE role::text = ANY($1::text[]) AND status = 'ACTIVE'`,
            [ticket.category === 'PRIVACY_DATA_RIGHTS_UUPDP' ? ESCALATION_ROLES : ['ADMIN_MANAGER', 'DEVELOPER', 'BASIC_ADMIN']],
          );
          for (const staff of staffRes.rows) {
            await client.query(
              `INSERT INTO notifications (user_id, category, title, body, target_url)
               VALUES ($1, 'Tickets', $2, $3, NULL)`,
              [
                staff.id,
                `Customer replied on ${ticket.ticket_ref}`,
                `Ticket ${ticket.ticket_ref} moved back to In Review after customer reply.`,
              ],
            );
          }
        }

        await client.query('COMMIT');

        const created = msgInsert.rows[0]!;
        const senderRes = await pool.query<{ full_name: string }>(
          `SELECT full_name FROM users WHERE id = $1 LIMIT 1`,
          [ctx.userId],
        );
        return reply.code(201).send({
          ticketId: ticket.id,
          status: nextStatus,
          stageIndex: getTicketStageIndex(nextStatus),
          reply: {
            id: created.id,
            senderRole: 'CUSTOMER',
            senderLabel: senderRes.rows[0]?.full_name ?? 'Customer',
            body: created.body,
            attachmentUrls: storedKeys
              .map((k) => toTicketAttachmentUrl(ticket.id, k))
              .filter((u): u is string => Boolean(u)),
            createdAt: new Date(created.created_at).toISOString(),
            createdAtWib: getWibClock(new Date(created.created_at)).timestampLabel,
          },
        });
      } catch (err) {
        await client.query('ROLLBACK');
        for (const key of storedKeys) {
          await storage.deleteObject(key);
        }
        throw err;
      } finally {
        client.release();
      }
    },
  );

  // -------------------------------------------------------------------------
  // 5. Stream Authorized Ticket Evidence .webp (Owner OR Staff, Uniform 404)
  // -------------------------------------------------------------------------
  app.get(
    '/api/tickets/:id/attachments/:key',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Referrer-Policy', 'no-referrer');

      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const params = req.params as { id?: string; key?: string };
      const parsedId = uuidSchema.safeParse(params.id);
      const rawKey = params.key ?? '';
      if (!parsedId.success || !EVIDENCE_FILENAME_RE.test(rawKey)) {
        return sendUniformNotFound(reply);
      }

      const storageKey = `tickets/${rawKey}`;
      const isStaff = STAFF_ROLES.has(ctx.role);

      // Verify ownership (or staff role) AND that this key actually belongs to this ticket
      const checkRes = await pool.query<{ id: string }>(
        `SELECT m.id
         FROM support_ticket_messages m
         JOIN support_tickets t ON t.id = m.ticket_id
         WHERE t.id = $1
           AND ($2::boolean OR t.user_id = $3)
           AND ($2::boolean OR m.is_internal = false)
           AND m.attachment_webp_keys ? $4
         LIMIT 1`,
        [parsedId.data, isStaff, ctx.userId, storageKey],
      );
      if (!checkRes.rows[0]) {
        return sendUniformNotFound(reply);
      }

      const data = await storage.getObject(storageKey);
      if (!data) {
        return sendUniformNotFound(reply);
      }

      reply.header('Content-Type', 'image/webp');
      return reply.code(200).send(data);
    },
  );

  // -------------------------------------------------------------------------
  // 6. Categorized Notifications Feed (FR-52, FR-54, backward compatible)
  // -------------------------------------------------------------------------
  app.get(
    '/api/notifications',
    { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsed = accountNotificationsQuerySchema.safeParse(req.query ?? {});
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid notification filters.',
        });
      }
      const { page, limit, pageSize: rawPageSize, unreadOnly, category: rawCategories } =
        parsed.data;
      const effectivePageSize = rawPageSize ?? limit;
      const roleCategories = new Set(getCategoriesForRole(ctx.role));
      let requestedCategories: Set<string> | null = null;
      if (rawCategories && rawCategories.length > 0) {
        requestedCategories = new Set<string>();
        for (const token of rawCategories) {
          const canonical = canonicalizeNotificationFilterToken(token);
          if (!canonical || !roleCategories.has(canonical)) {
            return reply.code(422).send({
              error: 'VALIDATION_ERROR',
              message: `Invalid notification category: ${token}`,
            });
          }
          requestedCategories.add(canonical);
        }
      }

      const [summary, rawRes] = await Promise.all([
        computeRoleUnreadSummary(ctx.userId, ctx.role),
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
           WHERE user_id = $1
             ${unreadOnly ? 'AND read_at IS NULL' : ''}
           ORDER BY created_at DESC, id DESC
           LIMIT 500`,
          [ctx.userId],
        ),
      ]);

      const normalizedItems = rawRes.rows.map((r) => ({
        id: r.id,
        category: normalizeNotificationCategory(r.category, ctx.role),
        title: r.title,
        body: r.body,
        targetUrl: sanitizeTargetUrl(r.target_url),
        readAt: r.read_at ? new Date(r.read_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
        createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
      }));

      const filtered = requestedCategories
        ? normalizedItems.filter((item) => requestedCategories.has(item.category))
        : normalizedItems;

      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / effectivePageSize));
      const offset = (page - 1) * effectivePageSize;
      const pageItems = filtered.slice(offset, offset + effectivePageSize);

      return reply.code(200).send({
        page,
        limit: effectivePageSize,
        pageSize: effectivePageSize,
        total,
        totalPages,
        pagination: { page, pageSize: effectivePageSize, total, totalPages },
        unreadCount: summary.totalUnreadCount,
        totalUnreadCount: summary.totalUnreadCount,
        categories: summary.categories,
        countsByCategory: summary.countsByCategory,
        items: pageItems,
      });
    },
  );

  // -------------------------------------------------------------------------
  // 6b. Doctor Notifications — Multi-Select Categories + SQL Pagination ([ITEM-34])
  // -------------------------------------------------------------------------
  app.get(
    '/api/doctor/notifications',
    { config: { rateLimit: { max: 180, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;
      if (ctx.role !== 'DOCTOR') {
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Doctor notifications are restricted to licensed clinicians.',
        });
      }

      const parsed = doctorNotificationsQuerySchema.safeParse(req.query ?? {});
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid notification filters.',
        });
      }

      const { page, pageSize: rawPageSize, limit, unreadOnly } = parsed.data;
      const effectivePageSize = limit ?? rawPageSize;
      const selectedCategories = Array.from(
        new Set([...(parsed.data.categories ?? []), ...(parsed.data.category ?? [])]),
      );

      const categoryExpr = `CASE
        WHEN lower(replace(replace(btrim(category), '_', ' '), '-', ' ')) = 'live chat' THEN 'Live Chat'
        WHEN lower(replace(replace(btrim(category), '_', ' '), '-', ' ')) IN ('appointments', 'appointment') THEN 'Appointments'
        ELSE 'System'
      END`;

      const conditions: string[] = ['user_id = $1'];
      const values: unknown[] = [ctx.userId];
      if (unreadOnly) {
        conditions.push('read_at IS NULL');
      }
      if (selectedCategories.length > 0) {
        values.push(selectedCategories);
        conditions.push(`${categoryExpr} = ANY($${values.length}::text[])`);
      }

      const whereSql = conditions.join(' AND ');
      const offset = (page - 1) * effectivePageSize;

      const [summary, countRes, listRes] = await Promise.all([
        computeRoleUnreadSummary(ctx.userId, ctx.role),
        pool.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM notifications WHERE ${whereSql}`,
          values,
        ),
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
           WHERE ${whereSql}
           ORDER BY created_at DESC, id DESC
           LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, effectivePageSize, offset],
        ),
      ]);

      const total = countRes.rows[0]?.cnt ?? 0;
      const totalPages = Math.max(1, Math.ceil(total / effectivePageSize));

      return reply.code(200).send({
        page,
        limit: effectivePageSize,
        pageSize: effectivePageSize,
        total,
        totalPages,
        pagination: { page, pageSize: effectivePageSize, total, totalPages },
        unreadCount: summary.totalUnreadCount,
        totalUnreadCount: summary.totalUnreadCount,
        categories: summary.categories,
        countsByCategory: summary.countsByCategory,
        items: listRes.rows.map((r) => ({
          id: r.id,
          category: normalizeNotificationCategory(r.category, ctx.role),
          title: r.title,
          body: r.body,
          targetUrl: sanitizeTargetUrl(r.target_url),
          readAt: r.read_at ? new Date(r.read_at).toISOString() : null,
          createdAt: new Date(r.created_at).toISOString(),
          createdAtWib: getWibClock(new Date(r.created_at)).timestampLabel,
        })),
      });
    },
  );

  // -------------------------------------------------------------------------
  // 7. Mark Notifications Read (Single ID 404 cross-user, Category, or All)
  // -------------------------------------------------------------------------
  app.patch(
    '/api/notifications/read',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      setNoStoreHeaders(reply);
      if (!checkCsrf(req, reply)) return;
      const ctx = await requireAuth(req, reply);
      if (!ctx) return;

      const parsed = notifReadBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(422).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid notification read request.',
        });
      }

      if (parsed.data.notificationId) {
        const res = await pool.query(
          `UPDATE notifications
           SET read_at = COALESCE(read_at, now())
           WHERE id = $1 AND user_id = $2
           RETURNING id`,
          [parsed.data.notificationId, ctx.userId],
        );
        if (res.rowCount === 0) {
          return sendUniformNotFound(reply);
        }
      } else if (parsed.data.category) {
        const targetCanonical = normalizeNotificationCategory(parsed.data.category, ctx.role);
        // Fetch unread notification IDs for this user and match by normalized canonical bucket
        const unreadRes = await pool.query<{ id: string; category: string }>(
          `SELECT id, category FROM notifications WHERE user_id = $1 AND read_at IS NULL`,
          [ctx.userId],
        );
        const idsToMark = unreadRes.rows
          .filter((r) => normalizeNotificationCategory(r.category, ctx.role) === targetCanonical)
          .map((r) => r.id);
        if (idsToMark.length > 0) {
          await pool.query(
            `UPDATE notifications SET read_at = now()
             WHERE user_id = $1 AND id = ANY($2::uuid[]) AND read_at IS NULL`,
            [ctx.userId, idsToMark],
          );
        }
      } else if (parsed.data.markAll) {
        await pool.query(
          `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`,
          [ctx.userId],
        );
      }

      const summary = await computeRoleUnreadSummary(ctx.userId, ctx.role);
      return reply.code(200).send({
        unreadCount: summary.totalUnreadCount,
        totalUnreadCount: summary.totalUnreadCount,
        categories: summary.categories,
        countsByCategory: summary.countsByCategory,
      });
    },
  );
}
