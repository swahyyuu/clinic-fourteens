import type { UserRole } from '@clinic-fourteens/shared';

export type AdminAlertTone = 'warning' | 'danger';

export interface AdminNavItem {
  id: string;
  label: string;
  slug: string;
  roles: readonly UserRole[];
  live?: boolean;
  alertDot?: AdminAlertTone;
}

export interface AdminNavGroup {
  id: string;
  label: string;
  defaultExpanded?: boolean;
  roles: readonly UserRole[];
  items: readonly AdminNavItem[];
}

const ALL_STAFF: readonly UserRole[] = ['BASIC_ADMIN', 'ADMIN_MANAGER', 'DEVELOPER'];
const MANAGER_DEV: readonly UserRole[] = ['ADMIN_MANAGER', 'DEVELOPER'];
const DEV_ONLY: readonly UserRole[] = ['DEVELOPER'];

export const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = [
  {
    id: 'overview-monitoring',
    label: 'Overview & Monitoring',
    defaultExpanded: true,
    roles: ALL_STAFF,
    items: [
      { id: 'overview', label: 'Dashboard Overview', slug: 'overview', roles: ALL_STAFF, live: true },
      { id: 'notifications', label: 'Notifications', slug: 'notifications', roles: ALL_STAFF, live: true },
      {
        id: 'reconciliation-alerts',
        label: 'Reconciliation Alerts',
        slug: 'reconciliation-alerts',
        roles: MANAGER_DEV,
        live: true,
        alertDot: 'warning',
      },
      { id: 'analytics', label: 'Analytics', slug: 'analytics', roles: MANAGER_DEV, live: true },
      { id: 'reports', label: 'Reports', slug: 'reports', roles: MANAGER_DEV, live: true },
    ],
  },
  {
    id: 'pharmacy-commerce',
    label: 'Pharmacy & Commerce',
    roles: ALL_STAFF,
    items: [
      { id: 'orders', label: 'Orders Ops', slug: 'orders', roles: ALL_STAFF, live: true },
      { id: 'pickup-slips', label: 'Pickup Slips Counter', slug: 'pickup-slips', roles: ALL_STAFF, live: true },
      { id: 'couriers', label: 'Couriers Ops', slug: 'couriers', roles: ALL_STAFF, live: true },
      {
        id: 'products',
        label: 'Products & Inventory',
        slug: 'products',
        roles: ALL_STAFF,
        live: true,
        alertDot: 'warning',
      },
      { id: 'coupons', label: 'Coupons (OTC Only)', slug: 'coupons', roles: ALL_STAFF, live: true },
      {
        id: 'reviews',
        label: 'Review Moderation',
        slug: 'reviews',
        roles: ALL_STAFF,
        live: true,
        alertDot: 'warning',
      },
    ],
  },
  {
    id: 'clinical-care',
    label: 'Clinical & Care Ops',
    roles: ALL_STAFF,
    items: [
      {
        id: 'appointments-consults',
        label: 'Appointments & Consultations',
        slug: 'clinical-ops',
        roles: ALL_STAFF,
        live: true,
      },
      {
        id: 'tickets',
        label: 'Support Tickets',
        slug: 'tickets',
        roles: ALL_STAFF,
        live: true,
        alertDot: 'danger',
      },
    ],
  },
  {
    id: 'content-seo',
    label: 'Content & SEO',
    roles: ALL_STAFF,
    items: [
      { id: 'articles', label: 'SEO Health Articles', slug: 'articles', roles: ALL_STAFF, live: true },
    ],
  },
  {
    id: 'master-data',
    label: 'Master Data',
    roles: ALL_STAFF,
    items: [
      { id: 'md-categories', label: 'Medicine Categories', slug: 'master-data/categories', roles: ALL_STAFF, live: true },
      { id: 'md-classes', label: 'Drug Classifications', slug: 'master-data/drug-classifications', roles: ALL_STAFF, live: true },
      { id: 'md-forms', label: 'Dosage Forms', slug: 'master-data/dosage-forms', roles: ALL_STAFF, live: true },
      { id: 'md-manufacturers', label: 'Manufacturers', slug: 'master-data/manufacturers', roles: ALL_STAFF, live: true },
      { id: 'md-specialties', label: 'Doctor Specializations', slug: 'master-data/specializations', roles: ALL_STAFF, live: true },
    ],
  },
  {
    id: 'governance-security',
    label: 'Governance & Security',
    roles: MANAGER_DEV,
    items: [
      { id: 'staff', label: 'Staff Management', slug: 'staff', roles: MANAGER_DEV, live: true },
      { id: 'discounts', label: 'Consultation Discounts', slug: 'discounts', roles: MANAGER_DEV, live: true },
      { id: 'pii-requests', label: 'PII Requests', slug: 'pii-requests', roles: MANAGER_DEV, live: true },
    ],
  },
  {
    id: 'audit-logs',
    label: 'Audit Logs',
    roles: MANAGER_DEV,
    items: [
      { id: 'audit-orders', label: 'Orders Audit', slug: 'audit/orders', roles: MANAGER_DEV, live: true },
      { id: 'audit-couriers', label: 'Couriers Audit', slug: 'audit/couriers', roles: MANAGER_DEV, live: true },
      { id: 'audit-products', label: 'Products Audit', slug: 'audit/products', roles: MANAGER_DEV, live: true },
      { id: 'audit-tickets', label: 'Support Tickets Audit', slug: 'audit/tickets', roles: MANAGER_DEV, live: true },
      { id: 'audit-coupons', label: 'Coupons Audit', slug: 'audit/coupons', roles: MANAGER_DEV, live: true },
      { id: 'audit-articles', label: 'SEO Articles Audit', slug: 'audit/articles', roles: MANAGER_DEV, live: true },
      { id: 'audit-live-chats', label: 'Live Chat Audit', slug: 'audit/live-chats', roles: MANAGER_DEV, live: true },
      {
        id: 'audit-developer',
        label: 'Developer Access Audit',
        slug: 'audit/developer-access',
        roles: DEV_ONLY,
        live: true,
      },
    ],
  },
];

export const ADMIN_BELL_CATEGORIES_BY_ROLE: Record<UserRole, readonly string[]> = {
  CUSTOMER: [],
  DOCTOR: [],
  BASIC_ADMIN: ['Orders', 'Couriers', 'Tickets', 'Pharmacy Ops', 'Editorial', 'Inventory Alerts'],
  ADMIN_MANAGER: [
    'Orders',
    'Couriers',
    'Tickets',
    'Pharmacy Ops',
    'Editorial',
    'Inventory Alerts',
    'Approvals',
    'Staff & SIP',
    'PII & Audit',
  ],
  DEVELOPER: [
    'Orders',
    'Couriers',
    'Tickets',
    'Pharmacy Ops',
    'Editorial',
    'Inventory Alerts',
    'Approvals',
    'Staff & SIP',
    'PII & Audit',
  ],
};

export function filterAdminNavByRole(role: UserRole): AdminNavGroup[] {
  const result: AdminNavGroup[] = [];
  for (const group of ADMIN_NAV_GROUPS) {
    if (!group.roles.includes(role)) continue;
    const items = group.items.filter((item) => item.roles.includes(role));
    if (items.length > 0) {
      result.push({ ...group, items });
    }
  }
  return result;
}

export function getGroupAlertTone(
  group: AdminNavGroup,
  liveDots: Record<string, number> = {},
): AdminAlertTone | null {
  const hasLiveCount = (liveDots[group.id] ?? 0) > 0;
  if (hasLiveCount && group.items.some((i) => i.alertDot === 'danger')) return 'danger';
  if (hasLiveCount) return 'warning';
  return null;
}

export function findActiveGroupId(
  groups: readonly AdminNavGroup[],
  pathname: string,
  adminPrefix: string,
): string | null {
  const base = adminPrefix ? `/` : '/';
  if (!pathname.startsWith(base)) return null;
  const rel = pathname.slice(base.length);
  for (const group of groups) {
    if (group.items.some((item) => rel === item.slug || rel.startsWith(`${item.slug}/`))) {
      return group.id;
    }
  }
  return null;
}

export function formatRoleLabel(role: UserRole): string {
  switch (role) {
    case 'BASIC_ADMIN':
      return 'Basic Admin';
    case 'ADMIN_MANAGER':
      return 'Admin Manager';
    case 'DEVELOPER':
      return 'Developer';
    default:
      return role;
  }
}
