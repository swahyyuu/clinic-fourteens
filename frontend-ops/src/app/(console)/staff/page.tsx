'use client';

import type { UserRole } from '@clinic-fourteens/shared';
import {
  AlertTriangle,
  ExternalLink,
  FileUp,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  UserMinus,
  UserCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  AdminTableFilterExportPanel,
  type ActiveFilterChip,
} from '@/components/ui/AdminTableFilterExportPanel';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { formatIdr } from '@/lib/format';
import { AdminKpiStrip, type AdminKpiItem } from '../_components/AdminKpiStrip';
import { useAdminPrefix, useAdminRole, useRefreshAdminBell } from '../_components/AdminShell';
import {
  fetchAdminStaff,
  type StaffListItem,
  type StaffSpecialtyOption,
} from '../_components/admin-governance-api';
import { formatRoleLabel } from '../_components/admin-nav-config';
import { adminApi } from '../_components/admin-ops-api';
import { DoctorExperiencesEditor } from './DoctorExperiencesEditor';

interface StaffFormState {
  fullName: string;
  email: string;
  phone: string;
  role: 'DOCTOR' | 'BASIC_ADMIN' | 'ADMIN_MANAGER';
  specializationId: string;
  bio: string;
  generalChatFeeIdr: string;
  obatKerasChatFeeIdr: string;
  appointmentFeeIdr: string;
  strNumber: string;
  sipNumber: string;
  sipExpiryDate: string;
}

const EMPTY_FORM: StaffFormState = {
  fullName: '',
  email: '',
  phone: '',
  role: 'BASIC_ADMIN',
  specializationId: '',
  bio: '',
  generalChatFeeIdr: '120000',
  obatKerasChatFeeIdr: '75000',
  appointmentFeeIdr: '150000',
  strNumber: '',
  sipNumber: '',
  sipExpiryDate: '',
};

export default function AdminStaffPage() {
  const adminPrefix = useAdminPrefix();
  const actorRole = useAdminRole();
  const refreshBell = useRefreshAdminBell();
  const allowed = actorRole === 'ADMIN_MANAGER' || actorRole === 'DEVELOPER';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [kpis, setKpis] = useState({
    activeDoctors: 0,
    doctorsOnlineLembur: 0,
    activeBasicAdmins: 0,
    sipExpiring90d: 0,
  });
  const [items, setItems] = useState<StaffListItem[]>([]);
  const [specialties, setSpecialties] = useState<StaffSpecialtyOption[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [specialtyFilter, setSpecialtyFilter] = useState('');
  const [sipExpiringOnly, setSipExpiringOnly] = useState(false);

  // Create/Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffListItem | null>(null);
  const [form, setForm] = useState<StaffFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);

  // Credential PDF upload modal
  const [credTarget, setCredTarget] = useState<StaffListItem | null>(null);
  const [credType, setCredType] = useState<'str' | 'sip'>('str');
  const [credFile, setCredFile] = useState<File | null>(null);
  const [credError, setCredError] = useState<string | null>(null);
  const [credUploading, setCredUploading] = useState(false);

  // CrudConfirmModal target
  const [confirmState, setConfirmState] = useState<{
    action: 'CREATE' | 'UPDATE' | 'SUSPEND' | 'REACTIVATE';
    target?: StaffListItem;
    payload?: Record<string, unknown>;
  } | null>(null);
  const [mutating, setMutating] = useState(false);

  const formTitleId = useId();
  const credTitleId = useId();

  const load = useCallback(async () => {
    if (!adminPrefix || !allowed) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (roleFilter) params.set('role', roleFilter);
    if (statusFilter) params.set('status', statusFilter);
    if (specialtyFilter) params.set('specialty', specialtyFilter);
    if (sipExpiringOnly) params.set('sipExpiringSoon', 'true');
    if (search.trim()) params.set('search', search.trim());
    const qs = params.toString() ? `?${params.toString()}` : '';

    const res = await fetchAdminStaff(adminPrefix, qs);
    if (res.ok && res.data) {
      setKpis(res.data.kpis);
      setItems(res.data.items);
      setSpecialties(res.data.specialties);
    } else {
      setError(res.message ?? 'Unable to load staff roster.');
    }
    setLoading(false);
  }, [adminPrefix, allowed, roleFilter, statusFilter, specialtyFilter, sipExpiringOnly, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeFilters = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (roleFilter) chips.push({ key: 'role', label: 'Role', value: formatRoleLabel(roleFilter as UserRole) });
    if (statusFilter) chips.push({ key: 'status', label: 'Status', value: statusFilter });
    if (specialtyFilter) {
      const sp = specialties.find((s) => s.slug === specialtyFilter);
      chips.push({ key: 'specialty', label: 'Specialty', value: sp?.name ?? specialtyFilter });
    }
    if (sipExpiringOnly) chips.push({ key: 'sip', label: 'SIP', value: '<=90d' });
    return chips;
  }, [roleFilter, statusFilter, specialtyFilter, sipExpiringOnly, specialties]);

  const removeFilter = (key: string) => {
    if (key === 'role') setRoleFilter('');
    if (key === 'status') setStatusFilter('');
    if (key === 'specialty') setSpecialtyFilter('');
    if (key === 'sip') setSipExpiringOnly(false);
  };

  const openCreateModal = () => {
    setEditingStaff(null);
    setForm({
      ...EMPTY_FORM,
      specializationId: specialties[0]?.id ?? '',
      sipExpiryDate: '2030-12-31',
    });
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (staff: StaffListItem) => {
    setEditingStaff(staff);
    setForm({
      fullName: staff.fullName,
      email: staff.email,
      phone: staff.phone,
      role: (staff.role === 'DEVELOPER' ? 'ADMIN_MANAGER' : staff.role) as StaffFormState['role'],
      specializationId: staff.doctorProfile?.specializationId ?? specialties[0]?.id ?? '',
      bio: staff.doctorProfile?.bio ?? '',
      generalChatFeeIdr: String(staff.doctorProfile?.generalChatFeeIdr ?? 120000),
      obatKerasChatFeeIdr: String(staff.doctorProfile?.obatKerasChatFeeIdr ?? 75000),
      appointmentFeeIdr: String(staff.doctorProfile?.appointmentFeeIdr ?? 150000),
      strNumber: staff.doctorProfile?.strNumber ?? '',
      sipNumber: staff.doctorProfile?.sipNumber ?? '',
      sipExpiryDate: staff.doctorProfile?.sipExpiryDate ?? '',
    });
    setFormError(null);
    setFormOpen(true);
  };

  const validateAndPromptForm = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (form.fullName.trim().length < 2) {
      setFormError('Full name must be at least 2 characters.');
      return;
    }
    if (!editingStaff && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setFormError('Enter a valid work email address.');
      return;
    }
    if (!/^(\+62|62|0)8\d{7,12}$/.test(form.phone.trim())) {
      setFormError('Enter a valid Indonesian mobile number (e.g. 081234567890).');
      return;
    }

    const effectiveRole = editingStaff ? editingStaff.role : form.role;
    const payload: Record<string, unknown> = {
      fullName: form.fullName.trim(),
      phone: form.phone.trim(),
    };
    if (!editingStaff) {
      payload.email = form.email.trim().toLowerCase();
      payload.role = effectiveRole;
    }

    if (effectiveRole === 'DOCTOR') {
      const genFee = Number(form.generalChatFeeIdr);
      const rxFee = Number(form.obatKerasChatFeeIdr);
      const apptFee = Number(form.appointmentFeeIdr);
      if (!form.specializationId) {
        setFormError('Select a doctor specialization.');
        return;
      }
      if (!Number.isInteger(genFee) || genFee <= 0 || !Number.isInteger(rxFee) || rxFee <= 0 || !Number.isInteger(apptFee) || apptFee <= 0) {
        setFormError('Doctor consultation and appointment fees must be positive IDR integers.');
        return;
      }
      if (rxFee > genFee) {
        setFormError('Obat Keras chat fee must be less than or equal to the general chat fee.');
        return;
      }
      if (!/^\d{16}$/.test(form.strNumber.trim())) {
        setFormError('STR number must be exactly 16 numeric digits.');
        return;
      }
      if (form.sipNumber.trim().length < 3) {
        setFormError('Enter a valid Clinic Fourteens SIP number.');
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(form.sipExpiryDate.trim())) {
        setFormError('Select a valid SIP expiry date (YYYY-MM-DD).');
        return;
      }
      payload.specializationId = form.specializationId;
      payload.bio = form.bio.trim();
      payload.generalChatFeeIdr = genFee;
      payload.obatKerasChatFeeIdr = rxFee;
      payload.appointmentFeeIdr = apptFee;
      payload.strNumber = form.strNumber.trim();
      payload.sipNumber = form.sipNumber.trim();
      payload.sipExpiryDate = form.sipExpiryDate.trim();
    }

    setConfirmState({
      action: editingStaff ? 'UPDATE' : 'CREATE',
      target: editingStaff ?? undefined,
      payload,
    });
  };

  const commitStaffMutation = async () => {
    if (!confirmState) return;
    setMutating(true);
    setActionError(null);
    setSuccessMsg(null);

    let res;
    if (confirmState.action === 'CREATE') {
      res = await adminApi<{ staff: { id: string; email: string } }>(adminPrefix, '/staff', {
        method: 'POST',
        body: JSON.stringify(confirmState.payload),
      });
    } else if (confirmState.action === 'UPDATE' && confirmState.target) {
      res = await adminApi<{ staff: { id: string } }>(
        adminPrefix,
        `/staff/${confirmState.target.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(confirmState.payload),
        },
      );
    } else if (confirmState.target) {
      const nextStatus = confirmState.action === 'SUSPEND' ? 'SUSPENDED' : 'ACTIVE';
      res = await adminApi<{
        staff: { id: string; status: string };
        suspensionSummary?: {
          cancelledUnpaidAppointments: number;
          preservedPaidAppointments: number;
          preservedPaidChats: number;
        } | null;
      }>(adminPrefix, `/staff/${confirmState.target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
    }

    setMutating(false);
    setConfirmState(null);

    if (res?.ok) {
      if (confirmState.action === 'CREATE') {
        setFormOpen(false);
        setSuccessMsg('Staff account created and onboarding verification OTP queued.');
      } else if (confirmState.action === 'UPDATE') {
        setFormOpen(false);
        setSuccessMsg('Staff account details updated.');
      } else if (confirmState.action === 'SUSPEND') {
        const sum = (res.data as { suspensionSummary?: { cancelledUnpaidAppointments: number; preservedPaidAppointments: number; preservedPaidChats: number } | null })?.suspensionSummary;
        setSuccessMsg(
          sum
            ? `Doctor suspended. Cancelled ${sum.cancelledUnpaidAppointments} unpaid appointment(s); preserved ${sum.preservedPaidAppointments} paid appointment(s) and ${sum.preservedPaidChats} active paid chat(s).`
            : 'Staff account suspended and active sessions revoked.',
        );
      } else {
        setSuccessMsg('Staff account reactivated.');
      }
      await load();
      void refreshBell();
    } else {
      const msg = res?.message ?? 'Could not update staff account.';
      if (formOpen && (confirmState.action === 'CREATE' || confirmState.action === 'UPDATE')) {
        setFormError(msg);
      } else {
        setActionError(msg);
      }
    }
  };

  const openCredentialModal = (staff: StaffListItem, type: 'str' | 'sip') => {
    setCredTarget(staff);
    setCredType(type);
    setCredFile(null);
    setCredError(null);
  };

  const handleUploadCredential = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!credTarget) return;
    setCredError(null);
    if (!credFile) {
      setCredError('Select a .pdf credential file to upload.');
      return;
    }
    if (!credFile.name.toLowerCase().endsWith('.pdf')) {
      setCredError('Only .pdf files are accepted for doctor STR and SIP credentials.');
      return;
    }
    if (credFile.size > 5 * 1024 * 1024) {
      setCredError('Credential PDF must be 5 MB or smaller.');
      return;
    }

    setCredUploading(true);
    const fd = new FormData();
    fd.append('file', credFile);
    const res = await adminApi<{ credential: { uploaded: boolean; previewPath: string } }>(
      adminPrefix,
      `/staff/${credTarget.id}/credentials/${credType}`,
      {
        method: 'POST',
        body: fd,
      },
    );
    setCredUploading(false);

    if (res.ok) {
      setSuccessMsg(`${credType.toUpperCase()} PDF credential uploaded securely outside public webroot.`);
      setCredTarget(null);
      setCredFile(null);
      await load();
      void refreshBell();
    } else {
      setCredError(res.message ?? 'Credential PDF validation failed.');
    }
  };

  if (!allowed) {
    return (
      <PermissionGuardState
        title="Admin Manager or Developer access required"
        description="Staff provisioning and doctor credential management are restricted to Admin Manager and Developer accounts."
      />
    );
  }

  const kpiCards: AdminKpiItem[] = [
    {
      id: 'staff-active-doctors',
      label: 'Active Doctors',
      value: String(kpis.activeDoctors),
      trend: 'Licensed specialists on roster',
      tooltip: 'Count of active DOCTOR accounts eligible for live chat and clinic appointments.',
      onFilter: () => {
        setRoleFilter('DOCTOR');
        setStatusFilter('ACTIVE');
        setSipExpiringOnly(false);
      },
    },
    {
      id: 'staff-online-lembur',
      label: 'Doctors Online / Lembur',
      value: String(kpis.doctorsOnlineLembur),
      trend: 'Currently accepting consultations',
      tooltip: 'Active doctors currently toggled ONLINE or LEMBUR (normal fee, zero overtime surcharge).',
      tone: 'success',
    },
    {
      id: 'staff-basic-admins',
      label: 'Active Basic Admins',
      value: String(kpis.activeBasicAdmins),
      trend: 'Pharmacy & counter ops tier',
      tooltip: 'Active BASIC_ADMIN accounts with operational permissions and privacy walls.',
      onFilter: () => {
        setRoleFilter('BASIC_ADMIN');
        setStatusFilter('ACTIVE');
        setSipExpiringOnly(false);
      },
    },
    {
      id: 'staff-sip-expiring',
      label: 'SIP Expiring <=90d',
      value: String(kpis.sipExpiring90d),
      trend: kpis.sipExpiring90d > 0 ? 'Renewal .pdf upload required' : 'All SIPs valid >90 days',
      tooltip: 'Active doctors whose 5-year Clinic Fourteens SIP expires within 90 calendar days.',
      tone: kpis.sipExpiring90d > 0 ? 'warning' : 'default',
      onFilter: () => setSipExpiringOnly((prev) => !prev),
    },
  ];

  const isEditingDoctor = editingStaff?.role === 'DOCTOR';
  const showDoctorFields = editingStaff ? isEditingDoctor : form.role === 'DOCTOR';
  const isSuspendingDoctor =
    confirmState?.action === 'SUSPEND' && confirmState.target?.role === 'DOCTOR';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-cf-ink">Staff Management</h1>
          <p className="text-xs text-cf-muted">
            Provision staff accounts, manage doctor lifecycle with paid-session protection, and
            upload verified .pdf-only STR &amp; SIP credentials.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-4 py-2 text-xs font-semibold text-cf-navy shadow-card hover:bg-cf-sky-hover"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Provision Staff</span>
        </button>
      </div>

      <AdminKpiStrip items={kpiCards} />

      {actionError ? <ValidationErrorBanner message={actionError} /> : null}
      {successMsg ? (
        <div
          role="status"
          className="rounded-md border border-cf-border-strong bg-cf-cyan/70 px-4 py-2.5 text-xs font-medium text-cf-navy"
        >
          {successMsg}
        </div>
      ) : null}

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cf-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search staff by name, email, STR, or SIP"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, STR, SIP..."
              className="w-full rounded-pill border border-cf-border-strong bg-white py-2 pl-9 pr-3 text-xs text-cf-ink placeholder:text-cf-muted focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
            />
          </div>

          <AdminTableFilterExportPanel
            moduleSlug="staff"
            role={actorRole}
            isPiiTable={true}
            activeFilters={activeFilters}
            onRemoveFilter={removeFilter}
            onClearAllFilters={() => {
              setRoleFilter('');
              setStatusFilter('');
              setSpecialtyFilter('');
              setSipExpiringOnly(false);
            }}
          >
            <div>
              <label className="block text-[11px] font-semibold text-cf-muted">Role</label>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
              >
                <option value="">All Roles</option>
                <option value="DOCTOR">Doctor</option>
                <option value="BASIC_ADMIN">Basic Admin</option>
                <option value="ADMIN_MANAGER">Admin Manager</option>
                <option value="DEVELOPER">Developer</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-cf-muted">Status</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
              >
                <option value="">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="SUSPENDED">Suspended</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-cf-muted">Specialty</label>
              <select
                value={specialtyFilter}
                onChange={(e) => setSpecialtyFilter(e.target.value)}
                className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-2.5 py-1.5 text-xs text-cf-ink"
              >
                <option value="">All Specialties</option>
                {specialties.map((s) => (
                  <option key={s.id} value={s.slug}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-cf-ink">
              <input
                type="checkbox"
                checked={sipExpiringOnly}
                onChange={(e) => setSipExpiringOnly(e.target.checked)}
              />
              <span>SIP Expiring &lt;= 90 days only</span>
            </label>
          </AdminTableFilterExportPanel>
        </div>

        {loading ? (
          <LoadingSkeleton heightClass="h-56" label="Loading staff directory" />
        ) : error ? (
          <ApiErrorBanner message={error} onRetry={() => void load()} />
        ) : items.length === 0 ? (
          <EmptyState
            title="No staff accounts match your filter"
            description="Adjust your search criteria or provision a new doctor or admin account."
          />
        ) : (
          <div tabIndex={0} role="region" aria-label="Staff roster table" className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-cf-border text-cf-muted">
                  <th className="py-2 pr-3">Name &amp; Contact</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Doctor Credentials</th>
                  <th className="py-2 pr-3">Fees (Rp)</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((staff) => (
                  <tr key={staff.id} className="border-b border-cf-border last:border-b-0">
                    <td className="py-3 pr-3 align-top">
                      <p className="font-semibold text-cf-ink">{staff.fullName}</p>
                      <p className="font-mono text-[11px] text-cf-muted">{staff.email}</p>
                      <p className="font-mono text-[11px] text-cf-muted tabular-nums">
                        {staff.phone}
                      </p>
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <span className="inline-block whitespace-nowrap rounded-pill bg-cf-sky px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy">
                        {formatRoleLabel(staff.role)}
                      </span>
                      {staff.doctorProfile?.specializationName ? (
                        <p className="mt-1 text-[11px] text-cf-muted">
                          {staff.doctorProfile.specializationName}
                        </p>
                      ) : null}
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <span
                        className={`inline-block rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                          staff.status === 'ACTIVE'
                            ? 'bg-[#DCFCE7] text-[#14532D]'
                            : 'bg-[#FEE2E2] text-[#7F1D1D]'
                        }`}
                      >
                        {staff.status}
                      </span>
                      {staff.doctorProfile ? (
                        <p className="mt-1 font-mono text-[11px] text-cf-muted">
                          {staff.doctorProfile.availabilityStatus}
                        </p>
                      ) : null}
                    </td>
                    <td className="py-3 pr-3 align-top">
                      {staff.doctorProfile ? (
                        <div className="space-y-1 text-[11px]">
                          <p className="font-mono text-cf-ink tabular-nums">
                            STR: {staff.doctorProfile.strNumber}{' '}
                            <span className="text-cf-muted">(Valid Seumur Hidup)</span>
                          </p>
                          <p className="flex flex-wrap items-center gap-1.5 font-mono text-cf-ink tabular-nums">
                            <span>SIP: {staff.doctorProfile.sipNumber}</span>
                            <span
                              className={`rounded-pill px-2 py-0.5 text-[10px] font-semibold ${
                                staff.doctorProfile.sipExpiringSoon
                                  ? 'bg-cf-apricot text-cf-umber'
                                  : 'bg-cf-cyan text-cf-navy'
                              }`}
                            >
                              Exp {staff.doctorProfile.sipExpiryDate}
                            </span>
                          </p>
                          <div className="flex flex-wrap gap-2 pt-0.5">
                            {staff.doctorProfile.hasStrPdf ? (
                              <a
                                href={`/doctors/${staff.id}/credentials/str`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-cf-navy hover:underline"
                              >
                                <span>Preview STR</span>
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </a>
                            ) : (
                              <span className="text-cf-umber">STR PDF missing</span>
                            )}
                            {staff.doctorProfile.hasSipPdf ? (
                              <a
                                href={`/doctors/${staff.id}/credentials/sip`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-cf-navy hover:underline"
                              >
                                <span>Preview SIP</span>
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </a>
                            ) : (
                              <span className="text-cf-umber">SIP PDF missing</span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-cf-muted">—</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 align-top font-mono text-[11px] text-cf-ink tabular-nums">
                      {staff.doctorProfile ? (
                        <div className="space-y-0.5">
                          <p>Chat: {formatIdr(staff.doctorProfile.generalChatFeeIdr)}</p>
                          <p>Rx Chat: {formatIdr(staff.doctorProfile.obatKerasChatFeeIdr)}</p>
                          <p>Appt: {formatIdr(staff.doctorProfile.appointmentFeeIdr)}</p>
                        </div>
                      ) : (
                        <span className="text-cf-muted">—</span>
                      )}
                    </td>
                    <td className="py-3 align-top text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {staff.role === 'DOCTOR' && staff.canEdit ? (
                          <button
                            type="button"
                            onClick={() => openCredentialModal(staff, 'str')}
                            className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan/60"
                          >
                            <FileUp className="h-3 w-3" aria-hidden="true" />
                            <span>STR/SIP PDF</span>
                          </button>
                        ) : null}
                        {staff.canEdit ? (
                          <button
                            type="button"
                            onClick={() => openEditModal(staff)}
                            aria-label={`Edit ${staff.fullName}`}
                            className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan/60"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                        ) : null}
                        {staff.canSuspend ? (
                          staff.status === 'ACTIVE' ? (
                            <button
                              type="button"
                              onClick={() => setConfirmState({ action: 'SUSPEND', target: staff })}
                              className="inline-flex items-center gap-1 rounded-pill border border-[#FECACA] bg-[#FEE2E2] px-2.5 py-1 text-[11px] font-semibold text-[#7F1D1D] hover:bg-[#FECACA]"
                            >
                              <UserMinus className="h-3 w-3" aria-hidden="true" />
                              <span>Suspend</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmState({ action: 'REACTIVATE', target: staff })}
                              className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-cf-sky px-2.5 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-sky-hover"
                            >
                              <UserCheck className="h-3 w-3" aria-hidden="true" />
                              <span>Reactivate</span>
                            </button>
                          )
                        ) : !staff.canEdit ? (
                          <span className="text-[11px] text-cf-muted">Protected</span>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Staff Provisioning / Edit Modal */}
      {formOpen ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !mutating) setFormOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={formTitleId}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-cf-border-strong bg-cf-surface shadow-modal"
          >
            <div className="flex items-center justify-between border-b border-cf-border bg-cf-cyan/50 px-5 py-4">
              <h2 id={formTitleId} className="font-display text-base font-bold text-cf-ink">
                {editingStaff ? `Edit ${editingStaff.fullName}` : 'Provision New Staff Account'}
              </h2>
              <button
                type="button"
                aria-label="Close staff modal"
                onClick={() => setFormOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-cf-navy hover:bg-cf-sky"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={validateAndPromptForm} className="flex-1 space-y-4 overflow-y-auto p-5">
              {formError ? <ValidationErrorBanner message={formError} /> : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="staff-full-name" className="block text-xs font-semibold text-cf-ink">
                    Full Name
                  </label>
                  <input
                    id="staff-full-name"
                    type="text"
                    required
                    value={form.fullName}
                    onChange={(e) => setForm((p) => ({ ...p, fullName: e.target.value }))}
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                  />
                </div>
                <div>
                  <label htmlFor="staff-phone" className="block text-xs font-semibold text-cf-ink">
                    Phone Number (ID)
                  </label>
                  <input
                    id="staff-phone"
                    type="text"
                    required
                    placeholder="081234567890"
                    value={form.phone}
                    onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                    className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
                  />
                </div>
                {!editingStaff ? (
                  <>
                    <div>
                      <label htmlFor="staff-email" className="block text-xs font-semibold text-cf-ink">
                        Work Email
                      </label>
                      <input
                        id="staff-email"
                        type="email"
                        required
                        value={form.email}
                        onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                        className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                      />
                    </div>
                    <div>
                      <label htmlFor="staff-role" className="block text-xs font-semibold text-cf-ink">
                        Role Tier
                      </label>
                      <select
                        id="staff-role"
                        value={form.role}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, role: e.target.value as StaffFormState['role'] }))
                        }
                        className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                      >
                        <option value="BASIC_ADMIN">Basic Admin</option>
                        <option value="DOCTOR">Specialist Doctor</option>
                        {actorRole === 'DEVELOPER' ? (
                          <option value="ADMIN_MANAGER">Admin Manager</option>
                        ) : null}
                      </select>
                    </div>
                  </>
                ) : null}
              </div>

              {showDoctorFields ? (
                <div className="space-y-3 rounded-md border border-cf-border bg-white p-3.5">
                  <p className="text-xs font-semibold text-cf-navy">
                    Doctor Profile &amp; Credentials
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label htmlFor="doc-spec" className="block text-xs font-semibold text-cf-ink">
                        Specialty
                      </label>
                      <select
                        id="doc-spec"
                        value={form.specializationId}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, specializationId: e.target.value }))
                        }
                        className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                      >
                        {specialties.map((sp) => (
                          <option key={sp.id} value={sp.id}>
                            {sp.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="doc-str" className="block text-xs font-semibold text-cf-ink">
                        STR Number (16 digits · Valid Seumur Hidup)
                      </label>
                      <input
                        id="doc-str"
                        type="text"
                        maxLength={16}
                        value={form.strNumber}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, strNumber: e.target.value.replace(/\D/g, '') }))
                        }
                        className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
                      />
                    </div>
                    <div>
                      <label htmlFor="doc-sip" className="block text-xs font-semibold text-cf-ink">
                        Clinic Fourteens SIP Number
                      </label>
                      <input
                        id="doc-sip"
                        type="text"
                        value={form.sipNumber}
                        onChange={(e) => setForm((p) => ({ ...p, sipNumber: e.target.value }))}
                        className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
                      />
                    </div>
                    <div>
                      <label htmlFor="doc-sip-exp" className="block text-xs font-semibold text-cf-ink">
                        SIP Expiry Date (5-year cycle)
                      </label>
                      <input
                        id="doc-sip-exp"
                        type="date"
                        value={form.sipExpiryDate}
                        onChange={(e) => setForm((p) => ({ ...p, sipExpiryDate: e.target.value }))}
                        className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
                      />
                    </div>
                    <div>
                      <label htmlFor="doc-gen-fee" className="block text-xs font-semibold text-cf-ink">
                        General Chat Fee (Rp)
                      </label>
                      <input
                        id="doc-gen-fee"
                        type="number"
                        min={1}
                        value={form.generalChatFeeIdr}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, generalChatFeeIdr: e.target.value }))
                        }
                        className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
                      />
                    </div>
                    <div>
                      <label htmlFor="doc-rx-fee" className="block text-xs font-semibold text-cf-ink">
                        Obat Keras Chat Fee (Rp &lt;= General)
                      </label>
                      <input
                        id="doc-rx-fee"
                        type="number"
                        min={1}
                        value={form.obatKerasChatFeeIdr}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, obatKerasChatFeeIdr: e.target.value }))
                        }
                        className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
                      />
                    </div>
                    <div>
                      <label htmlFor="doc-appt-fee" className="block text-xs font-semibold text-cf-ink">
                        Clinic Appointment Fee (Rp)
                      </label>
                      <input
                        id="doc-appt-fee"
                        type="number"
                        min={1}
                        value={form.appointmentFeeIdr}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, appointmentFeeIdr: e.target.value }))
                        }
                        className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
                >
                  {editingStaff ? 'Review Update' : 'Review & Provision'}
                </button>
              </div>
            </form>

            {editingStaff && editingStaff.role === 'DOCTOR' ? (
              <DoctorExperiencesEditor adminPrefix={adminPrefix} doctorId={editingStaff.id} />
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Doctor .pdf-only STR / SIP Credential Upload Modal */}
      {credTarget ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0F2942]/35 p-4 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !credUploading) setCredTarget(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={credTitleId}
            className="w-full max-w-md rounded-lg border border-cf-border-strong bg-cf-surface p-5 shadow-modal"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 id={credTitleId} className="font-display text-base font-bold text-cf-ink">
                  Upload Doctor Credential (.pdf Only)
                </h2>
                <p className="text-xs text-cf-muted">{credTarget.fullName}</p>
              </div>
              <button
                type="button"
                aria-label="Close credential upload modal"
                onClick={() => setCredTarget(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-cf-navy hover:bg-cf-sky"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={(e) => void handleUploadCredential(e)} className="mt-4 space-y-4">
              {credError ? <ValidationErrorBanner message={credError} /> : null}

              <div className="flex gap-2" role="tablist" aria-label="Credential document type">
                <button
                  type="button"
                  role="tab"
                  aria-selected={credType === 'str'}
                  onClick={() => {
                    setCredType('str');
                    setCredError(null);
                  }}
                  className={`flex-1 rounded-pill border py-1.5 text-xs font-semibold ${
                    credType === 'str'
                      ? 'border-cf-navy bg-cf-sky text-cf-navy'
                      : 'border-cf-border-strong bg-white text-cf-muted'
                  }`}
                >
                  STR PDF
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={credType === 'sip'}
                  onClick={() => {
                    setCredType('sip');
                    setCredError(null);
                  }}
                  className={`flex-1 rounded-pill border py-1.5 text-xs font-semibold ${
                    credType === 'sip'
                      ? 'border-cf-navy bg-cf-sky text-cf-navy'
                      : 'border-cf-border-strong bg-white text-cf-muted'
                  }`}
                >
                  SIP PDF
                </button>
              </div>

              <div>
                <label htmlFor="cred-pdf-input" className="block text-xs font-semibold text-cf-ink">
                  Select {credType.toUpperCase()} File (.pdf, max 5 MB)
                </label>
                <input
                  id="cred-pdf-input"
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={(e) => {
                    const selected = e.target.files?.[0] ?? null;
                    setCredFile(selected);
                    setCredError(null);
                  }}
                  className="mt-1.5 block w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                />
              </div>

              <div className="flex items-start gap-2 rounded-md border border-[#F5C690] bg-cf-apricot px-3 py-2 text-[11px] text-cf-umber">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Server validates %PDF- magic bytes and rejects active script constructs. Files are
                  stored strictly outside public webroot.
                </span>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCredTarget(null)}
                  className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={credUploading}
                  className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
                >
                  {credUploading ? 'Uploading...' : `Upload ${credType.toUpperCase()} PDF`}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <CrudConfirmModal
        open={Boolean(confirmState)}
        title={
          confirmState?.action === 'CREATE'
            ? 'Confirm Staff Provisioning'
            : confirmState?.action === 'UPDATE'
              ? 'Confirm Staff Update'
              : confirmState?.action === 'SUSPEND'
                ? 'Confirm Staff Suspension'
                : 'Confirm Staff Reactivation'
        }
        description={
          confirmState?.action === 'CREATE'
            ? `Provision ${String(confirmState.payload?.email ?? '')} and queue an email OTP onboarding invitation.`
            : confirmState?.action === 'UPDATE'
              ? `Apply updates to ${confirmState.target?.fullName ?? ''}.`
              : confirmState?.action === 'SUSPEND'
                ? `Suspend ${confirmState.target?.fullName ?? ''} and revoke active sessions.`
                : `Reactivate ${confirmState?.target?.fullName ?? ''}.`
        }
        mode={confirmState?.action === 'SUSPEND' ? 'destructive' : 'routine'}
        cautionNotice={
          isSuspendingDoctor
            ? 'FR-55 Paid-Session Protection: Unpaid appointments auto-cancel (CANCELLED_SYSTEM) while already-paid live chats and confirmed appointments remain preserved with an urgent alert.'
            : undefined
        }
        impactSummary={
          isSuspendingDoctor
            ? [
                'Doctor immediately set to OFFLINE and blocked from new bookings',
                'Paid chats and confirmed clinic appointments stay protected',
                'Active Admin Manager and Developer staff receive an urgent alert',
              ]
            : undefined
        }
        requireTypedPhrase={confirmState?.action}
        confirmLabel={
          confirmState?.action === 'CREATE'
            ? 'Provision Account'
            : confirmState?.action === 'UPDATE'
              ? 'Save Changes'
              : confirmState?.action === 'SUSPEND'
                ? 'Suspend Account'
                : 'Reactivate Account'
        }
        loading={mutating}
        onConfirm={commitStaffMutation}
        onCancel={() => setConfirmState(null)}
      />

      {items.some((s) => s.doctorProfile?.sipExpiringSoon) ? (
        <div
          role="note"
          className="flex items-center gap-2 rounded-md border border-[#F5C690] bg-cf-apricot/80 px-4 py-2.5 text-xs text-cf-umber"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            One or more active doctors have a SIP expiring within 90 days. Upload renewed .pdf
            credentials to maintain clinic compliance.
          </span>
        </div>
      ) : null}
    </div>
  );
}
