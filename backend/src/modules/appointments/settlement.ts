import type { PaymentMethod } from '@clinic-fourteens/shared';
import type { PoolClient } from 'pg';
import { sweepSingleAppointmentIfExpiredInTx } from '../../jobs/expiry-sweeps.js';
import { PAID_APPOINTMENT_STATUSES } from './helpers.js';

export type AppointmentSettlementOutcome =
  | { kind: 'SETTLED'; appointmentId: string; appointmentRef: string; appointmentStatus: string }
  | {
      kind: 'RECONCILIATION_ALERT';
      appointmentId: string;
      appointmentRef: string;
      appointmentStatus: string;
    }
  | { kind: 'ALREADY_PAID'; appointmentId: string; appointmentRef: string }
  | { kind: 'NOT_SETTLEABLE'; status: string; message: string };

/**
 * Shared atomic settlement helper for APPOINTMENT payments, used by both
 * POST /api/payments/:paymentId/confirm and HMAC-verified POST /api/webhooks/payments.
 *
 * Deadlock-safe lock order:
 *   1) Lock payment_transactions FOR UPDATE
 *   2) Lock appointments FOR UPDATE
 */
export async function settleAppointmentPaymentInTx(
  client: PoolClient,
  params: {
    paymentTxId: string;
    actorId: string | null;
    actorRole: string;
    providerEventId?: string;
    source: 'USER_CONFIRM' | 'WEBHOOK';
    now?: Date;
  },
): Promise<AppointmentSettlementOutcome> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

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
  if (!pay || pay.target_type !== 'APPOINTMENT') {
    return {
      kind: 'NOT_SETTLEABLE',
      status: 'NOT_FOUND',
      message: 'Appointment payment not found.',
    };
  }

  const apptRes = await client.query<{
    id: string;
    appointment_ref: string;
    patient_id: string;
    doctor_id: string;
    status: string;
    payment_expires_at: string | Date | null;
  }>(
    `SELECT id, appointment_ref, patient_id, doctor_id, status, payment_expires_at
     FROM appointments
     WHERE id = $1
     FOR UPDATE`,
    [pay.target_id],
  );
  const appt = apptRes.rows[0];
  if (!appt) {
    return {
      kind: 'NOT_SETTLEABLE',
      status: 'NOT_FOUND',
      message: 'Appointment not found.',
    };
  }

  if (
    pay.status === 'PAID' ||
    (PAID_APPOINTMENT_STATUSES as readonly string[]).includes(appt.status)
  ) {
    return {
      kind: 'ALREADY_PAID',
      appointmentId: appt.id,
      appointmentRef: appt.appointment_ref,
    };
  }

  // Run lazy expiry check on user confirm before settling
  if (params.source === 'USER_CONFIRM' && appt.status === 'AWAITING_PAYMENT_24H') {
    const expired = await sweepSingleAppointmentIfExpiredInTx(client, appt.id, now);
    if (expired) {
      return {
        kind: 'NOT_SETTLEABLE',
        status: 'EXPIRED_UNPAID',
        message: 'The 24-hour payment hold for this appointment has expired.',
      };
    }
  }

  // Late verified external webhook after expiry/cancellation (zero refunds)
  if (
    appt.status === 'EXPIRED_UNPAID' ||
    appt.status === 'CANCELLED_UNPAID' ||
    appt.status === 'CANCELLED_SYSTEM' ||
    (params.source === 'WEBHOOK' &&
      appt.status === 'AWAITING_PAYMENT_24H' &&
      appt.payment_expires_at &&
      new Date(appt.payment_expires_at).getTime() <= now.getTime())
  ) {
    if (params.source === 'WEBHOOK') {
      if (
        appt.status === 'AWAITING_PAYMENT_24H' &&
        appt.payment_expires_at &&
        new Date(appt.payment_expires_at).getTime() <= now.getTime()
      ) {
        await sweepSingleAppointmentIfExpiredInTx(client, appt.id, now);
      }
      if (params.providerEventId && !pay.provider_event_id) {
        await client.query(
          `UPDATE payment_transactions SET provider_event_id = $2 WHERE id = $1`,
          [pay.id, params.providerEventId],
        );
      }
      await client.query(
        `INSERT INTO payment_reconciliation_alerts (payment_tx_id, target_type, target_id, reason, status)
         VALUES ($1, 'APPOINTMENT', $2, $3, 'OPEN')`,
        [
          pay.id,
          appt.id,
          `Verified appointment payment callback arrived after appointment became ${appt.status === 'AWAITING_PAYMENT_24H' ? 'EXPIRED_UNPAID' : appt.status}`,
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
            'Late Appointment Payment Alert',
            `Verified payment arrived for ${appt.appointment_ref} after the unpaid hold expired. Review manually (no automatic refund).`,
            null,
          ],
        );
      }
      return {
        kind: 'RECONCILIATION_ALERT',
        appointmentId: appt.id,
        appointmentRef: appt.appointment_ref,
        appointmentStatus:
          appt.status === 'AWAITING_PAYMENT_24H' ? 'EXPIRED_UNPAID' : appt.status,
      };
    }

    return {
      kind: 'NOT_SETTLEABLE',
      status: appt.status,
      message: `This appointment is no longer awaiting payment (${appt.status}).`,
    };
  }

  if (appt.status !== 'AWAITING_PAYMENT_24H') {
    return {
      kind: 'NOT_SETTLEABLE',
      status: appt.status,
      message: `Appointment cannot be paid in status ${appt.status}.`,
    };
  }

  if (appt.payment_expires_at && new Date(appt.payment_expires_at).getTime() <= now.getTime()) {
    await sweepSingleAppointmentIfExpiredInTx(client, appt.id, now);
    return {
      kind: 'NOT_SETTLEABLE',
      status: 'EXPIRED_UNPAID',
      message: 'The 24-hour payment hold for this appointment has expired.',
    };
  }

  await client.query(
    `UPDATE payment_transactions
     SET status = 'PAID',
         paid_at = $2::timestamptz,
         provider_event_id = COALESCE($3, provider_event_id)
     WHERE id = $1`,
    [pay.id, nowIso, params.providerEventId ?? null],
  );
  await client.query(
    `UPDATE appointments
     SET status = 'CONFIRMED_PAID',
         paid_at = $2::timestamptz,
         updated_at = now()
     WHERE id = $1`,
    [appt.id, nowIso],
  );

  // Notify both patient and doctor under Appointments category
  await client.query(
    `INSERT INTO notifications (user_id, category, title, body, target_url)
     VALUES ($1, 'Appointments', $2, $3, $4)`,
    [
      appt.patient_id,
      `Appointment Confirmed (${appt.appointment_ref})`,
      'Your clinic appointment payment is confirmed. Please arrive 10 minutes before your slot.',
      `/account/appointments/${appt.id}`,
    ],
  );
  await client.query(
    `INSERT INTO notifications (user_id, category, title, body, target_url)
     VALUES ($1, 'Appointments', $2, $3, $4)`,
    [
      appt.doctor_id,
      `Patient Paid Appointment (${appt.appointment_ref})`,
      'A confirmed patient has paid for their 30-minute clinic appointment slot.',
      '/doctor/workspace/calendar',
    ],
  );

  return {
    kind: 'SETTLED',
    appointmentId: appt.id,
    appointmentRef: appt.appointment_ref,
    appointmentStatus: 'CONFIRMED_PAID',
  };
}
