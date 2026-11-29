import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import {
  THEME_STORAGE_KEY,
  ThemeModeMenu,
  ThemeProvider,
  useTheme,
} from './theme-provider';

function ThemeProbe() {
  const { mode, resolvedTheme, setMode } = useTheme();
  return (
    <div>
      <span data-testid="theme-mode">{mode}</span>
      <span data-testid="theme-resolved">{resolvedTheme}</span>
      <button onClick={() => setMode('dark')} type="button">设为深色</button>
      <button onClick={() => setMode('light')} type="button">设为浅色</button>
      <ThemeModeMenu />
    </div>
  );
}

afterEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.colorScheme = '';
});

describe('ThemeProvider', () => {
  it('切换浅色与深色模式并同步 document data-theme 与本地存储', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('theme-mode')).toHaveTextContent('system');
    expect(document.documentElement.dataset.theme).toBe('light');

    await user.click(screen.getByRole('button', { name: '设为深色' }));
    expect(screen.getByTestId('theme-mode')).toHaveTextContent('dark');
    expect(screen.getByTestId('theme-resolved')).toHaveTextContent('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    await user.click(screen.getByRole('button', { name: /切换界面外观/ }));
    await user.click(await screen.findByRole('menuitemradio', { name: '浅色' }));
    expect(screen.getByTestId('theme-mode')).toHaveTextContent('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(screen.queryByRole('menuitemradio', { name: '浅色' })).not.toBeInTheDocument();
  });
});
