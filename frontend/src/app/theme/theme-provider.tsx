import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { Button } from '@/design-system/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/design-system/primitives/dropdown-menu';
import { cn } from '@/shared/lib/utils';

type ThemeMode = 'light' | 'dark' | 'system';
type ResolvedTheme = 'light' | 'dark';

type ThemeContextValue = {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
};

const THEME_STORAGE_KEY = 'partsignal:theme';

function isThemeMode(value: string | null): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

function readStoredMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

function writeStoredMode(mode: ThemeMode) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // 浏览器禁用本地存储时退化为当前会话生效。
  }
}

function readSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyThemeToDocument(resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
}

const defaultThemeContext: ThemeContextValue = {
  mode: 'light',
  resolvedTheme: 'light',
  setMode: (mode) => {
    writeStoredMode(mode);
    applyThemeToDocument(mode === 'system' ? readSystemTheme() : mode);
  },
};

const ThemeContext = createContext<ThemeContextValue>(defaultThemeContext);

function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(readSystemTheme);

  const resolvedTheme: ResolvedTheme = mode === 'system' ? systemTheme : mode;

  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => setSystemTheme(media.matches ? 'dark' : 'light');
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      setModeState(isThemeMode(event.newValue) ? event.newValue : 'system');
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    writeStoredMode(next);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, resolvedTheme, setMode }),
    [mode, resolvedTheme, setMode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

const themeLabels: Record<ThemeMode, string> = {
  light: '浅色外观',
  dark: '深色外观',
  system: '跟随系统',
};

function ThemeModeMenu({ className }: { className?: string }) {
  const { mode, resolvedTheme, setMode } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={`切换界面外观（当前：${themeLabels[mode]}）`}
            className={cn('text-text-secondary hover:text-text-primary', className)}
            size="icon-sm"
            type="button"
            variant="ghost"
          />
        }
      >
        {resolvedTheme === 'dark' ? (
          <MoonIcon aria-hidden="true" className="size-4" />
        ) : (
          <SunIcon aria-hidden="true" className="size-4" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuGroup>
          <DropdownMenuLabel>界面外观</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            onValueChange={(next) => {
              if (isThemeMode(next)) setMode(next);
            }}
            value={mode}
          >
            <DropdownMenuRadioItem closeOnClick value="light">
              <SunIcon aria-hidden="true" />
              浅色
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem closeOnClick value="dark">
              <MoonIcon aria-hidden="true" />
              深色
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem closeOnClick value="system">
              <MonitorIcon aria-hidden="true" />
              跟随系统
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { THEME_STORAGE_KEY, ThemeModeMenu, ThemeProvider, themeLabels, useTheme };
export type { ResolvedTheme, ThemeContextValue, ThemeMode };
