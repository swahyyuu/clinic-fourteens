import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const FRONTEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('Wave rc1-2 auth UI — Back to home, live password checklist, 2-step PIN & lockout', () => {
  it('renders "Back to home" at the top-left of AuthSplitShell and removes "Return to storefront"', async () => {
    const { AuthSplitShell } = await import('../../src/components/layout/AuthSplitShell');
    const html = renderToStaticMarkup(
      React.createElement(AuthSplitShell, {
        title: 'Sign in',
        subtitle: 'Sub',
        children: React.createElement('div', null, 'Form'),
      }),
    );
    expect(html).toContain('Back to home');
    expect(html).not.toContain('Return to storefront');
    // Top-left positioning: Back to home appears before the page title
    expect(html.indexOf('Back to home')).toBeLessThan(html.indexOf('Sign in'));
  });

  it('removes the "6-Digit PIN" tab from the Login page and keeps 2-step PIN challenge + lockout UI wiring', () => {
    const loginPath = path.resolve(FRONTEND_ROOT, 'src/app/(auth)/login/page.tsx');
    const content = fs.readFileSync(loginPath, 'utf8');
    expect(content).not.toContain('role="tablist"');
    expect(content).not.toContain("setMode('pin')");
    expect(content).not.toContain('/api/auth/login-pin');
    expect(content).toContain('/api/auth/login/verify-pin');
    expect(content).toContain('Forgot PIN? Reset via Email OTP');
    expect(content).toContain('inputMode="numeric"');
    expect(content).not.toMatch(/type="number"/);
    expect(content).toContain('retryAfterSeconds');
  });

  it('renders live password guidance checklist and strength indicator on Register page without mutating passwords', async () => {
    const registerPath = path.resolve(FRONTEND_ROOT, 'src/app/(auth)/register/page.tsx');
    const content = fs.readFileSync(registerPath, 'utf8');
    expect(content).toContain('evaluatePasswordRules');
    expect(content).toContain('Password strength');
    expect(content).not.toMatch(/password\.trim\(\)/);
    expect(content).toContain('inputMode="numeric"');

    const { default: RegisterPage } = await import('../../src/app/(auth)/register/page');
    const html = renderToStaticMarkup(React.createElement(RegisterPage));
    expect(html).toContain('Back to home');
    expect(html).toContain('At least 10 characters');
    expect(html).toContain('Uppercase letter');
    expect(html).toContain('Lowercase letter');
    expect(html).toContain('Number');
    expect(html).toContain('Symbol');
    expect(html).toContain('Passwords match');
  });

  it('renders Login page with Back to home and no PIN tab', async () => {
    const { default: LoginPage } = await import('../../src/app/(auth)/login/page');
    const html = renderToStaticMarkup(React.createElement(LoginPage));
    expect(html).toContain('Back to home');
    expect(html).not.toContain('6-Digit PIN');
    expect(html).not.toContain('Return to storefront');
  });
});
