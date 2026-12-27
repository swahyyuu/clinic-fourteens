import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Brand & Design Token Foundation', () => {
  it('defines canonical DESIGN.md CSS custom properties in globals.css', () => {
    const cssPath = path.resolve(process.cwd(), 'src/styles/globals.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    expect(css).toContain('--cf-sky: #C6E7FF;');
    expect(css).toContain('--cf-cyan: #D4F6FF;');
    expect(css).toContain('--cf-surface: #FBFBFB;');
    expect(css).toContain('--cf-apricot: #FFDDAE;');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).not.toMatch(/sandbox|mock|fake/i);
  });
});
