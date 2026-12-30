import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PROVIDER_LOGO_REGISTRY } from '../../src/lib/provider-logos';

const FRONTEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('Wave rc1-1 routes and object-key media wiring', () => {
  it('exposes /appointments redirect route file for customers and guests', () => {
    const routePath = path.resolve(FRONTEND_ROOT, 'src/app/(storefront)/appointments/page.tsx');
    expect(fs.existsSync(routePath)).toBe(true);
    const content = fs.readFileSync(routePath, 'utf8');
    expect(content).toContain('/account/appointments');
    expect(content).toContain('/login?next=%2Faccount%2Fappointments');
  });

  it('uses MinIO object keys without hardcoded /assets/ or localhost:9000 in provider logos', () => {
    const entries = Object.values(PROVIDER_LOGO_REGISTRY);
    for (const entry of entries) {
      expect(entry.assetPath).not.toContain('/assets/');
      expect(entry.assetPath).not.toContain('docs/');
      expect(entry.assetPath).not.toContain('localhost:9000');
    }
    expect(PROVIDER_LOGO_REGISTRY.GOSEND?.objectKey).toBe('brand-logo/gosend.webp');
    expect(PROVIDER_LOGO_REGISTRY.GRAB_EXPRESS?.objectKey).toBe('brand-logo/grab-express.webp');
  });

  it('keeps ADMIN_ROUTE_PREFIX strictly server-side with uniform 404 parity', () => {
    const layoutPath = path.resolve(FRONTEND_ROOT, 'src/app/[adminPrefix]/layout.tsx');
    const content = fs.readFileSync(layoutPath, 'utf8');
    expect(content).toContain('isMatchingAdminPrefix');
    expect(content).toContain('notFound()');
    expect(content).not.toContain('NEXT_PUBLIC_');
  });
});
