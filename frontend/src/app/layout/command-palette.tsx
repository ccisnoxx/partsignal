import { useNavigate } from '@tanstack/react-router';
import {
  AlertTriangleIcon,
  ClipboardCheckIcon,
  CornerDownLeftIcon,
  LayersIcon,
  MonitorIcon,
  MoonIcon,
  PlusCircleIcon,
  SearchIcon,
  SendIcon,
  SunIcon,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { visibleNavigationSections, type NavAccountRole, type NavigationItem } from '@/app/navigation';
import { useTheme, type ThemeMode } from '@/app/theme/theme-provider';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/design-system/primitives/dialog';
import { cn } from '@/shared/lib/utils';
import { appearanceCopy } from '@/shared/ui-copy';

type CommandRouteTarget =
  | NavigationItem['to']
  | '/content/tasks/new';

type CommandEntry =
  | {
      kind: 'route';
      id: string;
      label: string;
      group: string;
      hint: string;
      to: CommandRouteTarget;
      search?: Record<string, unknown>;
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
    }
  | {
      kind: 'reduce-transparency';
      id: string;
      label: string;
      group: string;
      hint: string;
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
  const {
    mode: activeThemeMode,
    setMode,
    reduceTransparency,
    toggleReduceTransparency,
  } = useTheme();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const entries = useMemo<CommandEntry[]>(() => {
    const sections = visibleNavigationSections(accountType);
    const quickActionEntries: CommandEntry[] =
      accountType === 'VIEWER'
        ? []
        : [
            {
              kind: 'route',
              id: 'action-new-content-task',
              label: '创建内容任务',
              group: '快捷操作',
              hint: '内容运营',
              to: '/content/tasks/new',
              icon: PlusCircleIcon,
              keywords: '创建内容任务 新建任务 写作 /content/tasks/new create task',
            },
            {
              kind: 'route',
              id: 'action-register-publishing',
              label: '进入发布管理登记结果',
              group: '快捷操作',
              hint: '发布管理',
              to: '/publishing/work',
              icon: SendIcon,
              keywords: '发布管理 登记发布结果 发布任务 /publishing/work publish',
            },
            {
              kind: 'route',
              id: 'action-start-monitoring',
              label: '启动今日监测录入',
              group: '快捷操作',
              hint: '今日监测',
              to: '/geo/today',
              icon: ClipboardCheckIcon,
              keywords: '今日监测 启动监测 人工录入 /geo/today monitor today',
            },
            {
              kind: 'route',
              id: 'action-failed-runs',
              label: '查看失败采集运行',
              group: '快捷操作',
              hint: '失败记录',
              to: '/geo/runs',
              search: { view: 'runs', status: 'FAILED' },
              icon: AlertTriangleIcon,
              keywords: '失败任务 失败采集 运行失败 失败记录 重试 /geo/runs failed runs',
            },
          ];

    const routeEntries: CommandEntry[] = sections.flatMap((section) =>
      section.items.map((item) => ({
        kind: 'route' as const,
        id: `route-${item.id}`,
        label: item.label,
        group: section.label,
        hint: section.label,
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
        hint: activeThemeMode === 'light' ? '当前已启用' : '浅色',
        mode: 'light',
        icon: SunIcon,
        keywords: '浅色 日间 主题 外观 light theme',
      },
      {
        kind: 'theme',
        id: 'theme-dark',
        label: '切换为深色外观',
        group: '外观偏好',
        hint: activeThemeMode === 'dark' ? '当前已启用' : '深色',
        mode: 'dark',
        icon: MoonIcon,
        keywords: '深色 暗黑 夜间 主题 外观 dark theme',
      },
      {
        kind: 'theme',
        id: 'theme-system',
        label: '外观跟随系统',
        group: '外观偏好',
        hint: activeThemeMode === 'system' ? '当前已启用' : '系统',
        mode: 'system',
        icon: MonitorIcon,
        keywords: '系统 自动 主题 外观 system auto theme',
      },
      {
        kind: 'reduce-transparency',
        id: 'toggle-reduce-transparency',
        label: reduceTransparency ? '关闭减少透明效果' : '开启减少透明效果',
        group: '外观偏好',
        hint: reduceTransparency
          ? appearanceCopy.reduceTransparency.enabledHint
          : appearanceCopy.reduceTransparency.disabledHint,
        icon: LayersIcon,
        keywords: '减少透明 透明 玻璃 可读性 对比度 reduce transparency glass',
      },
    ];
    return [...quickActionEntries, ...routeEntries, ...themeEntries];
  }, [accountType, activeThemeMode, reduceTransparency]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return entries;
    return entries.filter((entry) => entry.keywords.includes(term));
  }, [entries, query]);

  const safeIndex = filtered.length === 0 ? 0 : Math.min(selectedIndex, filtered.length - 1);
  const activeEntry = filtered[safeIndex] ?? null;
  const optionId = (entryId: string) => `${listboxId}-opt-${entryId}`;
  const activeOptionId = activeEntry ? optionId(activeEntry.id) : undefined;

  const scrollActiveOptionIntoView = useCallback((node: HTMLButtonElement | null) => {
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, []);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        setQuery('');
        setSelectedIndex(0);
      }
      onOpenChange(nextOpen);
    },
    [onOpenChange],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        handleOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleOpenChange]);

  function executeEntry(entry: CommandEntry) {
    handleOpenChange(false);
    if (entry.kind === 'route') {
      if (entry.search) {
        void navigate({ to: entry.to, search: entry.search as never });
      } else {
        void navigate({ to: entry.to });
      }
      return;
    }
    if (entry.kind === 'reduce-transparency') {
      toggleReduceTransparency();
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
        className="top-[16%] max-w-[38rem] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-[38rem]"
        initialFocus={inputRef}
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">快捷操作与导航命令面板</DialogTitle>
        <DialogDescription className="sr-only">
          输入页面名称、常用操作或外观命令，使用方向键选择并按回车执行。
        </DialogDescription>

        <div className="flex items-center gap-2.5 border-b border-border-subtle/85 px-4 py-3.5">
          <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
          <input
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            aria-controls={listboxId}
            aria-expanded={open}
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
                  setSelectedIndex((safeIndex + 1) % filtered.length);
                }
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                if (filtered.length > 0) {
                  setSelectedIndex((safeIndex - 1 + filtered.length) % filtered.length);
                }
              } else if (event.key === 'Home') {
                event.preventDefault();
                if (filtered.length > 0) {
                  setSelectedIndex(0);
                }
              } else if (event.key === 'End') {
                event.preventDefault();
                if (filtered.length > 0) {
                  setSelectedIndex(filtered.length - 1);
                }
              } else if (event.key === 'Enter') {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                if (activeEntry) executeEntry(activeEntry);
              }
            }}
            placeholder="搜索页面、常用操作或外观设置…"
            ref={inputRef}
            role="combobox"
            type="text"
            value={query}
          />
          <kbd className="hidden shrink-0 rounded-full border border-border-default bg-surface-raised px-2 py-0.5 font-mono text-[11px] text-text-tertiary sm:inline-block">
            ESC
          </kbd>
        </div>

        <div className="max-h-[24rem] overflow-y-auto p-2">
          <div aria-label="匹配命令列表" id={listboxId} role="listbox">
            {grouped.map(([group, items], groupIndex) => {
              const groupLabelId = `${listboxId}-group-${groupIndex}`;
              return (
                <div
                  aria-labelledby={groupLabelId}
                  className="mb-2 last:mb-0"
                  key={group}
                  role="group"
                >
                  <div
                    className="px-2.5 py-1 text-[11px] font-medium text-text-tertiary"
                    id={groupLabelId}
                  >
                    {group}
                  </div>
                  <div className="space-y-0.5">
                    {items.map(({ entry, index }) => {
                      const Icon = entry.icon;
                      const active = index === safeIndex;
                      return (
                        <button
                          aria-selected={active}
                          className={cn(
                            'flex w-full items-center justify-between gap-3 rounded-[var(--radius-control)] px-2.5 py-2 text-left text-[13px] transition-colors duration-150 outline-none',
                            active
                              ? 'bg-surface-selected text-text-primary'
                              : 'text-text-secondary hover:bg-surface-raised/85 hover:text-text-primary',
                          )}
                          id={optionId(entry.id)}
                          key={entry.id}
                          onClick={() => executeEntry(entry)}
                          onMouseEnter={() => setSelectedIndex(index)}
                          ref={active ? scrollActiveOptionIntoView : undefined}
                          role="option"
                          tabIndex={-1}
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
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          {grouped.length === 0 && (
            <p
              aria-live="polite"
              className="px-3 py-8 text-center text-xs text-text-muted"
              role="status"
            >
              未找到匹配「{query.trim()}」的页面或命令
            </p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border-subtle/85 bg-surface-raised/60 px-4 py-2 text-[11px] text-text-tertiary">
          <span>仅展示当前角色已授权入口与快捷操作</span>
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
