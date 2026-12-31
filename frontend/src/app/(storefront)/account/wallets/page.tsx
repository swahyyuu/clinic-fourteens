'use client';

import {
  WALLET_PROVIDERS,
  indonesianPhoneSchema,
  otpCodeSchema,
  type WalletProvider,
} from '@clinic-fourteens/shared';
import { CheckCircle2, Loader2, Trash2, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CrudConfirmModal } from '@/components/ui/CrudConfirmModal';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import {
  ApiErrorBanner,
  EmptyState,
  LoadingSkeleton,
  PermissionGuardState,
  ValidationErrorBanner,
} from '@/components/ui/UiStates';
import { apiRequest, type LinkedWalletItem } from '@/lib/auth-api';

export default function AccountWalletsPage() {
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [apiError, setApiError] = useState('');
  const [validationError, setValidationError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [wallets, setWallets] = useState<LinkedWalletItem[]>([]);
  const [provider, setProvider] = useState<WalletProvider>('OVO');
  const [phone, setPhone] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [sendingChallenge, setSendingChallenge] = useState(false);

  const [confirmLinkOpen, setConfirmLinkOpen] = useState(false);
  const [linking, setLinking] = useState(false);
  const [unlinkTarget, setUnlinkTarget] = useState<LinkedWalletItem | null>(null);
  const [unlinking, setUnlinking] = useState(false);

  const loadWallets = useCallback(async () => {
    setLoading(true);
    setApiError('');
    setUnauthorized(false);
    const res = await apiRequest<{ items: LinkedWalletItem[] }>('/api/account/wallets');
    if (res.status === 401) {
      setUnauthorized(true);
      setLoading(false);
      return;
    }
    if (!res.ok || !res.data?.items) {
      setApiError(res.message ?? 'Unable to load linked wallets.');
      setLoading(false);
      return;
    }
    setWallets(res.data.items);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadWallets();
  }, [loadWallets]);

  const handleSendChallenge = async () => {
    setValidationError('');
    setSuccessMsg('');
    const parsedPhone = indonesianPhoneSchema.safeParse(phone);
    if (!parsedPhone.success) {
      setValidationError(parsedPhone.error.issues[0]?.message ?? 'Enter a valid Indonesian mobile number.');
      return;
    }
    setSendingChallenge(true);
    const res = await apiRequest<{ challengeToken: string; message: string }>(
      '/api/account/wallets/challenge',
      {
        method: 'POST',
        body: JSON.stringify({ provider, phone: parsedPhone.data }),
      },
    );
    setSendingChallenge(false);
    if (!res.ok || !res.data?.challengeToken) {
      setValidationError(res.message ?? 'Could not send verification code.');
      return;
    }
    setChallengeToken(res.data.challengeToken);
    setSuccessMsg(res.data.message);
  };

  const handlePrepareLink = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError('');
    if (!challengeToken) {
      setValidationError('Request a 6-digit verification code first.');
      return;
    }
    if (!otpCodeSchema.safeParse(verificationCode).success) {
      setValidationError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setConfirmLinkOpen(true);
  };

  const handleCommitLink = async () => {
    setLinking(true);
    const parsedPhone = indonesianPhoneSchema.safeParse(phone);
    const res = await apiRequest<{ wallet: LinkedWalletItem }>('/api/account/wallets', {
      method: 'POST',
      body: JSON.stringify({
        provider,
        phone: parsedPhone.success ? parsedPhone.data : phone.trim(),
        verificationCode: verificationCode.trim(),
        challengeToken,
      }),
    });
    setLinking(false);
    setConfirmLinkOpen(false);
    if (!res.ok) {
      setValidationError(res.message ?? 'Unable to verify and link wallet.');
      return;
    }
    setPhone('');
    setChallengeToken('');
    setVerificationCode('');
    setSuccessMsg(`${provider} wallet linked securely.`);
    await loadWallets();
  };

  const handleCommitUnlink = async () => {
    if (!unlinkTarget) return;
    setUnlinking(true);
    const res = await apiRequest(`/api/account/wallets/${unlinkTarget.id}`, {
      method: 'DELETE',
    });
    setUnlinking(false);
    setUnlinkTarget(null);
    if (!res.ok) {
      setValidationError(res.message ?? 'Unable to unlink wallet.');
      return;
    }
    setSuccessMsg('Wallet unlinked and encrypted token deleted.');
    await loadWallets();
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton heightClass="h-44" label="Loading linked e-wallets" />
        <LoadingSkeleton heightClass="h-56" label="Loading wallet link form" />
      </div>
    );
  }

  if (unauthorized) {
    return (
      <PermissionGuardState
        action={
          <Link
            href="/login?next=/account/wallets"
            className="inline-flex rounded-pill bg-cf-sky px-5 py-2 text-sm font-semibold text-cf-navy"
          >
            Sign In
          </Link>
        }
      />
    );
  }

  if (apiError) {
    return <ApiErrorBanner message={apiError} onRetry={() => void loadWallets()} />;
  }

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
        <h2 className="font-display text-base font-semibold text-cf-ink">Link an E-Wallet</h2>
        <p className="mt-1 text-xs text-cf-muted">
          Connect OVO, GoPay, or DANA for faster checkout. Wallet tokens are encrypted at rest with
          AES-256-GCM and displayed with masked numbers only.
        </p>

        <form className="mt-4 space-y-4" onSubmit={handlePrepareLink} noValidate>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Select e-wallet provider">
            {WALLET_PROVIDERS.map((item) => {
              const active = provider === item;
              return (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setProvider(item);
                    setChallengeToken('');
                    setVerificationCode('');
                  }}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 transition-colors duration-micro ${
                    active
                      ? 'border-cf-navy bg-cf-sky/60'
                      : 'border-cf-border-strong bg-white hover:bg-cf-cyan/40'
                  }`}
                >
                  <ProviderLogoSlot provider={item} width={64} height={30} showLabel />
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
            <div>
              <label htmlFor="wallet-phone" className="block text-xs font-semibold text-cf-ink">
                {provider} mobile number (+62 or 08)
              </label>
              <input
                id="wallet-phone"
                type="tel"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setChallengeToken('');
                }}
                placeholder="+62 81234567890"
                className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
              />
            </div>
            <button
              type="button"
              disabled={sendingChallenge}
              onClick={() => void handleSendChallenge()}
              className="inline-flex h-[42px] items-center justify-center gap-2 rounded-pill border border-cf-border-strong bg-white px-4 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-60"
            >
              {sendingChallenge ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              <span>Send Verification Code</span>
            </button>
          </div>

          {challengeToken ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
              <div>
                <label htmlFor="wallet-code" className="block text-xs font-semibold text-cf-ink">
                  6-digit verification code
                </label>
                <input
                  id="wallet-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={verificationCode}
                  onChange={(e) =>
                    setVerificationCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))
                  }
                  placeholder="000000"
                  className="mt-1.5 w-full rounded-md border border-cf-border-strong bg-white px-3.5 py-2.5 font-mono text-base tracking-[0.25em] text-cf-ink tabular-nums focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky"
                />
              </div>
              <button
                type="submit"
                className="h-[42px] rounded-pill bg-cf-sky px-5 text-xs font-semibold text-cf-navy hover:bg-cf-sky-hover"
              >
                Link {provider}
              </button>
            </div>
          ) : null}
        </form>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-base font-semibold text-cf-ink">Linked Wallets</h2>
        {wallets.length === 0 ? (
          <EmptyState
            icon={<Wallet className="h-5 w-5" aria-hidden="true" />}
            title="No e-wallets linked"
            description="Link OVO, GoPay, or DANA above for faster checkout."
          />
        ) : (
          <ul className="space-y-3">
            {wallets.map((wallet) => (
              <li
                key={wallet.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cf-border bg-cf-surface p-4 shadow-card"
              >
                <div className="flex items-center gap-3">
                  <ProviderLogoSlot provider={wallet.provider} width={72} height={34} />
                  <div>
                    <p className="text-sm font-semibold text-cf-ink">{wallet.provider}</p>
                    <p className="font-mono text-xs text-cf-muted tabular-nums">
                      {wallet.maskedPhone} · Linked {wallet.linkedAtWib}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setUnlinkTarget(wallet)}
                  className="inline-flex items-center gap-1.5 rounded-pill border border-cf-danger/40 bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-danger hover:bg-[#FEE2E2]/60"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Unlink</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <CrudConfirmModal
        open={confirmLinkOpen}
        mode="routine"
        title={`Link ${provider} wallet?`}
        description="A wallet reference token will be encrypted at rest using AES-256-GCM. Only your masked phone number will be displayed."
        impactSummary={[`Provider: ${provider}`, `Number: ${phone.trim()}`]}
        confirmLabel="Confirm Link"
        loading={linking}
        onConfirm={handleCommitLink}
        onCancel={() => setConfirmLinkOpen(false)}
      />

      <CrudConfirmModal
        open={unlinkTarget !== null}
        mode="destructive"
        title="Unlink e-wallet?"
        description={`This removes ${unlinkTarget?.provider ?? ''} (${unlinkTarget?.maskedPhone ?? ''}) and deletes the encrypted wallet token immediately.`}
        confirmLabel="Unlink Wallet"
        loading={unlinking}
        onConfirm={handleCommitUnlink}
        onCancel={() => setUnlinkTarget(null)}
      />
    </div>
  );
}
