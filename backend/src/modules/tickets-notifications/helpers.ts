import crypto from 'node:crypto';
import {
  TICKET_CATEGORIES,
  TICKET_STATUSES,
  type TicketCategory,
  type TicketStatus,
} from '@clinic-fourteens/shared';

export const CUSTOMER_NOTIFICATION_CATEGORIES = [
  'Orders',
  'Appointments',
  'Live Chat',
  'Doctor Online',
  'Tickets',
  'Promos',
] as const;

export const DOCTOR_NOTIFICATION_CATEGORIES = [
  'Live Chat',
  'Appointments',
  'System',
] as const;

export type CustomerNotificationCategory = (typeof CUSTOMER_NOTIFICATION_CATEGORIES)[number];
export type DoctorNotificationCategory = (typeof DOCTOR_NOTIFICATION_CATEGORIES)[number];
export type CanonicalNotificationCategory =
  | CustomerNotificationCategory
  | DoctorNotificationCategory;

export const TICKET_PROGRESS_STAGES = TICKET_STATUSES;
export const TICKET_CATEGORY_VALUES = TICKET_CATEGORIES;

export const EVIDENCE_FILENAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/i;
export const MAX_TICKET_EVIDENCE_FILES = 3;
export const UUPDP_SLA_HOURS = 72;

export function getCategoriesForRole(role: string): readonly string[] {
  return role === 'DOCTOR' ? DOCTOR_NOTIFICATION_CATEGORIES : CUSTOMER_NOTIFICATION_CATEGORIES;
}

export function normalizeNotificationCategory(raw: string, role: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (role === 'DOCTOR') {
    if (cleaned === 'live chat') return 'Live Chat';
    if (cleaned === 'appointments' || cleaned === 'appointment') return 'Appointments';
    return 'System';
  }
  if (cleaned === 'orders' || cleaned === 'order') return 'Orders';
  if (cleaned === 'appointments' || cleaned === 'appointment') return 'Appointments';
  if (cleaned === 'live chat') return 'Live Chat';
  if (cleaned === 'doctor online') return 'Doctor Online';
  if (cleaned === 'tickets' || cleaned === 'ticket') return 'Tickets';
  if (cleaned === 'promos' || cleaned === 'promo') return 'Promos';
  // Legacy/reconciliation fallback for customer feed so zero notifications vanish
  if (cleaned === 'system' || cleaned === 'reconciliation') return 'Tickets';
  return 'Orders';
}

export function sanitizeTargetUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  // Must start with a single '/' and never '//', contain no backslashes or control chars or scheme
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  if (trimmed.includes('\\')) return null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  // Also reject any embedded javascript: or data: pattern
  if (/javascript:|data:|vbscript:/i.test(trimmed)) return null;
  return trimmed;
}

export function generateTicketRef(): string {
  return `TKT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function normalizeTicketStatus(raw: string): TicketStatus {
  const upper = raw.toUpperCase();
  if (upper === 'IN_PROGRESS') return 'IN_REVIEW';
  if (upper === 'WAITING_USER') return 'AWAITING_CUSTOMER';
  if (
    upper === 'OPEN' ||
    upper === 'IN_REVIEW' ||
    upper === 'AWAITING_CUSTOMER' ||
    upper === 'RESOLVED' ||
    upper === 'CLOSED'
  ) {
    return upper;
  }
  return 'OPEN';
}

export function normalizeTicketCategory(raw: string): TicketCategory {
  const upper = raw.toUpperCase();
  if (upper === 'ORDER_FULFILLMENT') return 'ORDER_DELIVERY';
  if (upper === 'LIVE_CHAT_CLINICAL' || upper === 'APPOINTMENT') {
    return 'PAID_CHAT_APPOINTMENT_ISSUE';
  }
  if (upper === 'E_PRESCRIPTION_KYC') return 'OBAT_KERAS_KYC';
  if (upper === 'GENERAL') return 'OTHER';
  if (
    upper === 'ORDER_DELIVERY' ||
    upper === 'PAID_CHAT_APPOINTMENT_ISSUE' ||
    upper === 'OBAT_KERAS_KYC' ||
    upper === 'ACCOUNT_SECURITY' ||
    upper === 'PRIVACY_DATA_RIGHTS_UUPDP' ||
    upper === 'OTHER'
  ) {
    return upper;
  }
  return 'OTHER';
}

export function getTicketStageIndex(status: string): number {
  const normalized = normalizeTicketStatus(status);
  const idx = TICKET_PROGRESS_STAGES.indexOf(normalized);
  return idx >= 0 ? idx : 0;
}

export function extractEvidenceFilename(storageKey: string): string | null {
  if (!storageKey.startsWith('tickets/')) return null;
  const filename = storageKey.slice('tickets/'.length);
  if (!EVIDENCE_FILENAME_RE.test(filename)) return null;
  return filename;
}

export function toTicketAttachmentUrl(ticketId: string, storageKey: string): string | null {
  const filename = extractEvidenceFilename(storageKey);
  if (!filename) return null;
  return `/api/tickets/${ticketId}/attachments/${filename}`;
}

export function sanitizePlainText(input: string): string {
  return input
    .split('\0')
    .join('')
    .replace(/\r\n/g, '\n')
    .trim();
}
