'use client';

import {
  ArrowRight,
  CheckCircle2,
  Home,
  Pill,
  ShieldCheck,
  ShoppingBag,
  Stethoscope,
  Thermometer,
  Truck,
} from 'lucide-react';
import { ProviderLogoSlot } from '@/components/ui/ProviderLogoSlot';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';

const CONSUMPTION_STEPS = [
  {
    title: 'Check Label & BPOM',
    description: 'Inspect the intact seal, BPOM NIE code, and expiry date before opening.',
    icon: ShieldCheck,
  },
  {
    title: 'Verify Doctor Rx / Dosage',
    description: 'Confirm your exact dose, interval, and any allergy precautions.',
    icon: CheckCircle2,
  },
  {
    title: 'Consume as Directed',
    description: 'Take with water according to the meal and timing instructions on the pack.',
    icon: Pill,
  },
  {
    title: 'Store Safely',
    description: 'Seal tightly and keep away from heat, moisture, and children.',
    icon: Thermometer,
  },
] as const;

export function ProductFlowsSection() {
  return (
    <div className="mt-8 space-y-6">
      {/* Animated Shipping Flow */}
      <ScrollReveal3D index={0}>
        <section
          aria-labelledby="shipping-flow-heading"
          className="cf-card-interactive rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card hover:border-cf-border-strong"
        >
        <h2
          id="shipping-flow-heading"
          className="font-display text-lg font-bold tracking-[-0.015em] text-cf-ink"
        >
          Fast Delivery Flow
        </h2>

        <div className="mt-5 flex flex-col items-stretch gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-1 items-center gap-3 rounded-lg border border-cf-border bg-white p-4">
            <span className="cf-step-badge inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-cf-cyan text-cf-navy">
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="font-display text-sm font-semibold text-cf-ink">Buy a drug</p>
              <p className="text-xs text-cf-muted">Verified FEFO pharmacy order</p>
            </div>
          </div>

          <div className="flex items-center justify-center text-cf-navy">
            <ArrowRight
              className="cf-flow-arrow h-5 w-5 rotate-90 md:rotate-0"
              aria-hidden="true"
            />
          </div>

          <div className="flex flex-[1.4] flex-col gap-2.5 rounded-lg border border-cf-border bg-white p-4 sm:flex-row sm:items-center">
            <span className="cf-step-badge inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-cf-sky text-cf-navy">
              <Truck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-sm font-semibold text-cf-ink">
                Ship fast with GoSend / GrabExpress
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <ProviderLogoSlot provider="brand-logo/gosend.webp" width={88} height={36} showLabel />
                <ProviderLogoSlot provider="brand-logo/grab-express.webp" width={88} height={36} showLabel />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-center text-cf-navy">
            <ArrowRight
              className="cf-flow-arrow h-5 w-5 rotate-90 md:rotate-0"
              aria-hidden="true"
            />
          </div>

          <div className="flex flex-1 items-center gap-3 rounded-lg border border-cf-border bg-white p-4">
            <span className="cf-step-badge inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-[#DCFCE7] text-[#14532D]">
              <Home className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="font-display text-sm font-semibold text-cf-ink">Home</p>
              <p className="text-xs text-cf-muted">Sealed &amp; ready for safe use</p>
            </div>
          </div>
        </div>
        </section>
      </ScrollReveal3D>

      {/* Animated 4-Step Consumption Flow */}
      <ScrollReveal3D index={1}>
        <section
          aria-labelledby="consumption-flow-heading"
          className="cf-card-interactive rounded-lg border border-cf-border bg-cf-surface p-6 shadow-card hover:border-cf-border-strong"
        >
        <h2
          id="consumption-flow-heading"
          className="font-display text-lg font-bold tracking-[-0.015em] text-cf-ink"
        >
          Safe Consumption Guide
        </h2>

        <ol className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CONSUMPTION_STEPS.map((step, idx) => {
            const Icon = step.icon;
            return (
              <li
                key={step.title}
                className="relative flex flex-col gap-2.5 rounded-lg border border-cf-border bg-white p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="cf-step-badge inline-flex h-10 w-10 items-center justify-center rounded-md bg-cf-cyan text-cf-navy">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="font-mono text-xs font-semibold text-cf-muted tabular-nums">
                    Step {idx + 1}
                  </span>
                </div>
                <h3 className="font-display text-sm font-semibold text-cf-ink">{step.title}</h3>
                <p className="text-xs leading-relaxed text-cf-muted">{step.description}</p>
              </li>
            );
          })}
        </ol>

        <div
          role="note"
          className="mt-5 flex items-start gap-2.5 rounded-lg border border-[#F5C690] bg-cf-apricot px-4 py-3 text-sm text-cf-umber"
        >
          <Stethoscope className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="font-medium leading-relaxed">
            If prescribed by a doctor, always follow your doctor&apos;s instructions regarding dosage,
            timing, and treatment duration.
          </p>
        </div>
        </section>
      </ScrollReveal3D>
    </div>
  );
}
