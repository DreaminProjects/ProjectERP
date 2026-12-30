import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles/responsive.css'), 'utf8');
const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');

describe('mobile responsive layer', () => {
  it('loads before the lime theme layer and covers audited widths', () => {
    const cssImports = main.trim().split('\n').filter((line) => line.includes(".css'"));
    expect(cssImports.at(-2)).toContain('responsive.css');
    expect(cssImports.at(-1)).toContain('lime-theme.css');
    for (const width of ['820px', '380px', '340px']) expect(css).toContain(width);
  });

  it('collapses search and prevents bell/profile overlap', () => {
    expect(css).toContain('.command-trigger span');
    expect(css).toContain('flex: 0 0 44px');
    expect(css).toContain('.notifications-badge');
  });

  it('compacts dashboard actions and KPI cards with safe-area FAB', () => {
    expect(css).toContain('.overview-header-actions');
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(css).toContain('env(safe-area-inset-bottom)');
  });
});
