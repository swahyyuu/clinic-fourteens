import type { PaymentMethod } from '@clinic-fourteens/shared';
import type { PaymentInstruction } from './pharmacy-api';

export interface AppointmentSlot {
  dateWib: string;
  startTime: string;
  endTime: string;
  startAt: string;
  endAt: string;
  isBreakWindow: boolean;
  available: boolean;
  unavailableReason: string | null;
}

export interface DoctorSlotsResponse {
  doctorId: string;
  doctorName: string;
  specialtyName: string;
  appointmentFeeIdr: string;
  dateWib: string;
  earliestBookableDateWib: string;
  breakBlocked: boolean;
  fullDateBlocked: boolean;
  totalSlotCount: number;
  bookableSlotCount: number;
  slots: AppointmentSlot[];
  availableSlots: AppointmentSlot[];
  serverNow: string;
}

export interface AppointmentItem {
  id: string;
  appointmentRef: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  specialtyName: string;
  slotStartAt: string;
  slotEndAt: string;
  slotDateWib: string;
  slotTimeWib: string;
  slotLabelWib: string;
  visitReason: string;
  feeIdr: string;
  originalFeeIdr?: string;
  discountPercent?: number;
  finalFeeIdr?: string;
  discountSource?: string;
  status: string;
  declineNote: string | null;
  confirmedAt: string | null;
  paymentExpiresAt: string | null;
  paidAt: string | null;
  canPay: boolean;
  canCancelUnpaid: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AppointmentDetailResponse extends AppointmentItem {
  payment: {
    id: string;
    method: PaymentMethod;
    amountIdr: string;
    status: string;
    paidAt: string | null;
  } | null;
  paymentInstruction: PaymentInstruction | null;
  serverNow: string;
}

export interface DoctorAvailabilityResponse {
  doctorId: string;
  fullName: string;
  specialtyName: string;
  strNumber: string;
  sipNumber: string;
  availabilityStatus: 'ONLINE' | 'LEMBUR' | 'OFFLINE';
  effectiveStatus: 'ONLINE' | 'LEMBUR' | 'BUSY' | 'OFFLINE';
  showOnlineIndicator?: boolean;
  breakBlocked: boolean;
  activeChatCount: number;
  maxActiveChats: number;
  isBusy: boolean;
  pendingAppointmentRequests: number;
  isRegularHoursWib: boolean;
  lastOnlineAlertAt: string | null;
  signatureUrl: string | null;
  serverNow: string;
}

export interface DoctorChatInboxItem {
  id: string;
  sessionRef: string;
  patientId: string;
  patientName: string;
  consultationType: 'GENERAL_SPECIALIST' | 'OBAT_KERAS_PRODUCT';
  feeIdr: string;
  status: string;
  startedAt: string | null;
  consultEndAt: string | null;
  wrapUpAt: string | null;
  doctorClosedAt: string | null;
  closedAt: string | null;
  hasEPrescription: boolean;
  createdAt: string;
  createdAtWib: string;
}

export interface DoctorChatsResponse {
  activeChatCount: number;
  maxActiveChats: number;
  isBusy: boolean;
  activeChats: DoctorChatInboxItem[];
  historyChats: DoctorChatInboxItem[];
  serverNow: string;
}

export interface DoctorScheduleBlock {
  id: string;
  blockDate: string;
  slotStartTime: string | null;
  reason: string | null;
  createdAt: string;
}

export interface DoctorCalendarAppointment {
  id: string;
  appointmentRef: string;
  patientId: string;
  patientName: string;
  slotStartAt: string;
  slotEndAt: string;
  slotDateWib: string;
  slotTimeWib: string;
  slotLabelWib: string;
  visitReason: string;
  feeIdr: string;
  originalFeeIdr?: string;
  discountPercent?: number;
  finalFeeIdr?: string;
  discountSource?: string;
  status: string;
  declineNote?: string | null;
  confirmedAt?: string | null;
  paymentExpiresAt?: string | null;
  paidAt?: string | null;
}

export interface DoctorCalendarResponse {
  startDate: string;
  daysCount: number;
  breakBlocked: boolean;
  appointmentFeeIdr: string;
  blocks: DoctorScheduleBlock[];
  pendingRequests: DoctorCalendarAppointment[];
  appointments: DoctorCalendarAppointment[];
  days: Array<{
    dateWib: string;
    fullDateBlocked: boolean;
    slots: Array<{
      startTime: string;
      endTime: string;
      startAt: string;
      isBreakWindow: boolean;
      isBreakBlocked: boolean;
      blockId: string | null;
      blockReason: string | null;
      appointment: DoctorCalendarAppointment | null;
    }>;
  }>;
  serverNow: string;
}

export interface NotificationItem {
  id: string;
  category: string;
  title: string;
  body: string;
  targetUrl: string | null;
  readAt: string | null;
  createdAt: string;
  createdAtWib: string;
}

const APPT_STATUS_META: Record<string, { label: string; className: string }> = {
  PENDING_DOCTOR_CONFIRM: {
    label: 'Awaiting Doctor Confirm',
    className: 'bg-cf-cyan text-cf-navy border-cf-border-strong',
  },
  AWAITING_PAYMENT_24H: {
    label: 'Awaiting Payment (24h Hold)',
    className: 'bg-cf-apricot text-cf-umber border-[#F5C690]',
  },
  CONFIRMED_PAID: {
    label: 'Confirmed Paid',
    className: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
  },
  CHECKED_IN: {
    label: 'Checked In',
    className: 'bg-[#DBEAFE] text-[#1E3A8A] border-[#BFDBFE]',
  },
  COMPLETED: {
    label: 'Completed',
    className: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  },
  NO_SHOW: {
    label: 'No Show',
    className: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#FECACA]',
  },
  DECLINED_BY_DOCTOR: {
    label: 'Declined by Doctor',
    className: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#FECACA]',
  },
  EXPIRED_UNPAID: {
    label: 'Expired Unpaid',
    className: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  },
  CANCELLED_UNPAID: {
    label: 'Cancelled (Unpaid)',
    className: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  },
  CANCELLED_SYSTEM: {
    label: 'Cancelled by Clinic',
    className: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#FECACA]',
  },
};

export function getAppointmentStatusMeta(status: string): { label: string; className: string } {
  return (
    APPT_STATUS_META[status] ?? {
      label: status.replaceAll('_', ' '),
      className: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
    }
  );
}

export function formatHoldCountdown(expiresAtIso: string, nowMs: number): string {
  const diffMs = new Date(expiresAtIso).getTime() - nowMs;
  if (diffMs <= 0) return 'Hold expired';
  const totalSec = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

export function getTodayWibDateIso(nowMs: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDaysWibIso(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}
