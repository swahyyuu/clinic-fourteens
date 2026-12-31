import type { PaymentMethod } from '@clinic-fourteens/shared';
import type { PaymentInstruction } from './pharmacy-api';
import type { ComputedDoctorStatus } from './public-api';

export type ApiConsultationType = 'GENERAL_SPECIALIST' | 'OBAT_KERAS_PRODUCT';

export interface LiveChatSessionSummary {
  id: string;
  sessionRef: string;
  viewerRole: 'PATIENT' | 'DOCTOR';
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  specialtyName: string;
  consultationType: ApiConsultationType;
  feeIdr: string;
  originalFeeIdr?: string;
  discountPercent?: number;
  finalFeeIdr?: string;
  discountSource?: string;
  status: string;
  unreadCount?: number;
  readStatus?: 'READ' | 'UNREAD';
  lastMessageAt?: string | null;
  lastMessageReadAt?: string | null;
  lastMessagePreview?: string | null;
  startedAt: string | null;
  consultEndAt: string | null;
  closedAt: string | null;
  closureReason: string | null;
  hasEPrescription: boolean;
  createdAt: string;
  createdAtWib: string;
}

export interface LiveChatSessionDetail extends LiveChatSessionSummary {
  doctorAvailability: ComputedDoctorStatus | null;
  onlineBadgeVisible?: boolean;
  doctorActiveChats: number | null;
  doctorMaxActiveChats: number;
  triggerProduct: { id: string; slug: string; name: string } | null;
  wrapUpAt: string | null;
  doctorClosedAt: string | null;
  patientClosedAt: string | null;
  canCancelUnpaid: boolean;
  canSendMessage: boolean;
  canConfirmClose: boolean;
  paymentExpiresAt: string | null;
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

export interface LiveChatMessageItem {
  id: string;
  clientMessageId: string;
  senderId: string;
  senderName: string;
  senderRole: 'DOCTOR' | 'PATIENT';
  body: string;
  symptomImageUrl: string | null;
  readAt?: string | null;
  createdAt: string;
  createdAtWib: string;
  optimisticState?: 'pending' | 'sent' | 'failed';
}

export interface InitiateChatResponse {
  session: {
    id: string;
    sessionRef: string;
    doctorId: string;
    doctorName: string;
    specialtyName: string;
    consultationType: ApiConsultationType;
    triggerProduct: { id: string; slug: string; name: string } | null;
    feeIdr: string;
    isLembur: boolean;
    status: string;
    paymentExpiresAt: string;
    createdAt: string;
  };
  payment: {
    id: string;
    targetType: 'LIVE_CHAT';
    method: PaymentMethod;
    amountIdr: string;
    status: string;
  };
  paymentInstruction: PaymentInstruction;
}

const STATUS_META: Record<string, { label: string; className: string }> = {
  PENDING_PAYMENT: {
    label: 'Awaiting Payment',
    className: 'bg-cf-apricot text-cf-umber border-[#F5C690]',
  },
  EXPIRED_UNPAID: {
    label: 'Expired Unpaid',
    className: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  },
  CANCELLED_UNPAID: {
    label: 'Cancelled (Unpaid)',
    className: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  },
  PAYMENT_FAILED: {
    label: 'Payment Not Completed',
    className: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#FECACA]',
  },
  WAITING_DOCTOR: {
    label: 'Waiting for Doctor',
    className: 'bg-cf-cyan text-cf-navy border-cf-border-strong',
  },
  ACTIVE: {
    label: 'Active (15:00)',
    className: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
  },
  WRAP_UP: {
    label: 'Wrap-Up',
    className: 'bg-cf-apricot text-cf-umber border-[#F5C690]',
  },
  DOCTOR_CLOSE_PENDING: {
    label: 'Doctor Confirmed Close',
    className: 'bg-cf-apricot text-cf-umber border-[#F5C690]',
  },
  PATIENT_CLOSE_PENDING: {
    label: 'Patient Confirmed Close',
    className: 'bg-cf-cyan text-cf-navy border-cf-border-strong',
  },
  CLOSED_DUAL: {
    label: 'Closed (Dual Agreement)',
    className: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  },
  CLOSED_AUTO_24H: {
    label: 'Closed (24h Auto-Close)',
    className: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  },
};

export function getChatStatusMeta(status: string): { label: string; className: string } {
  return (
    STATUS_META[status] ?? {
      label: status.replaceAll('_', ' '),
      className: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
    }
  );
}

export function isClosedChatStatus(status: string): boolean {
  return [
    'CLOSED_DUAL',
    'CLOSED_AUTO_24H',
    'CANCELLED_UNPAID',
    'EXPIRED_UNPAID',
    'PAYMENT_FAILED',
  ].includes(status);
}

export function formatCountdownMmSs(remainingMs: number): string {
  const clamped = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
