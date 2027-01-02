'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useState, type InputHTMLAttributes } from 'react';

export interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  wrapperClassName?: string;
  toggleTestId?: string;
  showLabel?: string;
  hideLabel?: string;
}

export function PasswordInput({
  className = '',
  wrapperClassName = 'mt-1.5',
  toggleTestId,
  showLabel = 'Show password',
  hideLabel = 'Hide password',
  disabled,
  ...inputProps
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className={`relative ${wrapperClassName}`}>
      <input
        {...inputProps}
        disabled={disabled}
        type={visible ? 'text' : 'password'}
        className={`w-full rounded-md border border-cf-border-strong bg-white py-2.5 pl-3.5 pr-10 text-sm text-cf-ink focus:border-cf-navy focus:outline-none focus:ring-2 focus:ring-cf-sky ${className}`}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? hideLabel : showLabel}
        aria-pressed={visible}
        data-testid={toggleTestId ?? (inputProps.id ? `${inputProps.id}-visibility-toggle` : undefined)}
        className="absolute inset-y-0 right-1 my-auto inline-flex h-8 w-8 items-center justify-center rounded-md text-cf-muted transition-colors duration-micro hover:bg-cf-cyan/60 hover:text-cf-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cf-navy disabled:opacity-50"
      >
        {visible ? (
          <EyeOff className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Eye className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
