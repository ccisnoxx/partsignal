import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  REDUCE_TRANSPARENCY_STORAGE_KEY,
  THEME_STORAGE_KEY,
  ThemeModeMenu,
  ThemeProvider,
  useTheme,
} from './theme-provider';

function ThemeProbe() {
  const { mode, resolvedTheme, setMode, reduceTransparency, toggleReduceTransparency } = useTheme();
  return (
    <div>
      <span data-testid="theme-mode">{mode}</span>
      <span data-testid="theme-resolved">{resolvedTheme}</span>
      <span data-testid="reduce-transparency">{String(reduceTransparency)}</span>
      <button onClick={() => setMode('dark')} type="button">设为深色</button>
      <button onClick={() => setMode('light')} type="button">设为浅色</button>
      <button onClick={toggleReduceTransparency} type="button">切换减少透明效果</button>
      <ThemeModeMenu />
    </div>
  );
}

afterEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.reduceTransparency;
  document.documentElement.style.colorScheme = '';
});

describe('ThemeProvider', () => {
  it('切换浅色、深色与减少透明效果模式并同步 document dataset 与本地存储', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('theme-mode')).toHaveTextContent('system');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.dataset.reduceTransparency).toBe('false');

    await user.click(screen.getByRole('button', { name: '设为深色' }));
    expect(screen.getByTestId('theme-mode')).toHaveTextContent('dark');
    expect(screen.getByTestId('theme-resolved')).toHaveTextContent('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    await user.click(screen.getByRole('button', { name: '切换减少透明效果' }));
    expect(screen.getByTestId('reduce-transparency')).toHaveTextContent('true');
    expect(document.documentElement.dataset.reduceTransparency).toBe('true');
    expect(window.localStorage.getItem(REDUCE_TRANSPARENCY_STORAGE_KEY)).toBe('1');

    await user.click(screen.getByRole('button', { name: /切换界面外观/ }));
    await user.click(await screen.findByRole('menuitemradio', { name: '浅色' }));
    expect(screen.getByTestId('theme-mode')).toHaveTextContent('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    await user.click(screen.getByRole('button', { name: /切换界面外观/ }));
    const transparencyItem = await screen.findByRole('menuitemcheckbox', { name: '减少透明效果' });
    expect(transparencyItem).toHaveAttribute('aria-checked', 'true');
    await user.click(transparencyItem);
    expect(document.documentElement.dataset.reduceTransparency).toBe('false');
    expect(window.localStorage.getItem(REDUCE_TRANSPARENCY_STORAGE_KEY)).toBe('0');
  });

  it('系统减少透明偏好变化时在未手工设置前自动同步，显式保存后保持本地优先', async () => {
    const listeners = new Map<string, Set<() => void>>();
    const mediaState: Record<string, boolean> = {
      '(prefers-color-scheme: dark)': false,
      '(prefers-reduced-transparency: reduce)': false,
    };
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => {
        const queryListeners = listeners.get(query) ?? new Set<() => void>();
        listeners.set(query, queryListeners);
        return {
          get matches() {
            return Boolean(mediaState[query]);
          },
          media: query,
          onchange: null,
          addEventListener: (_event: string, listener: () => void) => queryListeners.add(listener),
          removeEventListener: (_event: string, listener: () => void) => queryListeners.delete(listener),
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => true,
        } as unknown as MediaQueryList;
      }),
    });

    try {
      const user = userEvent.setup();
      render(
        <ThemeProvider>
          <ThemeProbe />
        </ThemeProvider>,
      );

      expect(screen.getByTestId('reduce-transparency')).toHaveTextContent('false');
      act(() => {
        mediaState['(prefers-reduced-transparency: reduce)'] = true;
        listeners.get('(prefers-reduced-transparency: reduce)')?.forEach((fn) => fn());
      });
      expect(screen.getByTestId('reduce-transparency')).toHaveTextContent('true');
      expect(document.documentElement.dataset.reduceTransparency).toBe('true');

      // 用户显式关闭并写入 localStorage 后，系统偏好再变化不得覆盖本地选择
      await user.click(screen.getByRole('button', { name: '切换减少透明效果' }));
      expect(window.localStorage.getItem(REDUCE_TRANSPARENCY_STORAGE_KEY)).toBe('0');
      act(() => {
        mediaState['(prefers-reduced-transparency: reduce)'] = true;
        listeners.get('(prefers-reduced-transparency: reduce)')?.forEach((fn) => fn());
      });
      expect(screen.getByTestId('reduce-transparency')).toHaveTextContent('false');
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });
});
