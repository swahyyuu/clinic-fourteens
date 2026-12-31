import { Clock, Radio, Users } from 'lucide-react';
import type { ComputedDoctorStatus } from '@/lib/public-api';

const STATUS_STYLE: Record<
  ComputedDoctorStatus,
  { label: string; classes: string; icon: typeof Radio }
> = {
  ONLINE: {
    label: 'Online',
    classes: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
    icon: Radio,
  },
  LEMBUR: {
    // Wave rc1-6 Item #18: never render "lembur" in storefront doctor badges
    label: 'Online',
    classes: 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]',
    icon: Radio,
  },
  BUSY: {
    label: 'Busy (5/5)',
    classes: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#FECACA]',
    icon: Users,
  },
  OFFLINE: {
    label: 'Offline',
    classes: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
    icon: Clock,
  },
};

export function DoctorStatusBadge({
  status,
  activeChatCount,
  maxActiveChats = 5,
}: {
  status: ComputedDoctorStatus | null | undefined;
  activeChatCount?: number | null;
  maxActiveChats?: number;
}) {
  if (!status) return null;
  const meta = STATUS_STYLE[status];
  const Icon = meta.icon;
  const label =
    status === 'BUSY' && typeof activeChatCount === 'number'
      ? `Busy (${activeChatCount}/${maxActiveChats})`
      : meta.label;

  return (
    <span
      data-doctor-status={status}
      className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-xs font-semibold leading-5 ${meta.classes}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="whitespace-nowrap">{label}</span>
    </span>
  );
}
