'use client';

import { useEffect, useRef, useState } from 'react';

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  id?: string;
  disabled?: boolean;
  testId?: string;
  size?: 'sm' | 'md';
  onToneClass?: string;
  className?: string;
}

export function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
  id,
  disabled = false,
  testId,
  size = 'md',
  onToneClass = 'bg-[#15803D]',
  className = '',
}: ToggleSwitchProps) {
  const prevCheckedRef = useRef(checked);
  const [squashPhase, setSquashPhase] = useState<'idle' | 'on' | 'off'>('idle');

  useEffect(() => {
    if (prevCheckedRef.current === checked) return;
    prevCheckedRef.current = checked;
    setSquashPhase(checked ? 'on' : 'off');
    const timer = setTimeout(() => {
      setSquashPhase('idle');
    }, 260);
    return () => clearTimeout(timer);
  }, [checked]);

  const trackSize = size === 'sm' ? 'h-5 w-9' : 'h-6 w-11';
  const thumbSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const translateClass =
    size === 'sm'
      ? checked
        ? 'translate-x-[18px]'
        : 'translate-x-[3px]'
      : checked
        ? 'translate-x-6'
        : 'translate-x-1';

  const squashClass =
    squashPhase === 'on'
      ? 'cf-toggle-thumb--squash-on'
      : squashPhase === 'off'
        ? 'cf-toggle-thumb--squash-off'
        : '';

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      data-squash={squashPhase}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`cf-toggle-switch relative inline-flex shrink-0 cursor-pointer items-center rounded-full transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${trackSize} ${
        checked ? onToneClass : 'bg-slate-300'
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`cf-toggle-thumb inline-block rounded-full bg-white shadow ${thumbSize} ${translateClass} ${squashClass}`}
      />
    </button>
  );
}
