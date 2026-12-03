import { describe, expect, it } from 'vitest';

import css from './global.css?raw';

const requiredColorTokens = [
  'surface-app',
  'surface-panel',
  'surface-raised',
  'surface-overlay',
  'surface-selected',
  'text-primary',
  'text-secondary',
  'text-muted',
  'text-disabled',
  'text-danger',
  'border-subtle',
  'border-default',
  'border-strong',
  'border-focus',
  'success',
  'warning',
  'danger',
  'info',
] as const;

const requiredScaleTokens = [
  'radius-control',
  'radius-panel',
  'radius-overlay',
  'focus-ring-width',
  'focus-ring-offset',
  'type-display-size',
  'type-page-title-size',
  'type-section-title-size',
  'type-body-size',
  'type-body-sm-size',
  'type-label-size',
  'type-mono-size',
] as const;

const requiredTokens = [...requiredColorTokens, ...requiredScaleTokens] as const;

const lightRootMatch = css.match(/(?:^|\n):root\s*\{([\s\S]*?)\n\}/);
const darkRootMatch = css.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);
const printShellMatch = css.match(
  /@media print\s*\{\s*\.geo-insights-print-shell\s*\{([\s\S]*?)\n\s*\}/,
);
const lightRoot = lightRootMatch?.[1] ?? '';
const darkRoot = darkRootMatch?.[1] ?? '';
const printShell = printShellMatch?.[1] ?? '';

describe('Design System token contract', () => {
  it.each(requiredTokens)('在浅色 :root 中定义唯一的 --%s 权威值', (token) => {
    expect(lightRootMatch).not.toBeNull();
    expect(lightRoot.match(new RegExp(`\\s--${token}:`, 'g'))).toHaveLength(1);
  });

  it.each(requiredColorTokens)('在深色 :root[data-theme="dark"] 中定义唯一的 --%s 覆盖值', (token) => {
    expect(darkRootMatch).not.toBeNull();
    expect(darkRoot.match(new RegExp(`\\s--${token}:`, 'g'))).toHaveLength(1);
  });

  it('仅在 GEO 打印作用域定义批准的高对比 token 覆盖，并在屏幕打印壳层锁定浅色模式', () => {
    expect(printShellMatch).not.toBeNull();
    expect(printShell.match(/^\s*--[\w-]+:\s*[^;]+;/gm)?.map((declaration) => declaration.trim())).toEqual([
      '--surface-panel: #fff;',
      '--surface-raised: #f2f2f2;',
      '--text-primary: #000;',
      '--text-secondary: #171717;',
      '--text-tertiary: #262626;',
      '--border-subtle: #777;',
      '--border-strong: #333;',
      '--warning: #5c2b00;',
    ]);
    expect(css).toMatch(/\.geo-insights-print-shell\s*\{\s*color-scheme:\s*light;/);
  });

  it('让 Tailwind 与 shadcn 语义引用 PartSignal token', () => {
    expect(css).toContain('--color-background: var(--surface-app);');
    expect(css).toContain('--color-popover: var(--surface-overlay);');
    expect(css).toContain('--color-destructive: var(--danger);');
    expect(css).toContain('--color-ring: var(--border-focus);');
  });

  it('不引入外部字体包或散落的第二套 .dark 主题块', () => {
    expect(css).not.toContain('@fontsource');
    expect(css).not.toMatch(/\.dark\s*\{/);
  });

  it('定义完整的 Prism Glass 令牌及 data-reduce-transparency 不透明回退', () => {
    for (const token of [
      'glass-shell-bg',
      'glass-panel-bg',
      'glass-overlay-bg',
      'glass-border',
      'glass-highlight',
      'glass-blur-shell',
      'glass-blur-overlay',
      'glass-saturate',
      'shadow-glass',
    ]) {
      expect(lightRoot).toContain(`--${token}:`);
      expect(darkRoot).toContain(`--${token}:`);
    }
    expect(css).toContain(':root[data-reduce-transparency="true"]');
    expect(css).toContain('prefers-reduced-transparency: reduce');
  });
});
