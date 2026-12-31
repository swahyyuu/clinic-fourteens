import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const FORBIDDEN_WORD_RE = /(^|[^a-zA-Z])(sandbox|mock|fake)([^a-zA-Z]|$)/i;
const MOCK_OR_FAKE_RE = /(^|[^a-zA-Z])(mock|fake)([^a-zA-Z]|$)/i;
const ALLOWED_CSP_SANDBOX_RE =
  /Content-Security-Policy['"]?\s*[,:]\s*("[^"]*\bsandbox\b[^"]*"|'[^']*\bsandbox\b[^']*')/i;

export function isForbiddenZeroSandboxLine(line: string): boolean {
  if (!FORBIDDEN_WORD_RE.test(line)) return false;
  if (MOCK_OR_FAKE_RE.test(line)) return true;
  if (ALLOWED_CSP_SANDBOX_RE.test(line)) return false;
  return true;
}

describe('Zero-Sandbox CI guard rules', () => {
  it('permits legitimate HTTP Content-Security-Policy header sandbox directives', () => {
    expect(
      isForbiddenZeroSandboxLine(
        `frontend/src/app/media/[...key]/route.ts:56:      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");`,
      ),
    ).toBe(false);
    expect(
      isForbiddenZeroSandboxLine(
        `backend/src/modules/admin-governance/analytics-reports-audit-routes.ts:1039:      reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");`,
      ),
    ).toBe(false);
    expect(
      isForbiddenZeroSandboxLine(
        `headers.set("Content-Security-Policy", "default-src 'none'; sandbox");`,
      ),
    ).toBe(false);
  });

  it('rejects UI, API, and branding sandbox/mock/fake strings', () => {
    expect(
      isForbiddenZeroSandboxLine(
        `frontend/src/components/Badge.tsx:12:      <span>Payment Sandbox Mode</span>`,
      ),
    ).toBe(true);
    expect(
      isForbiddenZeroSandboxLine(
        `backend/src/routes.ts:40:      return { error: 'SANDBOX_MODE', message: 'Not real' };`,
      ),
    ).toBe(true);
    expect(
      isForbiddenZeroSandboxLine(
        `backend/src/routes.ts:52:      return { message: 'Mock payment succeeded' };`,
      ),
    ).toBe(true);
    expect(
      isForbiddenZeroSandboxLine(
        `frontend/src/app/page.tsx:8:      <p>Fake pharmacy license</p>`,
      ),
    ).toBe(true);
  });

  it('rejects mock or fake even when placed on a Content-Security-Policy line', () => {
    expect(
      isForbiddenZeroSandboxLine(
        `reply.header('Content-Security-Policy', "default-src 'none'; sandbox"); // mock bypass`,
      ),
    ).toBe(true);
    expect(
      isForbiddenZeroSandboxLine(
        `headers.set('Content-Security-Policy', "fake default-src 'none'; sandbox");`,
      ),
    ).toBe(true);
  });

  it('keeps Zero-Sandbox guard in .github/workflows/ci.yml aligned without ADMIN_ROUTE_PREFIX', () => {
    const ciPath = join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
    const ciText = readFileSync(ciPath, 'utf8');
    expect(ciText).toContain('Zero-Sandbox UI/API String Guard');
    expect(ciText).toContain('Content-Security-Policy');
    expect(ciText).not.toContain('ADMIN_ROUTE_PREFIX:');
    expect(ciText).toContain('frontend-doctor');
    expect(ciText).toContain('frontend-ops');
    expect(ciText).toContain('/api/ops');
  });
});
