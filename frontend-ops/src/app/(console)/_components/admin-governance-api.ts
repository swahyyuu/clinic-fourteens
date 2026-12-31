import type { UserRole } from '@clinic-fourteens/shared';
import { adminApi } from './admin-ops-api';

export interface StaffDoctorProfile {
  specializationId: string | null;
  specializationName: string | null;
  specializationSlug: string | null;
  bio: string;
  generalChatFeeIdr: number;
  obatKerasChatFeeIdr: number;
  appointmentFeeIdr: number;
  strNumber: string;
  strValidityLabel: string;
  sipNumber: string;
  sipExpiryDate: string | null;
  sipExpiringSoon: boolean;
  hasStrPdf: boolean;
  hasSipPdf: boolean;
  hasSignature: boolean;
  availabilityStatus: string;
}

export interface StaffListItem {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
  status: string;
  createdAt: string | null;
  canEdit: boolean;
  canSuspend: boolean;
  doctorProfile: StaffDoctorProfile | null;
}

export interface StaffSpecialtyOption {
  id: string;
  name: string;
  slug: string;
}

export interface AdminStaffResponse {
  kpis: {
    activeDoctors: number;
    doctorsOnlineLembur: number;
    activeBasicAdmins: number;
    sipExpiring90d: number;
  };
  specialties: StaffSpecialtyOption[];
  items: StaffListItem[];
}

export interface PiiRequestItem {
  id: string;
  actorName: string;
  actorEmail: string;
  targetUserId: string;
  targetLabel: string;
  reasonCode: string;
  justificationNote: string;
  startedAt: string;
  startedAtWib: string;
  expiresAt: string;
  closedAt: string | null;
  active: boolean;
  canView: boolean;
}

export interface PiiCustomerOption {
  userId: string;
  maskedLabel: string;
  maskedEmail: string;
  boundAt: string;
  boundAtWib: string;
  mismatchCount: number;
}

export interface AdminPiiRequestsResponse {
  kpis: {
    piiRequests30d: number;
    activeUnmaskedSessions: number;
    blockedKtpMismatches: number;
    lastAccessAt: string | null;
    lastAccessLabelWib: string;
  };
  requests: PiiRequestItem[];
  customers: PiiCustomerOption[];
}

export interface UnmaskedPiiRecord {
  requestId: string;
  targetUserId: string;
  targetLabel: string;
  reasonCode: string;
  nik: string;
  faceImageUrl: string;
  boundAt: string;
  boundAtWib: string;
  faceRetentionUntil: string;
  startedAt: string;
  expiresAt: string;
  remainingSeconds: number;
  watermark: {
    viewerEmail: string;
    viewerRole: UserRole;
    timestampWib: string;
  };
}

export interface DeveloperStatusResponse {
  stepUpActive: boolean;
  stepUpExpiresAt: string | null;
  hasPin: boolean;
}

export interface DeveloperInspectResponse {
  auditLogId: string;
  accessedAt: string;
  targetType: 'LIVE_CHAT_SESSION' | 'CUSTOMER_PII_RECORD';
  watermark: {
    viewerEmail: string;
    viewerRole: UserRole;
    timestampWib: string;
  };
  chat?: {
    sessionId: string;
    sessionRef: string;
    status: string;
    consultationType: string;
    doctorName: string;
    patientLabel: string;
    closureReason: string | null;
    messages: Array<{
      id: string;
      senderRole: string;
      senderLabel: string;
      text: string | null;
      attachmentUrl: string | null;
      createdAt: string;
      createdAtWib: string;
    }>;
  };
  pii?: {
    targetUserId: string;
    targetLabel: string;
    nik: string;
    faceImageUrl: string;
    boundAt: string;
    boundAtWib: string;
    faceRetentionUntil: string;
  };
}

export function fetchAdminStaff(adminPrefix: string, query = '') {
  return adminApi<AdminStaffResponse>(adminPrefix, `/staff${query}`);
}

export function fetchAdminPiiRequests(adminPrefix: string) {
  return adminApi<AdminPiiRequestsResponse>(adminPrefix, '/pii-requests');
}

export function fetchDeveloperStatus(adminPrefix: string) {
  return adminApi<DeveloperStatusResponse>(adminPrefix, '/developer/status');
}
