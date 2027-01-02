import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';

export const LANDING_PAYMENT_LOGOS = [
  'OVO',
  'GOPAY',
  'DANA',
  'QRIS',
  'BCA_VA',
  'MANDIRI_VA',
  'BNI_VA',
  'BRI_VA',
  'MASTERCARD',
] as const;

export const LANDING_COURIER_LOGOS = [
  'GOSEND',
  'GRAB_EXPRESS',
  'JNE',
  'JNT',
  'SICEPAT',
  'ANTERAJA',
  'CLINIC_SELF_PICKUP',
] as const;

export function SupportedProvidersStrip() {
  return (
    <div data-testid="supported-providers-strip" className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        {LANDING_PAYMENT_LOGOS.map((provider) => (
          <ProviderLogoSlot
            key={provider}
            provider={provider}
            width={74}
            height={34}
            showLabel={false}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        {LANDING_COURIER_LOGOS.map((courier) => (
          <ProviderLogoSlot
            key={courier}
            provider={courier}
            width={80}
            height={34}
            showLabel={false}
          />
        ))}
      </div>
    </div>
  );
}
