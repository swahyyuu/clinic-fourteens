'use client';

import { indonesianPhoneSchema } from '@clinic-fourteens/shared';
import { Camera, CheckCircle2, Stethoscope, User } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest, type AuthUser } from '@/lib/auth-api';
import { ProfileSecuritySections } from './_components/ProfileSecuritySections';

export default function AccountProfilePage() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState('');
  const [unauthorized, setUnauthorized] = useState(false);
  const [profile, setProfile] = useState<AuthUser | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [dob, setDob] = useState('');
  const [validationError, setValidationError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [confirmAvatarOpen, setConfirmAvatarOpen] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setApiError('');
    setUnauthorized(false);
    const res = await apiRequest<{ profile: AuthUser }>('/api/account/profile');
    if (res.status === 401) {
      setUnauthorized(true);
      setLoading(false);
      return;
    }
    if (!res.ok || !res.data?.profile) {
      setApiError(res.message ?? 'Unable to load your profile.');
      setLoading(false);
      return;
    }
    const p = res.data.profile;
    setProfile(p);
    setFullName(p.fullName);
    setPhone(p.phone);
    setDob(p.dob ?? '');
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handlePrepareSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError('');
    setSuccessMsg('');
    if (fullName.trim().length < 2 || fullName.trim().length > 100) {
      setValidationError('Full name must be between 2 and 100 characters.');
      return;
    }
    const phoneCheck = indonesianPhoneSchema.safeParse(phone);
    if (!phoneCheck.success) {
      setValidationError(phoneCheck.error.issues[0]?.message ?? 'Enter a valid Indonesian phone number.');
      return;
    }
    setConfirmSaveOpen(true);
  };

  const handleCommitSave = async () => {
    setSaving(true);
    setValidationError('');
    const phoneCheck = indonesianPhoneSchema.safeParse(phone);
    const res = await apiRequest<{ profile: AuthUser }>('/api/account/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        fullName: fullName.trim(),
        phone: phoneCheck.success ? phoneCheck.data : phone.trim(),
        dob: dob.trim() ? dob.trim() : null,
      }),
    });
    setSaving(false);
    setConfirmSaveOpen(false);
    if (!res.ok || !res.data?.profile) {
      const msg = res.message ?? 'Unable to save profile changes.';
      setValidationError(msg);
      toast.error('Profile update failed', msg);
      return;
    }
    setProfile(res.data.profile);
    setFullName(res.data.profile.fullName);
    setPhone(res.data.profile.phone);
    setDob(res.data.profile.dob ?? '');
    setSuccessMsg('Profile updated successfully.');
    toast.success('Profile updated', 'Your personal information has been saved.');
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    setValidationError('');
    setSuccessMsg('');
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setValidationError('Avatar image must be 5 MB or smaller.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setConfirmAvatarOpen(true);
  };

  const handleUploadAvatar = async () => {
    if (!selectedFile) return;
    setUploadingAvatar(true);
    setValidationError('');
    const formData = new FormData();
    formData.append('avatar', selectedFile);
    const res = await apiRequest<{ avatarUrl: string; profile: AuthUser }>('/api/account/avatar', {
      method: 'POST',
      body: formData,
    });
    setUploadingAvatar(false);
    setConfirmAvatarOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!res.ok || !res.data?.profile) {
      const msg = res.message ?? 'Only valid JPEG, PNG, or WebP images under 5 MB are accepted.';
      setValidationError(msg);
      toast.error('Avatar upload failed', msg);
      setSelectedFile(null);
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
      return;
    }
    setProfile(res.data.profile);
    setSelectedFile(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setSuccessMsg('Avatar converted to EXIF-stripped WebP and updated.');
    toast.success('Avatar updated', 'Your profile photo was converted to WebP and saved.');
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-32" label="Loading profile avatar" />
        <LoadingSkeleton heightClass="h-64" label="Loading profile details" />
      </div>
    );
  }

  if (unauthorized) {
    return (
      <PermissionGuardState
        action={
          <Link
            href="/login?next=/account/profile"
            className="inline-flex rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy"
          >
            Sign In
          </Link>
        }
      />
    );
  }

  if (apiError || !profile) {
    return <ApiErrorBanner message={apiError || 'Unable to load profile.'} onRetry={() => void loadProfile()} />;
  }

  const displayAvatar = previewUrl ?? profile.avatarUrl;

  return (
    <div className="space-y-6">
      {successMsg ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-cf-border-strong bg-[#DCFCE7] px-4 py-2.5 text-sm font-medium text-[#14532D]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      ) : null}

      {validationError ? <ValidationErrorBanner message={validationError} /> : null}

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border border-cf-border-strong bg-cf-cyan flex items-center justify-center">
              {displayAvatar ? (
                <img
                  src={displayAvatar}
                  alt={`${profile.fullName} profile avatar`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <User className="h-7 w-7 text-cf-navy" aria-hidden="true" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-cf-ink">{profile.fullName}</h2>
                {profile.doctorBadge ? (
                  <span className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-2.5 py-0.5 text-xs font-semibold text-cf-navy">
                    <Stethoscope className="h-3 w-3" aria-hidden="true" />
                    Doctor
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-cf-muted">{profile.email}</p>
              <p className="mt-1 text-[11px] text-cf-muted">
                JPEG, PNG, or WebP up to 5 MB. Metadata is stripped automatically and stored as WebP.
              </p>
            </div>
          </div>

          <div className="shrink-0">
            <input
              ref={fileInputRef}
              id="avatar-upload-input"
              type="file"
              aria-label="Upload profile avatar image"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-xs font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky/50"
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Upload Avatar</span>
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card sm:p-6">
        <h2 className="font-display text-base font-semibold text-cf-ink">Personal Information</h2>
        <form className="mt-4 space-y-4" onSubmit={handlePrepareSave} noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="profile-name" className="block text-xs font-semibold text-cf-ink">
                Full name
              </label>
              <input
                id="profile-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
            <div>
              <label htmlFor="profile-email" className="block text-xs font-semibold text-cf-ink">
                Verified email address
              </label>
              <input
                id="profile-email"
                type="email"
                value={profile.email}
                readOnly
                className="mt-1.5 w-full rounded-md border border-cf-border bg-cf-cyan/30 px-3.5 py-2.5 text-sm text-cf-muted"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="profile-phone" className="block text-xs font-semibold text-cf-ink">
                Indonesian phone number
              </label>
              <input
                id="profile-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
            <div>
              <label htmlFor="profile-dob" className="block text-xs font-semibold text-cf-ink">
                Date of birth
              </label>
              <input
                id="profile-dob"
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy transition-colors duration-micro hover:bg-cf-sky-hover"
            >
              Save Changes
            </button>
          </div>
        </form>
      </section>

      <ProfileSecuritySections
        profile={profile}
        onProfileUpdated={(next) => {
          setProfile(next);
          setFullName(next.fullName);
          setPhone(next.phone);
          setDob(next.dob ?? '');
        }}
      />

      <CrudConfirmModal
        open={confirmSaveOpen}
        mode="routine"
        title="Confirm profile update"
        description="Review your updated personal details before saving."
        impactSummary={[
          `Full name: ${fullName.trim()}`,
          `Phone: ${phone.trim()}`,
          `Date of birth: ${dob.trim() || 'Not specified'}`,
        ]}
        confirmLabel="Save Profile"
        loading={saving}
        onConfirm={handleCommitSave}
        onCancel={() => setConfirmSaveOpen(false)}
      />

      <CrudConfirmModal
        open={confirmAvatarOpen}
        mode="routine"
        title="Update profile avatar"
        description="Your uploaded image will be verified, stripped of EXIF/GPS metadata, and converted to WebP."
        impactSummary={[`File: ${selectedFile?.name ?? 'Selected image'}`]}
        confirmLabel="Upload Avatar"
        loading={uploadingAvatar}
        onConfirm={handleUploadAvatar}
        onCancel={() => {
          setConfirmAvatarOpen(false);
          setSelectedFile(null);
          if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
            setPreviewUrl(null);
          }
          if (fileInputRef.current) fileInputRef.current.value = '';
        }}
      />
    </div>
  );
}
