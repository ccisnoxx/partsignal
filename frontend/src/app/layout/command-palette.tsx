import { useNavigate } from '@tanstack/react-router';
import {
  CornerDownLeftIcon,
  MonitorIcon,
  MoonIcon,
  SearchIcon,
  SunIcon,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { visibleNavigationSections, type NavAccountRole, type NavigationItem } from '@/app/navigation';
import { useTheme, type ThemeMode } from '@/app/theme/theme-provider';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/design-system/primitives/dialog';
import { cn } from '@/shared/lib/utils';

type CommandEntry =
  | {
      kind: 'route';
      id: string;
      label: string;
      group: string;
      hint: string;
      to: NavigationItem['to'];
      icon: LucideIcon;
      keywords: string;
    }
  | {
      kind: 'theme';
      id: string;
      label: string;
      group: string;
      hint: string;
      mode: ThemeMode;
      icon: LucideIcon;
      keywords: string;
    };

type CommandPaletteProps = {
  accountType: NavAccountRole;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function CommandPalette({ accountType, open, onOpenChange }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { mode: activeThemeMode, setMode } = useTheme();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const entries = useMemo<CommandEntry[]>(() => {
    const sections = visibleNavigationSections(accountType);
    const routeEntries: CommandEntry[] = sections.flatMap((section) =>
      section.items.map((item) => ({
        kind: 'route' as const,
        id: `route-${item.id}`,
        label: item.label,
        group: section.label,
        hint: item.to,
        to: item.to,
        icon: item.icon,
        keywords: `${item.label} ${section.label} ${item.to} ${item.id}`.toLowerCase(),
      })),
    );
    const themeEntries: CommandEntry[] = [
      {
        kind: 'theme',
        id: 'theme-light',
        label: '切换为浅色外观',
        group: '外观偏好',
        hint: activeThemeMode === 'light' ? '当前已启用' : 'Light',
        mode: 'light',
        icon: SunIcon,
        keywords: '浅色 日间 主题 外观 light theme',
      },
      {
        kind: 'theme',
        id: 'theme-dark',
        label: '切换为深色外观',
        group: '外观偏好',
        hint: activeThemeMode === 'dark' ? '当前已启用' : 'Dark',
        mode: 'dark',
        icon: MoonIcon,
        keywords: '深色 暗黑 夜间 主题 外观 dark theme',
      },
      {
        kind: 'theme',
        id: 'theme-system',
        label: '外观跟随系统',
        group: '外观偏好',
        hint: activeThemeMode === 'system' ? '当前已启用' : 'System',
        mode: 'system',
        icon: MonitorIcon,
        keywords: '系统 自动 主题 外观 system auto theme',
      },
    ];
    return [...routeEntries, ...themeEntries];
  }, [accountType, activeThemeMode]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return entries;
    return entries.filter((entry) => entry.keywords.includes(term));
  }, [entries, query]);

  const safeIndex = filtered.length === 0 ? 0 : Math.min(selectedIndex, filtered.length - 1);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setQuery('');
      setSelectedIndex(0);
    }
    onOpenChange(nextOpen);
  }

  function executeEntry(entry: CommandEntry) {
    handleOpenChange(false);
    if (entry.kind === 'route') {
      void navigate({ to: entry.to });
      return;
    }
    setMode(entry.mode);
  }

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ entry: CommandEntry; index: number }>>();
    filtered.forEach((entry, index) => {
      const bucket = map.get(entry.group) ?? [];
      bucket.push({ entry, index });
      map.set(entry.group, bucket);
    });
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent
        className="top-[18%] max-w-[36rem] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-[36rem]"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">快捷导航与命令面板</DialogTitle>
        <DialogDescription className="sr-only">
          输入页面名称、路径或外观命令，使用方向键选择并按回车跳转。
        </DialogDescription>

        <div className="flex items-center gap-2.5 border-b border-border-subtle px-4 py-3">
          <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
          <input
            aria-label="搜索页面或命令"
            autoFocus
            className="h-7 w-full bg-transparent text-sm text-text-primary outline-none placeholder:text-text-tertiary"
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                if (filtered.length > 0) {
                  setSelectedIndex((prev) => (prev + 1) % filtered.length);
                }
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                if (filtered.length > 0) {
                  setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
                }
              } else if (event.key === 'Enter') {
                event.preventDefault();
                const current = filtered[safeIndex];
                if (current) executeEntry(current);
              }
            }}
            placeholder="跳转页面或切换外观…"
            ref={inputRef}
            type="text"
            value={query}
          />
          <kbd className="hidden shrink-0 rounded-[5px] border border-border-default bg-surface-raised px-1.5 py-0.5 font-mono text-[11px] text-text-tertiary sm:inline-block">
            ESC
          </kbd>
        </div>

        <div className="max-h-[22rem] overflow-y-auto p-2" role="listbox" aria-label="匹配命令列表">
          {grouped.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-text-muted">
              未找到匹配「{query.trim()}」的页面或命令
            </p>
          ) : (
            grouped.map(([group, items]) => (
              <div className="mb-2 last:mb-0" key={group}>
                <div className="px-2.5 py-1 text-[11px] font-medium text-text-tertiary">
                  {group}
                </div>
                <ul className="space-y-0.5">
                  {items.map(({ entry, index }) => {
                    const Icon = entry.icon;
                    const active = index === safeIndex;
                    return (
                      <li key={entry.id}>
                        <button
                          aria-selected={active}
                          className={cn(
                            'flex w-full items-center justify-between gap-3 rounded-[var(--radius-control)] px-2.5 py-2 text-left text-[13px] transition-colors outline-none',
                            active
                              ? 'bg-surface-selected text-text-primary'
                              : 'text-text-secondary hover:bg-surface-raised hover:text-text-primary',
                          )}
                          onClick={() => executeEntry(entry)}
                          onMouseEnter={() => setSelectedIndex(index)}
                          role="option"
                          type="button"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Icon
                              aria-hidden="true"
                              className={cn(
                                'size-4 shrink-0',
                                active ? 'text-primary' : 'text-text-tertiary',
                              )}
                            />
                            <span className="truncate font-medium">{entry.label}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-text-tertiary">
                            <span className="hidden font-mono sm:inline">{entry.hint}</span>
                            {active && <CornerDownLeftIcon aria-hidden="true" className="size-3.5 text-primary" />}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border-subtle bg-surface-raised/60 px-4 py-2 text-[11px] text-text-tertiary">
          <span>仅展示当前角色已授权入口</span>
          <span className="hidden items-center gap-2 sm:inline-flex">
            <span>↑↓ 选择</span>
            <span>↵ 确认</span>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { CommandPalette };
export type { CommandPaletteProps };
