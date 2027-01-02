import { EventEmitter } from 'node:events';
import { getWibClock } from '../public-seo/helpers.js';

export type ApiConsultationType = 'GENERAL_SPECIALIST' | 'OBAT_KERAS_PRODUCT';
export type DbConsultationType = 'GENERAL' | 'OBAT_KERAS_DISCOUNTED';

export const ACTIVE_LIVE_CHAT_STATUSES = ['WAITING_DOCTOR', 'ACTIVE', 'WRAP_UP'] as const;
export const ACTIVE_CHAT_CAP_STATUSES = ACTIVE_LIVE_CHAT_STATUSES;
export const OPEN_CHAT_MESSAGING_STATUSES = ACTIVE_LIVE_CHAT_STATUSES;
export const CLOSEABLE_CHAT_STATUSES = [
  'WAITING_DOCTOR',
  'ACTIVE',
  'WRAP_UP',
  'DOCTOR_CLOSE_PENDING',
  'PATIENT_CLOSE_PENDING',
] as const;

export const MAX_ACTIVE_CHATS_PER_DOCTOR = 5;
export const CHAT_DURATION_MS = 15 * 60 * 1000; // 15:00 countdown
export const UNPAID_CHAT_HOLD_MS = 24 * 60 * 60 * 1000; // 24h unpaid expiry
export const AUTO_CLOSE_VALVE_MS = 24 * 60 * 60 * 1000; // 24h auto-close safety valve

export function mapApiConsultTypeToDb(type: ApiConsultationType): DbConsultationType {
  return type === 'OBAT_KERAS_PRODUCT' ? 'OBAT_KERAS_DISCOUNTED' : 'GENERAL';
}

export function mapDbConsultTypeToApi(type: string): ApiConsultationType {
  return type === 'OBAT_KERAS_DISCOUNTED' ? 'OBAT_KERAS_PRODUCT' : 'GENERAL_SPECIALIST';
}

export function isRegularHoursWib(now: Date = new Date()): boolean {
  const { totalMinutes } = getWibClock(now);
  return totalMinutes >= 9 * 60 && totalMinutes < 16 * 60;
}

export function isInBreakWindowWib(now: Date = new Date()): boolean {
  const { totalMinutes } = getWibClock(now);
  return totalMinutes >= 11 * 60 + 30 && totalMinutes < 13 * 60;
}

export function computeChatFeeIdr(
  fees: { generalChatFeeIdr: bigint; obatKerasChatFeeIdr: bigint },
  type: ApiConsultationType,
): bigint {
  // LEMBUR outside 09:00-16:00 WIB charges the exact normal fee (zero overtime surcharge)
  return type === 'OBAT_KERAS_PRODUCT' ? fees.obatKerasChatFeeIdr : fees.generalChatFeeIdr;
}

/**
 * Strips disallowed ASCII control characters while preserving tabs and newlines.
 * Messages are stored and rendered strictly as plain text (never HTML).
 */
export function sanitizeChatMessageText(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    const allowed = code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    if (allowed) out += raw[i];
  }
  return out.replace(/\r\n/g, '\n').trim();
}

export function buildChatMessageAad(sessionId: string, messageId: string, senderId: string): string {
  return `chat-msg:${sessionId}:${messageId}:${senderId}`;
}

export function toSymptomAttachmentUrl(sessionId: string, storageKey: string | null): string | null {
  if (!storageKey) return null;
  const filename = storageKey.split('/').pop();
  if (!filename || !/^[0-9a-f-]+\.webp$/i.test(filename)) return null;
  return `/api/chats/${sessionId}/attachments/${filename}`;
}

// Track recently uploaded (unsent) symptom attachments per sessionId
// shortcut: in-memory map for single-instance Tier 0; move to DB table if horizontally scaled
const pendingAttachmentOwners = new Map<string, { sessionId: string; uploadedAt: number }>();

export function registerPendingSymptomAttachment(key: string, sessionId: string): void {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [k, v] of pendingAttachmentOwners.entries()) {
    if (v.uploadedAt < cutoff) pendingAttachmentOwners.delete(k);
  }
  pendingAttachmentOwners.set(key, { sessionId, uploadedAt: Date.now() });
}

export function getPendingSymptomAttachmentOwner(key: string): string | null {
  return pendingAttachmentOwners.get(key)?.sessionId ?? null;
}

// In-process SSE event hub keyed by sessionId
// shortcut: in-memory EventEmitter for single-instance Tier 0; swap to PG LISTEN/NOTIFY or Redis if horizontally scaled
export type ChatStreamEvent =
  | { type: 'message'; data: Record<string, unknown> }
  | { type: 'state'; data: Record<string, unknown> }
  | { type: 'read_receipt'; data: Record<string, unknown> };

const chatHub = new EventEmitter();
chatHub.setMaxListeners(0);

export function publishChatEvent(sessionId: string, event: ChatStreamEvent): void {
  chatHub.emit(`session:${sessionId}`, event);
}

export function subscribeChatEvent(
  sessionId: string,
  listener: (event: ChatStreamEvent) => void,
): () => void {
  const channel = `session:${sessionId}`;
  chatHub.on(channel, listener);
  return () => {
    chatHub.off(channel, listener);
  };
}
