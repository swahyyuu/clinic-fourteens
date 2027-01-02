'use client';

import { formatIdr } from '@clinic-fourteens/shared';
import {
  Clock,
  ExternalLink,
  FileCheck2,
  Loader2,
  Save,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';

interface CredentialSubmissionItem {
  id: string;
  credentialType: 'STR' | 'SIP';
  licenseNumber: string | null;
  status: 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
  submittedAt: string;
  submittedAtWib: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  previewUrl: string;
}

interface DoctorProfileData {
  doctorId: string;
  fullName: string;
  email: string;
  phone: string;
  specialtyName: string;
  bio: string;
  generalChatFeeIdr: string;
  obatKerasChatFeeIdr: string;
  appointmentFeeIdr: string;
  signatureUrl: string | null;
  activeCredentials: {
    str: {
      type: 'STR';
      licenseNumber: string;
      validityLabel: string;
      previewUrl: string;
    };
    sip: {
      type: 'SIP';
      licenseNumber: string;
      expiryDate: string;
      previewUrl: string;
    };
  };
  experiences: Array<{
    id: string;
    institution: string;
    roleTitle: string;
    startYear: number;
    endYear: number | null;
  }>;
  credentialSubmissions: CredentialSubmissionItem[];
}

const MAX_PDF_BYTES = 5 * 1024 * 1024;

function getSubmissionBadge(status: CredentialSubmissionItem['status']) {
  if (status === 'APPROVED') {
    return { label: 'Approved', className: 'bg-[#DCFCE7] text-[#14532D]' };
  }
  if (status === 'REJECTED') {
    return { label: 'Rejected', className: 'bg-[#FEE2E2] text-[#7F1D1D]' };
  }
  return { label: 'Pending Admin Review', className: 'bg-cf-apricot text-cf-umber' };
}

export default function DoctorProfilePage() {
  const toast = useToast();
  const [data, setData] = useState<DoctorProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [bio, setBio] = useState('');
  const [savingBio, setSavingBio] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);

  const [credType, setCredType] = useState<'STR' | 'SIP'>('SIP');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const [uploadingCred, setUploadingCred] = useState(false);
  const [credError, setCredError] = useState<string | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiRequest<DoctorProfileData>('/api/doctor/profile');
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load doctor profile settings.');
      return;
    }
    setData(res.data);
    setBio(res.data.bio);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveBio = async (event: FormEvent) => {
    event.preventDefault();
    setBioError(null);
    const trimmed = bio.trim();
    if (trimmed.length < 10 || trimmed.length > 1500) {
      setBioError('Biography must be between 10 and 1500 characters.');
      return;
    }
    setSavingBio(true);
    const res = await apiRequest<{ bio: string }>('/api/doctor/profile', {
      method: 'PATCH',
      body: JSON.stringify({ bio: trimmed }),
    });
    setSavingBio(false);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Could not save profile biography.';
      setBioError(msg);
      toast.error('Profile save failed', msg);
      return;
    }
    setData((prev) => (prev ? { ...prev, bio: res.data!.bio } : prev));
    toast.success('Profile updated', 'Your public biography has been saved.');
  };

  const handlePdfPick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setCredError(null);
    if (!file) {
      setSelectedPdf(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.pdf') || file.type !== 'application/pdf') {
      setCredError('Only clean .pdf credential files (application/pdf) are accepted.');
      event.target.value = '';
      setSelectedPdf(null);
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setCredError('Credential PDF must be 5 MB or smaller.');
      event.target.value = '';
      setSelectedPdf(null);
      return;
    }
    setSelectedPdf(file);
  };

  const handleUploadCredential = async (event: FormEvent) => {
    event.preventDefault();
    setCredError(null);
    if (!selectedPdf) {
      setCredError('Select a .pdf STR or SIP credential file to submit.');
      return;
    }

    const formData = new FormData();
    formData.append('credentialType', credType);
    if (licenseNumber.trim()) {
      formData.append('licenseNumber', licenseNumber.trim());
    }
    formData.append('file', selectedPdf);

    setUploadingCred(true);
    const res = await apiRequest<CredentialSubmissionItem>('/api/doctor/credentials', {
      method: 'POST',
      body: formData,
    });
    setUploadingCred(false);
    if (!res.ok || !res.data) {
      const msg = res.message ?? 'Credential upload failed validation.';
      setCredError(msg);
      toast.error('Credential upload failed', msg);
      return;
    }

    setSelectedPdf(null);
    setLicenseNumber('');
    if (pdfInputRef.current) pdfInputRef.current.value = '';
    toast.success(
      `${res.data.credentialType} submitted for review`,
      'Your existing verified license remains active until Admin approval.',
    );
    await load();
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <LoadingSkeleton heightClass="h-28" label="Loading doctor profile header" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <LoadingSkeleton heightClass="h-64" label="Loading profile details form" />
          <LoadingSkeleton heightClass="h-64" label="Loading credential submissions" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return <ApiErrorBanner message={error ?? 'Error loading doctor profile.'} onRetry={() => void load()} />;
  }

  return (
    <div className="space-y-6" data-testid="doctor-profile-page">
      <section className="rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-pill bg-[#DCFCE7] px-2.5 py-0.5 text-xs font-semibold text-[#14532D]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Verified Clinician</span>
            </span>
            <h1 className="mt-2 font-display text-2xl font-bold text-cf-ink">{data.fullName}</h1>
            <p className="mt-0.5 text-sm text-cf-muted">
              {data.specialtyName} · {data.email} · {data.phone}
            </p>
          </div>

          <dl className="grid grid-cols-3 gap-3 text-right text-xs">
            <div className="rounded-md border border-cf-border bg-white px-3 py-2">
              <dt className="text-[11px] text-cf-muted">Live Chat</dt>
              <dd className="mt-0.5 font-mono font-semibold text-cf-ink tabular-nums">
                {formatIdr(data.generalChatFeeIdr)}
              </dd>
            </div>
            <div className="rounded-md border border-cf-border bg-white px-3 py-2">
              <dt className="text-[11px] text-cf-muted">Obat Keras Chat</dt>
              <dd className="mt-0.5 font-mono font-semibold text-cf-ink tabular-nums">
                {formatIdr(data.obatKerasChatFeeIdr)}
              </dd>
            </div>
            <div className="rounded-md border border-cf-border bg-white px-3 py-2">
              <dt className="text-[11px] text-cf-muted">Appointment</dt>
              <dd className="mt-0.5 font-mono font-semibold text-cf-ink tabular-nums">
                {formatIdr(data.appointmentFeeIdr)}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Editable non-regulated profile fields */}
        <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
          <h2 className="font-display text-base font-bold text-cf-ink">Public Profile Biography</h2>
          <p className="mt-1 text-xs text-cf-muted">
            Edit your patient-facing clinical bio. Consultation fees, role, and verified STR/SIP
            status are regulated and managed strictly by Clinic Fourteens Admin.
          </p>

          <form onSubmit={(e) => void handleSaveBio(e)} className="mt-4 space-y-3">
            <div>
              <label htmlFor="doctor-profile-bio" className="block text-xs font-semibold text-cf-ink">
                Biography (10–1500 characters)
              </label>
              <textarea
                id="doctor-profile-bio"
                data-testid="doctor-profile-bio-input"
                rows={6}
                maxLength={1500}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white p-3 text-xs leading-relaxed text-cf-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy"
              />
              <p className="mt-1 text-right font-mono text-[11px] text-cf-muted tabular-nums">
                {bio.trim().length} / 1500
              </p>
            </div>

            {bioError ? <ValidationErrorBanner message={bioError} /> : null}

            <button
              type="submit"
              disabled={savingBio}
              data-testid="doctor-profile-save-btn"
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-60"
            >
              {savingBio ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Save Biography</span>
            </button>
          </form>

          {data.experiences.length > 0 ? (
            <div className="mt-6 border-t border-cf-border pt-4">
              <h3 className="font-display text-sm font-bold text-cf-ink">Work Experience</h3>
              <ul className="mt-2 space-y-2">
                {data.experiences.map((exp) => (
                  <li
                    key={exp.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-cf-border bg-white px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-cf-ink">{exp.roleTitle}</p>
                      <p className="text-cf-muted">{exp.institution}</p>
                    </div>
                    <span className="font-mono text-[11px] text-cf-navy tabular-nums">
                      {exp.startYear}–{exp.endYear ?? 'Present'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {/* Verified STR/SIP preview details & re-upload submission */}
        <section className="space-y-5 rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
          <div>
            <h2 className="font-display text-base font-bold text-cf-ink">
              Active Verified Credentials (View-Only Inline)
            </h2>
            <p className="mt-1 text-xs text-cf-muted">
              Re-uploading a new STR or SIP stages a pending Admin review and never overwrites your
              active verified license until approved.
            </p>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-cf-border bg-white p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-cf-navy">
                    <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    STR
                  </span>
                  <span className="rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#14532D]">
                    Verified
                  </span>
                </div>
                <p className="mt-1.5 font-mono text-xs font-semibold text-cf-ink tabular-nums">
                  {data.activeCredentials.str.licenseNumber}
                </p>
                <p className="mt-0.5 text-[11px] text-cf-muted">
                  {data.activeCredentials.str.validityLabel}
                </p>
                <a
                  href={data.activeCredentials.str.previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="doctor-preview-active-str"
                  className="mt-2.5 inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3 py-1 text-[11px] font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover"
                >
                  <span>Preview Inline PDF</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>

              <div className="rounded-md border border-cf-border bg-white p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-cf-navy">
                    <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    SIP
                  </span>
                  <span className="rounded-pill bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#14532D]">
                    Verified
                  </span>
                </div>
                <p className="mt-1.5 font-mono text-xs font-semibold text-cf-ink tabular-nums">
                  {data.activeCredentials.sip.licenseNumber}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-cf-muted tabular-nums">
                  Valid until {data.activeCredentials.sip.expiryDate}
                </p>
                <a
                  href={data.activeCredentials.sip.previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="doctor-preview-active-sip"
                  className="mt-2.5 inline-flex items-center gap-1 rounded-pill bg-cf-sky px-3 py-1 text-[11px] font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover"
                >
                  <span>Preview Inline PDF</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleUploadCredential(e)}
            className="space-y-3 border-t border-cf-border pt-4"
          >
            <h3 className="font-display text-sm font-bold text-cf-ink">
              Submit Updated STR / SIP PDF (Pending Admin Review)
            </h3>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="cred-type-select" className="block text-xs font-semibold text-cf-ink">
                  Credential Type
                </label>
                <select
                  id="cred-type-select"
                  value={credType}
                  onChange={(e) => setCredType(e.target.value as 'STR' | 'SIP')}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 text-xs text-cf-ink"
                >
                  <option value="SIP">SIP (Surat Izin Praktik)</option>
                  <option value="STR">STR (Surat Tanda Registrasi)</option>
                </select>
              </div>
              <div>
                <label htmlFor="cred-license-input" className="block text-xs font-semibold text-cf-ink">
                  New License Number (optional)
                </label>
                <input
                  id="cred-license-input"
                  type="text"
                  maxLength={40}
                  value={licenseNumber}
                  onChange={(e) => setLicenseNumber(e.target.value)}
                  placeholder={credType === 'STR' ? '16-digit STR number' : 'SIP reference number'}
                  className="mt-1 w-full rounded-md border border-cf-border-strong bg-white px-3 py-2 font-mono text-xs text-cf-ink"
                />
              </div>
            </div>

            <div>
              <label htmlFor="cred-pdf-input" className="block text-xs font-semibold text-cf-ink">
                PDF Document (max 5 MB, .pdf only)
              </label>
              <input
                ref={pdfInputRef}
                id="cred-pdf-input"
                type="file"
                accept="application/pdf,.pdf"
                onChange={handlePdfPick}
                className="mt-1 block w-full text-xs text-cf-muted file:mr-3 file:rounded-pill file:border-0 file:bg-cf-cyan file:px-3.5 file:py-1.5 file:text-xs file:font-semibold file:text-cf-navy"
              />
            </div>

            {credError ? <ValidationErrorBanner message={credError} /> : null}

            <button
              type="submit"
              disabled={uploadingCred}
              data-testid="doctor-credential-submit-btn"
              className="inline-flex items-center gap-1.5 rounded-pill bg-cf-apricot px-5 py-2 text-xs font-semibold text-cf-umber hover:bg-cf-apricot-hover disabled:opacity-60"
            >
              {uploadingCred ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Submit for Admin Review</span>
            </button>
          </form>

          <div className="border-t border-cf-border pt-4">
            <h3 className="font-display text-sm font-bold text-cf-ink">
              Submission History ({data.credentialSubmissions.length})
            </h3>
            {data.credentialSubmissions.length === 0 ? (
              <EmptyState
                className="mt-2"
                icon={<Clock className="h-4 w-4" aria-hidden="true" />}
                title="No re-upload submissions yet"
                description="Updated STR or SIP submissions awaiting Admin review will appear here."
              />
            ) : (
              <ul className="mt-2.5 space-y-2" data-testid="doctor-credential-history">
                {data.credentialSubmissions.map((sub) => {
                  const badge = getSubmissionBadge(sub.status);
                  return (
                    <li
                      key={sub.id}
                      data-testid={`credential-submission-${sub.id}`}
                      className="rounded-md border border-cf-border bg-white p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-cf-navy">{sub.credentialType}</span>
                          <span className={`rounded-pill px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                            {badge.label}
                          </span>
                          {sub.licenseNumber ? (
                            <span className="font-mono text-[11px] text-cf-ink tabular-nums">
                              {sub.licenseNumber}
                            </span>
                          ) : null}
                        </div>
                        <a
                          href={sub.previewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-cf-cyan/40 px-2.5 py-0.5 text-[11px] font-semibold text-cf-navy no-underline hover:bg-cf-sky"
                        >
                          <span>Preview</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-cf-muted tabular-nums">
                        Submitted {sub.submittedAtWib}
                      </p>
                      {sub.reviewNote ? (
                        <p className="mt-1 rounded bg-cf-surface px-2 py-1 text-[11px] text-cf-ink">
                          Admin note: {sub.reviewNote}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
