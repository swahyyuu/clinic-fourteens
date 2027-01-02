import type { PoolClient } from 'pg';
import { ACTIVE_LIVE_CHAT_STATUSES } from '../live-chat/helpers.js';

export interface DoctorSuspensionResult {
  doctorUserId: string;
  cancelledUnpaidAppointments: number;
  preservedPaidAppointments: number;
  preservedPaidChats: number;
  staffAlertsSent: number;
}

/**
 * FR-55: Transactional doctor deactivation paid-session protection hook.
 * Ready for Wave 1.11 Staff Management.
 * - Sets users.status = SUSPENDED and doctor_profiles.availability_status = OFFLINE.
 * - Auto-cancels unpaid appointments (PENDING_DOCTOR_CONFIRM & AWAITING_PAYMENT_24H -> CANCELLED_SYSTEM)
 *   and notifies each affected patient.
 * - Leaves already-paid WAITING_DOCTOR/ACTIVE/WRAP_UP chats and CONFIRMED_PAID/CHECKED_IN appointments
 *   strictly untouched.
 * - Emits urgent operational alert notifications to active ADMIN_MANAGER and DEVELOPER staff.
 */
export async function suspendDoctorAndProtectPaidSessionsInTx(
  client: PoolClient,
  doctorUserId: string,
  actorId: string | null,
): Promise<DoctorSuspensionResult> {
  const docRes = await client.query<{ user_id: string; full_name: string }>(
    `SELECT dp.user_id, u.full_name
     FROM doctor_profiles dp
     JOIN users u ON u.id = dp.user_id
     WHERE dp.user_id = $1
     FOR UPDATE`,
    [doctorUserId],
  );
  const doc = docRes.rows[0];
  if (!doc) {
    throw new Error(`DOCTOR_NOT_FOUND:${doctorUserId}`);
  }

  await client.query(
    `UPDATE users SET status = 'SUSPENDED', updated_at = now() WHERE id = $1`,
    [doctorUserId],
  );
  await client.query(
    `UPDATE doctor_profiles
     SET availability_status = 'OFFLINE', updated_at = now()
     WHERE user_id = $1`,
    [doctorUserId],
  );

  // Cancel unpaid appointments (PENDING_DOCTOR_CONFIRM, AWAITING_PAYMENT_24H -> CANCELLED_SYSTEM)
  const unpaidRes = await client.query<{
    id: string;
    appointment_ref: string;
    patient_id: string;
    status: string;
  }>(
    `SELECT id, appointment_ref, patient_id, status
     FROM appointments
     WHERE doctor_id = $1
       AND status IN ('PENDING_DOCTOR_CONFIRM', 'AWAITING_PAYMENT_24H')
     ORDER BY id ASC
     FOR UPDATE`,
    [doctorUserId],
  );

  for (const appt of unpaidRes.rows) {
    await client.query(
      `UPDATE appointments
       SET status = 'CANCELLED_SYSTEM', updated_at = now()
       WHERE id = $1`,
      [appt.id],
    );
    await client.query(
      `UPDATE payment_transactions
       SET status = 'EXPIRED'
       WHERE target_type = 'APPOINTMENT' AND target_id = $1 AND status IN ('INITIATED', 'PENDING')`,
      [appt.id],
    );
    await client.query(
      `INSERT INTO notifications (user_id, category, title, body, target_url)
       VALUES ($1, 'Appointments', $2, $3, $4)`,
      [
        appt.patient_id,
        `Appointment Cancelled (${appt.appointment_ref})`,
        `${doc.full_name} is temporarily unavailable. Your unpaid appointment request has been cancelled with no charge.`,
        `/account/appointments/${appt.id}`,
      ],
    );
  }

  // Count preserved paid sessions (strictly untouched)
  const [paidApptsRes, paidChatsRes] = await Promise.all([
    client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM appointments
       WHERE doctor_id = $1 AND status IN ('CONFIRMED_PAID', 'CHECKED_IN')`,
      [doctorUserId],
    ),
    client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM consultation_sessions
       WHERE doctor_id = $1 AND status = ANY($2::chat_status_enum[])`,
      [doctorUserId, [...ACTIVE_LIVE_CHAT_STATUSES]],
    ),
  ]);

  const preservedPaidAppointments = paidApptsRes.rows[0]?.cnt ?? 0;
  const preservedPaidChats = paidChatsRes.rows[0]?.cnt ?? 0;

  // Alert ADMIN_MANAGER and DEVELOPER staff
  const staffRes = await client.query<{ id: string }>(
    `SELECT id FROM users WHERE role IN ('ADMIN_MANAGER', 'DEVELOPER') AND status = 'ACTIVE'`,
  );
  for (const staff of staffRes.rows) {
    await client.query(
      `INSERT INTO notifications (user_id, category, title, body, target_url)
       VALUES ($1, 'System', $2, $3, $4)`,
      [
        staff.id,
        `Urgent: Doctor Suspended (${doc.full_name})`,
        `${doc.full_name} was suspended${actorId ? ` by staff ${actorId.slice(0, 8)}` : ''}. Cancelled ${unpaidRes.rows.length} unpaid appointment(s). Preserved ${preservedPaidAppointments} paid appointment(s) and ${preservedPaidChats} active paid chat(s) requiring manual coordination.`,
        null,
      ],
    );
  }

  return {
    doctorUserId,
    cancelledUnpaidAppointments: unpaidRes.rows.length,
    preservedPaidAppointments,
    preservedPaidChats,
    staffAlertsSent: staffRes.rows.length,
  };
}
