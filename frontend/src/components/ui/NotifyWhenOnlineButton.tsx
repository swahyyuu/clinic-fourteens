'use client';

import { Bell, BellOff, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiRequest, fetchCurrentUser } from '@/lib/auth-api';

interface NotifyWhenOnlineButtonProps {
  doctorId: string;
  initialFollowing?: boolean;
  compact?: boolean;
}

export function NotifyWhenOnlineButton({
  doctorId,
  initialFollowing = false,
  compact = false,
}: NotifyWhenOnlineButtonProps) {
  const router = useRouter();
  const [following, setFollowing] = useState(initialFollowing);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [checkedAuth, setCheckedAuth] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then(async (user) => {
      if (!active) return;
      setAuthenticated(Boolean(user));
      setCheckedAuth(true);
      if (user) {
        const res = await apiRequest<{ isFollowingOnline?: boolean }>(
          `/api/public/doctors/${encodeURIComponent(doctorId)}`,
        );
        if (active && res.ok && typeof res.data?.isFollowingOnline === 'boolean') {
          setFollowing(res.data.isFollowingOnline);
        }
      }
    });
    return () => {
      active = false;
    };
  }, [doctorId]);

  const handleToggle = async () => {
    if (busy) return;
    setFeedback(null);

    if (checkedAuth && !authenticated) {
      router.push(`/login?next=${encodeURIComponent(`/doctors/${doctorId}`)}`);
      return;
    }

    setBusy(true);
    const res = await apiRequest<{ isFollowingOnline: boolean }>(
      `/api/doctors/${encodeURIComponent(doctorId)}/follow-online`,
      { method: following ? 'DELETE' : 'POST' },
    );
    setBusy(false);

    if (!res.ok) {
      if (res.status === 401) {
        router.push(`/login?next=${encodeURIComponent(`/doctors/${doctorId}`)}`);
        return;
      }
      setFeedback(res.message ?? 'Could not update alert preference.');
      return;
    }

    setFollowing(Boolean(res.data?.isFollowingOnline));
    setFeedback(
      res.data?.isFollowingOnline
        ? 'You will be notified when this doctor goes online.'
        : 'Online alert turned off.',
    );
  };

  return (
    <div className={compact ? '' : 'space-y-1'}>
      <button
        type="button"
        disabled={busy}
        aria-pressed={following}
        data-testid={`notify-online-btn-${doctorId}`}
        onClick={() => void handleToggle()}
        className={`inline-flex items-center justify-center gap-1.5 rounded-pill font-semibold transition-colors duration-micro disabled:opacity-60 ${
          compact ? 'px-2.5 py-1 text-xs' : 'w-full px-4 py-2 text-xs'
        } ${
          following
            ? 'border border-[#BBF7D0] bg-[#DCFCE7] text-[#14532D] hover:bg-[#BBF7D0]/60'
            : 'border border-cf-border-strong bg-white text-cf-navy hover:bg-cf-cyan/60'
        }`}
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : following ? (
          <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{following ? 'Alert Active (Notify On)' : 'Notify When Online'}</span>
      </button>
      {feedback && !compact ? (
        <p role="status" className="text-center text-[11px] text-cf-muted">
          {feedback}
        </p>
      ) : null}
    </div>
  );
}
