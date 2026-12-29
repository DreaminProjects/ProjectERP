import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles/minimal.css'), 'utf8');
const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');

describe('clean minimal design system', () => {
  it('loads last so legacy layers cannot win', () => {
    expect(main.indexOf("import './minimal.css'")).toBeGreaterThan(
      main.indexOf("import './mobile.css'"),
    );
  });

  it('uses one neutral canvas and one deep-green accent', () => {
    expect(css).toContain('--bg: #f7f7f5');
    expect(css).toContain('--accent: #166534');
    expect(css).not.toMatch(/#43c36b|#5fd985|linear-gradient/i);
  });

  it('keeps sidebar icons monochrome with no coloured tiles', () => {
    expect(css).toMatch(/\.nav-icon[^{]*\{[^}]*background: transparent !important/);
  });

  it('keeps 44px touch targets and 16px inputs on phones', () => {
    expect(css).toMatch(/@media \(max-width: 720px\)[\s\S]*min-height: 44px/);
    expect(css).toMatch(/@media \(max-width: 720px\)[\s\S]*font-size: 16px/);
  });

  it('is screen-only so printed receipts are untouched', () => {
    expect(css.trimStart()).toContain('/* Clean minimal system');
    expect(css).toContain('@media screen {');
  });
});
