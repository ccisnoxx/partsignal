import { LayersIcon, MonitorIcon, MoonIcon, SunIcon } from 'lucide-react';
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
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/design-system/primitives/dropdown-menu';
import { cn } from '@/shared/lib/utils';
import { appearanceCopy } from '@/shared/ui-copy';

type ThemeMode = 'light' | 'dark' | 'system';
type ResolvedTheme = 'light' | 'dark';

type ThemeContextValue = {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  reduceTransparency: boolean;
  setReduceTransparency: (reduced: boolean) => void;
  toggleReduceTransparency: () => void;
};

const THEME_STORAGE_KEY = 'partsignal:theme';
const REDUCE_TRANSPARENCY_STORAGE_KEY = 'partsignal:reduce-transparency';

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

function readSystemReduceTransparency(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
}

function hasExplicitStoredReduceTransparency(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(REDUCE_TRANSPARENCY_STORAGE_KEY);
    return raw === '1' || raw === '0';
  } catch {
    return false;
  }
}

function readStoredReduceTransparency(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(REDUCE_TRANSPARENCY_STORAGE_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return readSystemReduceTransparency();
  } catch {
    return readSystemReduceTransparency();
  }
}

function writeStoredReduceTransparency(reduced: boolean) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REDUCE_TRANSPARENCY_STORAGE_KEY, reduced ? '1' : '0');
  } catch {
    // 浏览器禁用本地存储时退化为当前会话生效。
  }
}

function applyThemeToDocument(resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const changed = root.dataset.theme && root.dataset.theme !== resolved;
  if (changed) {
    root.dataset.themeSwitching = 'true';
  }
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  if (changed) {
    void root.offsetHeight;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        delete root.dataset.themeSwitching;
      });
    } else {
      delete root.dataset.themeSwitching;
    }
  }
}

function applyReduceTransparencyToDocument(reduced: boolean) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.reduceTransparency = reduced ? 'true' : 'false';
}

const defaultThemeContext: ThemeContextValue = {
  mode: 'light',
  resolvedTheme: 'light',
  setMode: (mode) => {
    writeStoredMode(mode);
    applyThemeToDocument(mode === 'system' ? readSystemTheme() : mode);
  },
  reduceTransparency: false,
  setReduceTransparency: (reduced) => {
    writeStoredReduceTransparency(reduced);
    applyReduceTransparencyToDocument(reduced);
  },
  toggleReduceTransparency: () => {
    const next = !readStoredReduceTransparency();
    writeStoredReduceTransparency(next);
    applyReduceTransparencyToDocument(next);
  },
};

const ThemeContext = createContext<ThemeContextValue>(defaultThemeContext);

function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(readSystemTheme);
  const [reduceTransparency, setReduceTransparencyState] = useState<boolean>(
    readStoredReduceTransparency,
  );

  const resolvedTheme: ResolvedTheme = mode === 'system' ? systemTheme : mode;

  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    applyReduceTransparencyToDocument(reduceTransparency);
  }, [reduceTransparency]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const colorMedia = window.matchMedia('(prefers-color-scheme: dark)');
    const handleColorChange = () => setSystemTheme(colorMedia.matches ? 'dark' : 'light');
    colorMedia.addEventListener('change', handleColorChange);

    const transparencyMedia = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const handleTransparencyChange = () => {
      if (!hasExplicitStoredReduceTransparency()) {
        setReduceTransparencyState(transparencyMedia.matches);
      }
    };
    transparencyMedia.addEventListener('change', handleTransparencyChange);

    return () => {
      colorMedia.removeEventListener('change', handleColorChange);
      transparencyMedia.removeEventListener('change', handleTransparencyChange);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) {
        setModeState(isThemeMode(event.newValue) ? event.newValue : 'system');
      } else if (event.key === REDUCE_TRANSPARENCY_STORAGE_KEY) {
        if (event.newValue === '1') setReduceTransparencyState(true);
        else if (event.newValue === '0') setReduceTransparencyState(false);
        else setReduceTransparencyState(readSystemReduceTransparency());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    writeStoredMode(next);
  }, []);

  const setReduceTransparency = useCallback((reduced: boolean) => {
    setReduceTransparencyState(reduced);
    writeStoredReduceTransparency(reduced);
  }, []);

  const toggleReduceTransparency = useCallback(() => {
    setReduceTransparencyState((prev) => {
      const next = !prev;
      writeStoredReduceTransparency(next);
      return next;
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      resolvedTheme,
      setMode,
      reduceTransparency,
      setReduceTransparency,
      toggleReduceTransparency,
    }),
    [mode, resolvedTheme, setMode, reduceTransparency, setReduceTransparency, toggleReduceTransparency],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

const themeLabels: Record<ThemeMode, string> = appearanceCopy.themeLabels;

function ThemeModeMenu({ className }: { className?: string }) {
  const { mode, resolvedTheme, setMode, reduceTransparency, setReduceTransparency } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={`切换界面外观（当前：${themeLabels[mode]}${reduceTransparency ? ' · 已开启减少透明效果' : ''}）`}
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
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{appearanceCopy.menuTitle}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            onValueChange={(next) => {
              if (isThemeMode(next)) setMode(next);
            }}
            value={mode}
          >
            <DropdownMenuRadioItem closeOnClick value="light">
              <SunIcon aria-hidden="true" />
              {appearanceCopy.themeModes.light}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem closeOnClick value="dark">
              <MoonIcon aria-hidden="true" />
              {appearanceCopy.themeModes.dark}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem closeOnClick value="system">
              <MonitorIcon aria-hidden="true" />
              {appearanceCopy.themeModes.system}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>材质与可读性</DropdownMenuLabel>
          <DropdownMenuCheckboxItem
            checked={reduceTransparency}
            onCheckedChange={(checked) => setReduceTransparency(Boolean(checked))}
          >
            <LayersIcon aria-hidden="true" />
            {appearanceCopy.reduceTransparency.label}
          </DropdownMenuCheckboxItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export {
  REDUCE_TRANSPARENCY_STORAGE_KEY,
  THEME_STORAGE_KEY,
  ThemeModeMenu,
  ThemeProvider,
  themeLabels,
  useTheme,
};
export type { ResolvedTheme, ThemeContextValue, ThemeMode };
