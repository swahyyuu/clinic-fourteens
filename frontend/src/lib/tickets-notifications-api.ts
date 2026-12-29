import type { TicketCategory, TicketStatus } from '@clinic-fourteens/shared';

export const CUSTOMER_NOTIFICATION_TABS = [
  'Orders',
  'Appointments',
  'Live Chat',
  'Doctor Online',
  'Tickets',
  'Promos',
] as const;

export const DOCTOR_NOTIFICATION_TABS = [
  'Live Chat',
  'Appointments',
  'System',
] as const;

export const TICKET_STAGE_STEPS: ReadonlyArray<{
  key: TicketStatus;
  label: string;
}> = [
  { key: 'OPEN', label: 'Open' },
  { key: 'IN_REVIEW', label: 'In Review' },
  { key: 'AWAITING_CUSTOMER', label: 'Awaiting Customer' },
  { key: 'RESOLVED', label: 'Resolved' },
  { key: 'CLOSED', label: 'Closed' },
];

export const TICKET_CATEGORY_OPTIONS: ReadonlyArray<{
  value: TicketCategory;
  label: string;
  helper: string;
}> = [
  {
    value: 'ORDER_DELIVERY',
    label: 'Order & Delivery',
    helper: 'Courier delays, missing items, or clinic pickup issues.',
  },
  {
    value: 'PAID_CHAT_APPOINTMENT_ISSUE',
    label: 'Paid Chat / Appointment Issue',
    helper: 'Technical interruptions or reschedule requests for paid sessions.',
  },
  {
    value: 'OBAT_KERAS_KYC',
    label: 'Obat Keras & KYC',
    helper: 'E-Prescription access, KTP NIK binding, or camera verification help.',
  },
  {
    value: 'ACCOUNT_SECURITY',
    label: 'Account & Security',
    helper: 'Login PIN lockouts, device revocation, or suspicious access reports.',
  },
  {
    value: 'PRIVACY_DATA_RIGHTS_UUPDP',
    label: 'Privacy & Data Rights (UU PDP)',
    helper: 'Data access, correction, or deletion requests (3x24h SLA).',
  },
  {
    value: 'OTHER',
    label: 'Other',
    helper: 'General inquiries regarding Clinic Fourteens.',
  },
];

export function formatTicketCategory(cat: string): string {
  return TICKET_CATEGORY_OPTIONS.find((o) => o.value === cat)?.label ?? cat;
}

export function formatTicketStatus(status: string): string {
  return TICKET_STAGE_STEPS.find((s) => s.key === status)?.label ?? status;
}

export function getTicketStatusBadgeClass(status: string): string {
  switch (status) {
    case 'OPEN':
      return 'bg-cf-cyan text-cf-navy';
    case 'IN_REVIEW':
      return 'bg-cf-sky text-cf-navy';
    case 'AWAITING_CUSTOMER':
      return 'bg-cf-apricot text-cf-umber';
    case 'RESOLVED':
      return 'bg-[#DCFCE7] text-[#14532D]';
    case 'CLOSED':
      return 'bg-slate-200 text-slate-700';
    default:
      return 'bg-cf-cyan text-cf-navy';
  }
}

export interface TicketListItem {
  id: string;
  ticketRef: string;
  category: TicketCategory;
  priority: string;
  status: TicketStatus;
  stageIndex: number;
  linkedRefId: string | null;
  subject: string;
  slaDueAt: string | null;
  replyCount: number;
  createdAt: string;
  createdAtWib: string;
  updatedAt: string;
}

export interface TicketListResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  items: TicketListItem[];
}

export interface TicketReplyItem {
  id: string;
  senderRole: 'CUSTOMER' | 'SUPPORT';
  senderLabel: string;
  body: string;
  attachmentUrls: string[];
  createdAt: string;
  createdAtWib: string;
}

export interface TicketDetailResponse {
  id: string;
  ticketRef: string;
  category: TicketCategory;
  priority: string;
  status: TicketStatus;
  stageIndex: number;
  stages: TicketStatus[];
  linkedRefId: string | null;
  subject: string;
  slaDueAt: string | null;
  createdAt: string;
  createdAtWib: string;
  updatedAt: string;
  updatedAtWib: string;
  replies: TicketReplyItem[];
}

export interface CategorizedNotificationItem {
  id: string;
  category: string;
  title: string;
  body: string;
  targetUrl: string | null;
  readAt: string | null;
  createdAt: string;
  createdAtWib: string;
}

export interface CategorizedNotificationsResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  unreadCount: number;
  totalUnreadCount: number;
  categories: string[];
  countsByCategory: Record<string, number>;
  items: CategorizedNotificationItem[];
}

export function isSafeRelativeUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  if (trimmed.includes('\\') || /javascript:|data:|vbscript:/i.test(trimmed)) return false;
  return true;
}

export function formatSlaRemaining(slaDueAtIso: string, nowMs: number): {
  label: string;
  overdue: boolean;
} {
  const diffMs = new Date(slaDueAtIso).getTime() - nowMs;
  if (diffMs <= 0) {
    return { label: '3x24h SLA overdue', overdue: true };
  }
  const totalMinutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return {
    label: `3x24h SLA · ${hours}h ${String(minutes).padStart(2, '0')}m left`,
    overdue: false,
  };
}
