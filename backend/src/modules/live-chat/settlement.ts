import type { PaymentMethod } from '@clinic-fourteens/shared';
import type { PoolClient } from 'pg';
import { sweepSingleChatInTx } from '../../jobs/expiry-sweeps.js';
import {
  ACTIVE_CHAT_CAP_STATUSES,
  MAX_ACTIVE_CHATS_PER_DOCTOR,
  publishChatEvent,
} from './helpers.js';

export type LiveChatSettlementOutcome =
  | { kind: 'SETTLED'; sessionId: string; sessionRef: string; sessionStatus: string }
  | { kind: 'RECONCILIATION_ALERT'; sessionId: string; sessionRef: string; sessionStatus: string }
  | { kind: 'ALREADY_PAID'; sessionId: string; sessionRef: string }
  | { kind: 'DOCTOR_BUSY'; sessionId: string; sessionRef: string; message: string }
  | { kind: 'NOT_SETTLEABLE'; status: string; message: string };

export function formatSessionRef(sessionId: string): string {
  return `CHAT-${sessionId.slice(0, 8).toUpperCase()}`;
}

/**
 * Shared ACID settlement helper for LIVE_CHAT payments, used by both
 * POST /api/payments/:paymentId/confirm and HMAC-verified POST /api/webhooks/payments.
 *
 * Deadlock-safe lock order:
 *   1) Peek payment -> session doctor_id (no lock)
 *   2) Lock doctor_profiles FOR UPDATE (matches POST /api/chats/initiate)
 *   3) Lock payment_transactions FOR UPDATE
 *   4) Lock consultation_sessions FOR UPDATE
 */
export async function settleLiveChatPaymentInTx(
  client: PoolClient,
  params: {
    paymentTxId: string;
    actorId: string | null;
    actorRole: string;
    providerEventId?: string;
    source: 'USER_CONFIRM' | 'WEBHOOK';
    now?: Date;
  },
): Promise<LiveChatSettlementOutcome> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  // 1. Peek target session & doctor_id to establish consistent lock order
  const peekRes = await client.query<{
    target_type: string;
    target_id: string;
    doctor_id: string | null;
  }>(
    `SELECT pt.target_type, pt.target_id, cs.doctor_id
     FROM payment_transactions pt
     LEFT JOIN consultation_sessions cs ON cs.id = pt.target_id
     WHERE pt.id = $1
     LIMIT 1`,
    [params.paymentTxId],
  );
  const peek = peekRes.rows[0];
  if (!peek || peek.target_type !== 'LIVE_CHAT' || !peek.doctor_id) {
    return { kind: 'NOT_SETTLEABLE', status: 'NOT_FOUND', message: 'Live chat payment not found.' };
  }

  // 2. Lock doctor_profiles FIRST to serialize concurrent 5/5 Busy cap checks across initiate + confirm
  await client.query(`SELECT user_id FROM doctor_profiles WHERE user_id = $1 FOR UPDATE`, [
    peek.doctor_id,
  ]);

  // 3. Lock payment_transactions
  const payRes = await client.query<{
    id: string;
    target_type: string;
    target_id: string;
    user_id: string;
    method: PaymentMethod;
    amount_idr: string;
    status: string;
    provider_event_id: string | null;
  }>(
    `SELECT id, target_type, target_id, user_id, method, amount_idr::text, status, provider_event_id
     FROM payment_transactions
     WHERE id = $1
     FOR UPDATE`,
    [params.paymentTxId],
  );
  const pay = payRes.rows[0];
  if (!pay || pay.target_type !== 'LIVE_CHAT') {
    return { kind: 'NOT_SETTLEABLE', status: 'NOT_FOUND', message: 'Live chat payment not found.' };
  }

  // 4. Lock consultation_sessions
  const sessRes = await client.query<{
    id: string;
    patient_id: string;
    doctor_id: string;
    consultation_type: string;
    fee_idr: string;
    status: string;
    created_at: string | Date;
    consult_end_at: string | Date | null;
    doctor_closed_at: string | Date | null;
    patient_closed_at: string | Date | null;
    has_e_prescription: boolean;
  }>(
    `SELECT id, patient_id, doctor_id, consultation_type, fee_idr::text, status,
            created_at, consult_end_at, doctor_closed_at, patient_closed_at, has_e_prescription
     FROM consultation_sessions
     WHERE id = $1
     FOR UPDATE`,
    [pay.target_id],
  );
  const session = sessRes.rows[0];
  if (!session) {
    return { kind: 'NOT_SETTLEABLE', status: 'NOT_FOUND', message: 'Live chat session not found.' };
  }
  const sessionRef = formatSessionRef(session.id);

  // Lazy-on-read expiry evaluation before settling on user confirm
  if (params.source === 'USER_CONFIRM' && session.status === 'PENDING_PAYMENT') {
    const swept = await sweepSingleChatInTx(client, session, now);
    if (swept.changed) {
      session.status = swept.nextStatus;
    }
  }

  if (
    pay.status === 'PAID' ||
    [
      'WAITING_DOCTOR',
      'ACTIVE',
      'WRAP_UP',
      'DOCTOR_CLOSE_PENDING',
      'PATIENT_CLOSE_PENDING',
      'CLOSED_DUAL',
      'CLOSED_AUTO_24H',
    ].includes(session.status)
  ) {
    return { kind: 'ALREADY_PAID', sessionId: session.id, sessionRef };
  }

  // Late verified webhook after unpaid expiry/cancel/failure
  if (
    session.status === 'EXPIRED_UNPAID' ||
    session.status === 'CANCELLED_UNPAID' ||
    session.status === 'PAYMENT_FAILED'
  ) {
    if (params.source === 'WEBHOOK') {
      if (params.providerEventId && !pay.provider_event_id) {
        await client.query(`UPDATE payment_transactions SET provider_event_id = $2 WHERE id = $1`, [
          pay.id,
          params.providerEventId,
        ]);
      }
      await client.query(
        `INSERT INTO payment_reconciliation_alerts (payment_tx_id, target_type, target_id, reason, status)
         VALUES ($1, 'LIVE_CHAT', $2, $3, 'OPEN')`,
        [
          pay.id,
          session.id,
          `Verified live chat payment callback arrived when session was ${session.status}`,
        ],
      );
      await client.query(
        `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'LATE_CHAT_PAYMENT_RECONCILIATION_ALERT', 'CONFLICT', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          params.actorId,
          params.actorRole,
          session.id,
          JSON.stringify({ sessionStatus: session.status, paymentStatus: pay.status }),
          JSON.stringify({ alertCreated: true }),
          JSON.stringify({
            sessionRef,
            paymentTxId: pay.id,
            providerEventId: params.providerEventId ?? null,
            hasEPrescription: session.has_e_prescription,
          }),
        ],
      );
      const staffRes = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE role IN ('ADMIN_MANAGER', 'DEVELOPER') AND status = 'ACTIVE'`,
      );
      for (const staff of staffRes.rows) {
        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'RECONCILIATION', $2, $3, $4)`,
          [
            staff.id,
            'Late Live Chat Payment Alert',
            `Verified payment arrived for ${sessionRef} after status became ${session.status}. Review manually.`,
            null,
          ],
        );
      }
      return {
        kind: 'RECONCILIATION_ALERT',
        sessionId: session.id,
        sessionRef,
        sessionStatus: session.status,
      };
    }

    return {
      kind: 'NOT_SETTLEABLE',
      status: session.status,
      message: `This consultation is no longer awaiting payment (${session.status}).`,
    };
  }

  if (session.status !== 'PENDING_PAYMENT') {
    return {
      kind: 'NOT_SETTLEABLE',
      status: session.status,
      message: `Consultation cannot be paid in status ${session.status}.`,
    };
  }

  // Re-evaluate 5/5 active chat cap under doctor_profiles FOR UPDATE lock
  const countRes = await client.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt
     FROM consultation_sessions
     WHERE doctor_id = $1 AND status = ANY($2::chat_status_enum[])`,
    [session.doctor_id, [...ACTIVE_CHAT_CAP_STATUSES]],
  );
  const activeCount = countRes.rows[0]?.cnt ?? 0;

  if (activeCount >= MAX_ACTIVE_CHATS_PER_DOCTOR) {
    if (params.source === 'WEBHOOK') {
      if (params.providerEventId && !pay.provider_event_id) {
        await client.query(`UPDATE payment_transactions SET provider_event_id = $2 WHERE id = $1`, [
          pay.id,
          params.providerEventId,
        ]);
      }
      await client.query(
        `INSERT INTO payment_reconciliation_alerts (payment_tx_id, target_type, target_id, reason, status)
         VALUES ($1, 'LIVE_CHAT', $2, $3, 'OPEN')`,
        [
          pay.id,
          session.id,
          'Verified live chat payment arrived after doctor reached 5/5 active chat capacity',
        ],
      );
      await client.query(
        `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
         VALUES ($1, $2, $3, 'CHAT_PAYMENT_BUSY_RECONCILIATION', 'CONFLICT', $4::jsonb, $5::jsonb, $6::jsonb)`,
        [
          params.actorId,
          params.actorRole,
          session.id,
          JSON.stringify({ status: session.status }),
          JSON.stringify({ alertCreated: true, activeCount }),
          JSON.stringify({ sessionRef, paymentTxId: pay.id, hasEPrescription: session.has_e_prescription }),
        ],
      );
      const staffRes = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE role IN ('ADMIN_MANAGER', 'DEVELOPER') AND status = 'ACTIVE'`,
      );
      for (const staff of staffRes.rows) {
        await client.query(
          `INSERT INTO notifications (user_id, category, title, body, target_url)
           VALUES ($1, 'RECONCILIATION', $2, $3, $4)`,
          [
            staff.id,
            'Live Chat Capacity Alert',
            `Verified payment arrived for ${sessionRef} while doctor was at 5/5 Busy cap. Review manually.`,
            null,
          ],
        );
      }
      return {
        kind: 'RECONCILIATION_ALERT',
        sessionId: session.id,
        sessionRef,
        sessionStatus: session.status,
      };
    }

    // Fail-closed on user confirm with zero charge
    await client.query(`UPDATE payment_transactions SET status = 'FAILED' WHERE id = $1`, [pay.id]);
    await client.query(
      `UPDATE consultation_sessions SET status = 'PAYMENT_FAILED', updated_at = now() WHERE id = $1`,
      [session.id],
    );
    await client.query(
      `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
       VALUES ($1, $2, $3, 'CHAT_PAYMENT_BLOCKED_BUSY', 'CONFLICT', $4::jsonb, $5::jsonb, $6::jsonb)`,
      [
        params.actorId,
        params.actorRole,
        session.id,
        JSON.stringify({ status: session.status, paymentStatus: pay.status }),
        JSON.stringify({ status: 'PAYMENT_FAILED', paymentStatus: 'FAILED', activeCount }),
        JSON.stringify({ sessionRef, paymentTxId: pay.id, hasEPrescription: session.has_e_prescription }),
      ],
    );
    return {
      kind: 'DOCTOR_BUSY',
      sessionId: session.id,
      sessionRef,
      message: 'Doctor is currently busy (5/5 active chats). No charge was made.',
    };
  }

  // Transition payment -> PAID and session -> WAITING_DOCTOR
  await client.query(
    `UPDATE payment_transactions
     SET status = 'PAID',
         paid_at = $2::timestamptz,
         provider_event_id = COALESCE($3, provider_event_id)
     WHERE id = $1`,
    [pay.id, nowIso, params.providerEventId ?? null],
  );
  await client.query(
    `UPDATE consultation_sessions
     SET status = 'WAITING_DOCTOR', updated_at = now()
     WHERE id = $1`,
    [session.id],
  );

  await client.query(
    `INSERT INTO live_chat_audit (actor_id, actor_role, entity_id, action, status, before_state, after_state, metadata)
     VALUES ($1, $2, $3, 'CHAT_PAID_WAITING_DOCTOR', 'SUCCESS', $4::jsonb, $5::jsonb, $6::jsonb)`,
    [
      params.actorId,
      params.actorRole,
      session.id,
      JSON.stringify({ status: session.status, paymentStatus: pay.status }),
      JSON.stringify({ status: 'WAITING_DOCTOR', paymentStatus: 'PAID' }),
      JSON.stringify({
        sessionRef,
        paymentTxId: pay.id,
        method: pay.method,
        paidAt: nowIso,
        consultationType: session.consultation_type,
        feeIdr: session.fee_idr,
        providerEventId: params.providerEventId ?? null,
        hasEPrescription: session.has_e_prescription,
      }),
    ],
  );

  // Notify BOTH patient and doctor
  await client.query(
    `INSERT INTO notifications (user_id, category, title, body, target_url)
     VALUES ($1, 'LIVE_CHAT', $2, $3, $4)`,
    [
      session.patient_id,
      `Live Chat ${sessionRef} Confirmed`,
      'Your consultation is paid. Your 15-minute timer starts when the doctor sends their first reply.',
      `/account/chats/${session.id}`,
    ],
  );
  await client.query(
    `INSERT INTO notifications (user_id, category, title, body, target_url)
     VALUES ($1, 'LIVE_CHAT', $2, $3, $4)`,
    [
      session.doctor_id,
      `New Paid Live Chat ${sessionRef}`,
      'A patient is waiting in your live chat room. Your first reply starts the 15-minute timer.',
      `/account/chats/${session.id}`,
    ],
  );

  // Broadcast live update (non-blocking if no listeners)
  publishChatEvent(session.id, {
    type: 'state',
    data: { status: 'WAITING_DOCTOR', paidAt: nowIso, serverNow: nowIso },
  });

  return {
    kind: 'SETTLED',
    sessionId: session.id,
    sessionRef,
    sessionStatus: 'WAITING_DOCTOR',
  };
}
