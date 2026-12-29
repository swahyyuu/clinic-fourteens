import type { DrugClassification } from '@clinic-fourteens/shared';
import type { PrescriptionDetail } from './pharmacy-api';

export interface DoctorStampInfo {
  fullName: string;
  specialty: string;
  strNumber: string;
  strValidityLabel: string;
  sipNumber: string;
  sipExpiryDate: string;
  hasSignatureStamp: boolean;
  signatureUrl?: string | null;
}

export interface EligibleConsultationItem {
  id: string;
  sessionRef: string;
  patientName: string;
  consultationType: 'GENERAL_SPECIALIST' | 'OBAT_KERAS_PRODUCT';
  status: string;
  triggerProductId: string | null;
  triggerProductName: string | null;
  hasEPrescription: boolean;
  createdAt: string;
  createdAtWib: string;
}

export interface DoctorIssuedPrescriptionItem {
  id: string;
  pickupRefId: string;
  consultationSessionId: string;
  patientName: string;
  status: string;
  hasObatKeras: boolean;
  clinicalNotes: string | null;
  issuedAt: string;
  issuedAtWib: string;
  expiresAt: string;
  expiresAtWib: string;
  signatureVerified: boolean;
  signingKeyId: string;
  kycVerified: boolean;
  redeemedAt: string | null;
  voidReason: string | null;
  canVoid: boolean;
  items: Array<{
    id: string;
    productId: string;
    slug: string;
    name: string;
    priceIdr: string;
    bpomNie: string;
    classification: { code: DrugClassification; label: string };
    prescribedQty: number;
    dosageInstructions: string;
    availableStock: number;
  }>;
}

export interface ClinicCounterInfo {
  name: string;
  address: string;
  hours: string;
  note: string;
}

export interface PickupSlipDetail extends PrescriptionDetail {
  qrPayload: string;
  qrMatrix: number[][];
  clinicInfo: ClinicCounterInfo;
}

export function formatRxCountdown(expiresAtIso: string, nowMs: number): string {
  const diffMs = new Date(expiresAtIso).getTime() - nowMs;
  if (diffMs <= 0) return 'Expired';
  const totalSec = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  return `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m remaining`;
}
