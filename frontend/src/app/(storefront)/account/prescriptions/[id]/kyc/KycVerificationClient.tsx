'use client';

import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  VideoOff,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import type { PrescriptionDetail } from '@/lib/pharmacy-api';

type CameraStatus = 'idle' | 'starting' | 'active' | 'denied' | 'unavailable';

export function KycVerificationClient({
  prescriptionId,
  nextAction,
}: {
  prescriptionId: string;
  nextAction: 'online' | 'pickup';
}) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [rx, setRx] = useState<PrescriptionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundState, setNotFoundState] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const [nik, setNik] = useState('');
  const [uupdpConsent, setUupdpConsent] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const loadRx = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    setNotFoundState(false);
    const res = await apiRequest<PrescriptionDetail>(`/api/account/prescriptions/${prescriptionId}`);
    setLoading(false);
    if (!res.ok) {
      if (res.status === 404) {
        setNotFoundState(true);
        return;
      }
      setApiError(res.message ?? 'Unable to load E-Prescription.');
      return;
    }
    if (res.data) setRx(res.data);
  }, [prescriptionId]);

  useEffect(() => {
    void loadRx();
  }, [loadRx]);

  const startCamera = async () => {
    setFormError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('unavailable');
      return;
    }
    setCameraStatus('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCameraStatus('active');
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraStatus('denied');
      } else {
        setCameraStatus('unavailable');
      }
    }
  };

  const captureFrame = () => {
    setFormError(null);
    const video = videoRef.current;
    if (!video || cameraStatus !== 'active') return;
    const width = video.videoWidth > 0 ? video.videoWidth : 320;
    const height = video.videoHeight > 0 ? video.videoHeight : 240;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setFormError('Could not capture camera image. Please try again.');
      return;
    }
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    setCapturedDataUrl(dataUrl);
    stopCamera();
    setCameraStatus('idle');
  };

  const retakeCapture = () => {
    setCapturedDataUrl(null);
    void startCamera();
  };

  const validateAndOpenConfirm = () => {
    setFormError(null);
    if (!uupdpConsent) {
      setFormError('Please agree to the UU PDP Specific Personal Data consent checkbox.');
      return;
    }
    if (!/^[0-9]{16}$/.test(nik)) {
      setFormError('Enter your exact 16-digit Indonesian KTP NIK.');
      return;
    }
    if (!capturedDataUrl) {
      setFormError('Capture a live Face Confirmation photo using your camera before continuing.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSubmit = async () => {
    if (!capturedDataUrl) return;
    setSubmitting(true);
    setFormError(null);

    const res = await apiRequest<{ verified: boolean; status: string }>(
      `/api/prescriptions/${prescriptionId}/kyc`,
      {
        method: 'POST',
        body: JSON.stringify({
          nik,
          uupdpKtpConsent: true,
          faceImageDataUrl: capturedDataUrl,
          cameraCaptured: true,
        }),
      },
    );
    setSubmitting(false);
    setConfirmOpen(false);

    if (!res.ok) {
      // Generic server error leaks ZERO stored NIK digits
      setFormError(
        res.message ??
          'Identity verification could not be completed. Re-check your details and try again.',
      );
      if (res.status === 403 || res.status === 422) {
        await loadRx();
      }
      return;
    }

    router.push(`/account/prescriptions/${prescriptionId}?kyc=passed&next=${nextAction}`);
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-24" label="Loading verification header" />
        <LoadingSkeleton heightClass="h-96" label="Loading identity verification form" />
      </div>
    );
  }

  if (notFoundState || (!rx && !apiError)) {
    return (
      <EmptyState
        icon={<ShieldAlert className="h-5 w-5" aria-hidden="true" />}
        title="E-Prescription not found"
        description="This prescription does not exist or belongs to another account."
        action={
          <Link
            href="/account/prescriptions"
            className="rounded-pill bg-cf-sky px-5 py-2 text-xs font-semibold text-cf-navy"
          >
            Back to Prescriptions
          </Link>
        }
      />
    );
  }

  if (apiError || !rx) {
    return (
      <ApiErrorBanner
        message={apiError ?? 'Unable to load E-Prescription.'}
        onRetry={() => void loadRx()}
      />
    );
  }

  const submitReady = uupdpConsent && /^[0-9]{16}$/.test(nik) && Boolean(capturedDataUrl);
  const blockedByStatus = !['ISSUED_SIGNED', 'PENDING_KYC', 'KYC_BLOCKED'].includes(rx.status);

  return (
    <div className="space-y-5">
      <Link
        href={`/account/prescriptions/${rx.id}`}
        className="inline-flex items-center gap-1 text-xs font-semibold text-cf-navy hover:underline"
      >
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to {rx.pickupRefId}</span>
      </Link>

      <section className="rounded-lg border border-cf-border bg-cf-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-cf-ink">
              Obat Keras Identity Verification (KYC)
            </h2>
            <p className="mt-1 text-sm text-cf-muted">
              Fresh 16-digit KTP NIK re-entry and live Face Confirmation are required before{' '}
              {nextAction === 'pickup'
                ? 'activating an Offline Clinic Pickup Slip (Path B).'
                : 'adding Obat Keras medicines to your Online Cart (Path A).'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-pill bg-cf-cyan px-3 py-1 font-mono text-xs font-semibold text-cf-navy tabular-nums">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{rx.pickupRefId}</span>
          </span>
        </div>

        {blockedByStatus ? (
          <div
            role="status"
            className="mt-4 rounded-md border border-cf-border-strong bg-slate-100 px-4 py-3 text-sm text-slate-700"
          >
            Identity verification is not available because this E-Prescription is in status{' '}
            <span className="font-mono font-semibold">{rx.status.replaceAll('_', ' ')}</span>.
          </div>
        ) : (
          <form
            className="mt-5 space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              validateAndOpenConfirm();
            }}
          >
            {rx.status === 'KYC_BLOCKED' ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEE2E2] px-3.5 py-2.5 text-xs font-medium text-[#7F1D1D]"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  A previous verification attempt did not match this account. Re-enter the exact
                  16-digit KTP NIK bound to your account and retake Face Confirmation.
                </span>
              </div>
            ) : null}

            {/* Step 1: 16-digit Indonesian KTP NIK */}
            <div className="rounded-lg border border-cf-border bg-white p-4">
              <label htmlFor="kyc-nik-input" className="block text-sm font-semibold text-cf-ink">
                1. Re-enter 16-Digit Indonesian KTP NIK
              </label>
              <p className="mt-1 text-xs text-cf-muted">
                Why we ask every time: Indonesian Obat Keras regulations require fresh identity
                confirmation matching the NIK bound to your account. Your NIK is encrypted with
                AES-256-GCM and matched via keyed HMAC-SHA256 without storing plaintext digits in
                logs or QR codes.
              </p>
              <input
                id="kyc-nik-input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                maxLength={16}
                value={nik}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 16);
                  setNik(digitsOnly);
                }}
                placeholder="3273010101900001"
                aria-describedby="kyc-nik-help"
                className="mt-3 w-full max-w-sm rounded-md border border-cf-border-strong bg-cf-surface px-3.5 py-2.5 font-mono text-base tracking-widest text-cf-ink tabular-nums placeholder:text-cf-muted/50 focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
              <p id="kyc-nik-help" className="mt-1.5 font-mono text-[11px] text-cf-muted tabular-nums">
                {nik.length}/16 digits entered
              </p>
            </div>

            {/* Step 2: Live Camera Face Confirmation (Fail-Closed) */}
            <div className="rounded-lg border border-cf-border bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-cf-ink">
                    2. Live Camera Face Confirmation
                  </h3>
                  <p className="mt-0.5 text-xs text-cf-muted">
                    Capture a live frame from your device camera. Uploaded files are not accepted
                    for biometric confirmation.
                  </p>
                </div>
                {capturedDataUrl ? (
                  <span className="inline-flex items-center gap-1 rounded-pill bg-[#DCFCE7] px-2.5 py-1 text-[11px] font-semibold text-[#14532D]">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Frame Captured</span>
                  </span>
                ) : null}
              </div>

              <div className="mt-4 overflow-hidden rounded-lg border border-cf-border bg-[#0F2942]/5">
                {capturedDataUrl ? (
                  <div className="flex flex-col items-center gap-3 p-4">
                    <img
                      src={capturedDataUrl}
                      alt="Captured face confirmation frame"
                      className="max-h-60 w-auto rounded-md border border-cf-border bg-white object-contain"
                    />
                    <button
                      type="button"
                      onClick={retakeCapture}
                      className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-4 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retake Photo</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center p-4">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      aria-label="Live camera preview for face confirmation"
                      className={`max-h-64 w-full max-w-md rounded-md bg-slate-900 object-cover ${
                        cameraStatus === 'active' ? 'block' : 'hidden'
                      }`}
                    />

                    {cameraStatus === 'denied' || cameraStatus === 'unavailable' ? (
                      <div
                        role="alert"
                        data-testid="kyc-camera-troubleshooting"
                        className="w-full max-w-lg rounded-md border border-[#F5C690] bg-cf-apricot p-4 text-xs text-cf-umber"
                      >
                        <div className="flex items-center gap-2 font-semibold">
                          <VideoOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>
                            {cameraStatus === 'denied'
                              ? 'Camera permission denied'
                              : 'No camera device detected'}
                          </span>
                        </div>
                        <ul className="mt-2 list-disc space-y-1 pl-5">
                          <li>Click the browser address bar camera icon and allow camera access.</li>
                          <li>Close any other application currently using your webcam.</li>
                          <li>
                            Identity verification cannot be bypassed without a live camera capture.
                          </li>
                        </ul>
                        <button
                          type="button"
                          onClick={() => void startCamera()}
                          className="mt-3 inline-flex items-center gap-1.5 rounded-pill border border-cf-umber/30 bg-white px-3.5 py-1.5 font-semibold text-cf-umber hover:bg-cf-apricot-hover"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Try Camera Again</span>
                        </button>
                      </div>
                    ) : cameraStatus === 'active' ? (
                      <button
                        type="button"
                        data-testid="kyc-capture-btn"
                        onClick={captureFrame}
                        className="mt-3 inline-flex items-center gap-2 rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover"
                      >
                        <Camera className="h-4 w-4" aria-hidden="true" />
                        <span>Capture Face Frame</span>
                      </button>
                    ) : (
                      <div className="flex flex-col items-center py-6 text-center">
                        <Camera className="h-8 w-8 text-cf-navy/60" aria-hidden="true" />
                        <p className="mt-2 text-xs text-cf-muted">
                          Enable your camera to take a live Face Confirmation snapshot.
                        </p>
                        <button
                          type="button"
                          data-testid="kyc-enable-camera-btn"
                          disabled={cameraStatus === 'starting'}
                          onClick={() => void startCamera()}
                          className="mt-3 inline-flex items-center gap-2 rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:opacity-50"
                        >
                          {cameraStatus === 'starting' ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <Camera className="h-4 w-4" aria-hidden="true" />
                          )}
                          <span>Enable Camera</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Step 3: UU PDP Specific Personal Data Consent */}
            <label
              htmlFor="kyc-uupdp-consent"
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-cf-border bg-white p-4 text-xs leading-relaxed text-cf-ink"
            >
              <input
                id="kyc-uupdp-consent"
                type="checkbox"
                checked={uupdpConsent}
                onChange={(e) => setUupdpConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-cf-border-strong text-cf-navy focus:ring-cf-sky"
              />
              <span>
                <span className="font-semibold">UU PDP Specific Personal Data Consent:</span> I
                consent to Clinic Fourteens processing my 16-digit KTP NIK and live Face
                Confirmation solely to verify this regulated Obat Keras E-Prescription. Face
                confirmation artifacts are encrypted at rest (AES-256-GCM) and scheduled for
                retention cleanup after 1 year.
              </span>
            </label>

            {formError ? <ValidationErrorBanner message={formError} /> : null}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Link
                href={`/account/prescriptions/${rx.id}`}
                className="rounded-pill border border-cf-border-strong bg-white px-4 py-2 text-sm font-medium text-cf-ink hover:bg-cf-cyan/40"
              >
                Cancel
              </Link>
              <button
                type="submit"
                data-testid="kyc-submit-btn"
                disabled={!submitReady || submitting}
                className="inline-flex items-center gap-2 rounded-pill bg-cf-sky px-6 py-2.5 text-sm font-semibold text-cf-navy hover:bg-cf-sky-hover disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Verify Identity &amp; Continue</span>
              </button>
            </div>
          </form>
        )}
      </section>

      <CrudConfirmModal
        open={confirmOpen}
        mode="clinical"
        title="Confirm Identity Verification"
        description="Submit your 16-digit KTP NIK and live Face Confirmation snapshot to verify this Obat Keras E-Prescription."
        cautionNotice="Your NIK and face confirmation payload are encrypted with AES-256-GCM and logged under UU PDP consent. Never share your NIK in chat messages."
        confirmLabel="Submit Verification"
        loading={submitting}
        onConfirm={handleConfirmSubmit}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
