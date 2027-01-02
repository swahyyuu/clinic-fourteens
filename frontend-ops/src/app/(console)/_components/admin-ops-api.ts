import type { UserRole } from '@clinic-fourteens/shared';
import { apiRequest } from '@/lib/auth-api';

export interface AdminOverviewResponse {
  role: UserRole;
  staffName: string;
  firstTimeGreeting: boolean;
  kpis: Array<{
    id: string;
    label: string;
    value?: number;
    valueIdr?: number;
    trend: string;
    tooltip: string;
    tone: 'default' | 'warning' | 'danger' | 'success';
  }>;
  quickAlerts: {
    expiringBatches90d: number;
    pendingPickupSlips: number;
    openUupdpTickets: number;
    pendingArticleReviews?: number;
    sipExpiring90d?: number;
    openReconciliationAlerts?: number;
  };
  recentActivity: Array<{
    id: string;
    ref: string;
    type: 'ORDER' | 'TICKET';
    label: string;
    actorLabel: string;
    amountIdr: number | null;
    status: string;
    timestamp: string;
    timestampWib: string;
  }>;
  sidebarAlertDots: Record<string, number>;
}

export interface AdminNotificationItem {
  id: string;
  category: string;
  title: string;
  body: string;
  targetUrl: string | null;
  readAt: string | null;
  isRead: boolean;
  createdAt: string;
  createdAtWib: string;
}

export interface AdminNotificationsResponse {
  categories: string[];
  unreadByCategory: Record<string, number>;
  totalUnread: number;
  sidebarAlertDots: Record<string, number>;
  items: AdminNotificationItem[];
}

export interface AdminOrderListItem {
  id: string;
  orderRef: string;
  customerLabel: string;
  placedByRole?: 'CUSTOMER' | 'DOCTOR' | string;
  fulfillmentMode: string;
  courierCode: string | null;
  trackingNumber: string | null;
  grandTotalIdr: number;
  status: string;
  hasEPrescription: boolean;
  paidAt: string | null;
  createdAt: string;
  createdAtWib: string;
}

export interface AdminOrdersResponse {
  kpis: {
    awaitingPacking: number;
    readyForPickup: number;
    inDelivery: number;
    unpaidExpiredCancelled7d: number;
  };
  pagination: { page: number; pageSize: number; total: number };
  items: AdminOrderListItem[];
}

export interface AdminOrderDetail {
  id: string;
  orderRef: string;
  customerLabel: string;
  placedByRole?: 'CUSTOMER' | 'DOCTOR' | string;
  fulfillmentMode: string;
  courierCode: string | null;
  trackingNumber: string | null;
  destination: {
    city: string | null;
    district: string | null;
    postalCode: string | null;
    streetAddress: string | null;
  };
  otcSubtotalIdr: number;
  rxSubtotalIdr: number;
  couponDiscountIdr: number;
  shippingFeeIdr: number;
  grandTotalIdr: number;
  status: string;
  allowedNextStatuses: string[];
  ePrescriptionVerified: boolean;
  ePrescriptionRef: string | null;
  ePrescriptionStatus: string | null;
  paidAt: string | null;
  createdAtWib: string;
  items: Array<{
    id: string;
    productName: string;
    bpomNie: string;
    batchLotCode: string;
    batchExpiryDate: string;
    quantity: number;
    unitPriceIdr: number;
    lineTotalIdr: number;
    isObatKeras: boolean;
  }>;
}

export interface AdminPickupSlipListItem {
  id: string;
  pickupRefId: string;
  status: string;
  patientLabel: string;
  doctorName: string;
  kycVerified: boolean;
  issuedAt: string;
  expiresAt: string;
  expiresAtWib: string;
  redeemedAt: string | null;
  voidReason: string | null;
}

export interface AdminPickupSlipLookup {
  id: string;
  pickupRefId: string;
  status: string;
  patientLabel: string;
  doctorName: string;
  strNumber: string;
  strValidityLabel: string;
  sipNumber: string;
  kycVerified: boolean;
  issuedAt: string;
  expiresAt: string;
  expiresAtWib: string;
  redeemedAt: string | null;
  voidReason: string | null;
  items: Array<{
    id: string;
    productName: string;
    bpomNie: string;
    prescribedQty: number;
    dosageInstructions: string;
  }>;
}

export interface AdminPickupSlipsResponse {
  kpis: {
    activeUnredeemed: number;
    redeemedToday: number;
    expiring48h: number;
    voidedExpired7d: number;
  };
  pagination: { page: number; pageSize: number; total: number };
  items: AdminPickupSlipListItem[];
}

export interface AdminCourierService {
  id: string;
  code: string;
  displayName: string;
  fulfillmentMode: 'REGULAR' | 'INSTANT' | 'SAME_DAY' | 'CLINIC_SELF_PICKUP';
  baseRateIdr: number;
  etaLabel: string;
  logoSlot: 'REGULAR' | 'INSTANT' | 'SAME_DAY' | 'CLINIC_SELF_PICKUP';
  isActive: boolean;
  updatedAt: string;
}

export interface AdminShipmentItem {
  orderId: string;
  orderRef: string;
  customerLabel: string;
  fulfillmentMode: string;
  courierCode: string | null;
  trackingNumber: string | null;
  status: string;
  delayed: boolean;
  updatedAt: string;
  updatedAtWib: string;
}

export interface AdminCouriersResponse {
  kpis: {
    activeCouriers: number;
    instantInTransit: number;
    regularInTransit: number;
    delayedShipments: number;
  };
  services: AdminCourierService[];
  shipments: AdminShipmentItem[];
}

export interface AdminClinicalOpsOverview {
  kpis: {
    pendingDoctorConfirm: number;
    awaitingPayment24h: number;
    liveChatsActive: number;
    doctorsBusyCap: number;
  };
}

export interface AdminAppointmentOpsItem {
  id: string;
  appointmentRef: string;
  patientLabel: string;
  doctorName: string;
  specialty: string;
  slotStartAt: string;
  slotEndAt: string;
  slotLabelWib: string;
  feeIdr: number;
  status: string;
  allowedNextStatuses: string[];
}

export interface AdminChatMetadataItem {
  sessionId: string;
  sessionRef: string;
  doctorName: string;
  specialty: string;
  patientLabel: string;
  consultationType: string;
  feeIdr: number;
  paymentTimestamp: string;
  status: string;
  startedAt: string | null;
  wrapUpAt: string | null;
  closureReason: string | null;
  doctorBusyLoad: string;
  hasEPrescription: boolean;
}

export interface AdminTicketListItem {
  id: string;
  ticketRef: string;
  customerLabel: string;
  category: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  status: string;
  linkedRefId: string | null;
  subject: string;
  slaDueAt: string | null;
  isUupdpPrivacy: boolean;
  createdAt: string;
  updatedAtWib: string;
}

export interface AdminTicketsResponse {
  kpis: {
    openTickets: number;
    uupdpSlaActive: number;
    urgentHighPriority: number;
    resolved7d: number;
  };
  pagination: { page: number; pageSize: number; total: number };
  items: AdminTicketListItem[];
}

export interface AdminTicketDetail {
  id: string;
  ticketRef: string;
  customerLabel: string;
  category: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  status: string;
  linkedRefId: string | null;
  subject: string;
  slaDueAt: string | null;
  isUupdpPrivacy: boolean;
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    id: string;
    senderName: string;
    senderRole: string;
    isInternal: boolean;
    body: string;
    attachmentUrls: string[];
    createdAt: string;
    createdAtWib: string;
  }>;
}

export interface AdminReconAlertItem {
  id: string;
  paymentTxId: string;
  targetType: string;
  targetId: string;
  method: string;
  amountIdr: number;
  reason: string;
  status: string;
  resolutionNote: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  createdAt: string;
  createdAtWib: string;
}

export interface AdminReconAlertsResponse {
  kpis: {
    openAlerts: number;
    reconciledAlerts: number;
    totalAlerts: number;
  };
  items: AdminReconAlertItem[];
}

export function adminApi<T>(_adminPrefix: string, subPath: string, options?: RequestInit) {
  return apiRequest<T>(`/api/ops${subPath}`, options);
}
