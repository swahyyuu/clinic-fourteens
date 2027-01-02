import { Stethoscope } from 'lucide-react';

const PALETTES = [
  { shell: 'from-[#D4F6FF] via-[#C6E7FF] to-[#9DD4FA]', badge: 'bg-[#0F2942] text-[#FBFBFB]', accent: 'bg-[#FFDDAE] text-[#5C2D00]' },
  { shell: 'from-[#FFDDAE] via-[#FFE9C7] to-[#D4F6FF]', badge: 'bg-[#5C2D00] text-[#FBFBFB]', accent: 'bg-[#C6E7FF] text-[#0F2942]' },
  { shell: 'from-[#C6E7FF] via-[#E4F4FF] to-[#D4F6FF]', badge: 'bg-[#0F2942] text-[#D4F6FF]', accent: 'bg-[#FBFBFB] text-[#0F2942]' },
] as const;

function hashIndex(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return h % PALETTES.length;
}

function getInitials(fullName: string): string {
  const cleaned = fullName.replace(/^dr\.?\s+/i, '').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'DR';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function DoctorAvatar3D({
  name,
  specialtySlug,
  size = 'md',
}: {
  name: string;
  specialtySlug?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const palette = PALETTES[hashIndex(`${specialtySlug ?? ''}:${name}`)] ?? PALETTES[0];
  const dims =
    size === 'xl'
      ? 'h-24 w-24 rounded-3xl sm:h-28 sm:w-28'
      : size === 'lg'
        ? 'h-20 w-20 rounded-2xl'
        : size === 'sm'
          ? 'h-12 w-12 rounded-xl'
          : 'h-14 w-14 rounded-2xl';
  const innerRadius = size === 'xl' ? 'rounded-2xl' : 'rounded-xl';
  const textSize =
    size === 'xl'
      ? 'text-2xl sm:text-3xl'
      : size === 'lg'
        ? 'text-xl'
        : size === 'sm'
          ? 'text-sm'
          : 'text-base';
  const badgeDims = size === 'xl' ? 'h-7 w-7' : 'h-5 w-5';
  const iconDims = size === 'xl' ? 'h-4 w-4' : 'h-3 w-3';

  return (
    <div
      aria-hidden="true"
      data-testid="doctor-avatar-3d"
      data-avatar-size={size}
      className={`relative inline-flex ${dims} shrink-0 items-center justify-center bg-gradient-to-br ${palette.shell} p-1 shadow-[0_8px_18px_rgba(15,41,66,0.12),inset_0_2px_4px_rgba(255,255,255,0.85),inset_0_-3px_6px_rgba(15,41,66,0.12)] ring-1 ring-white/80`}
    >
      <div
        className={`flex h-full w-full items-center justify-center ${innerRadius} ${palette.badge} font-display ${textSize} font-bold tracking-tight shadow-[inset_0_2px_3px_rgba(255,255,255,0.22),0_2px_6px_rgba(15,41,66,0.2)]`}
      >
        {getInitials(name)}
      </div>
      <span
        className={`absolute -bottom-1 -right-1 inline-flex ${badgeDims} items-center justify-center rounded-full border border-white ${palette.accent} shadow-sm`}
      >
        <Stethoscope className={iconDims} />
      </span>
    </div>
  );
}
