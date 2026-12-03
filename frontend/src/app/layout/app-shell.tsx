import { Link, useMatches, useRouterState } from '@tanstack/react-router';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  KeyRoundIcon,
  LogOutIcon,
  MenuIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SearchIcon,
  UserRoundIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { AuthContextValue } from '@/app/auth/auth-provider';
import { CommandPalette } from '@/app/layout/command-palette';
import {
  isNavItemActive,
  resolveActiveNavId,
  resolveAppLayout,
  resolveBreadcrumbs,
  visibleNavigationSections,
  type BreadcrumbItem,
  type NavAccountRole,
  type NavId,
  type NavigationItem,
  type NavigationSection,
} from '@/app/navigation';
import { ThemeModeMenu } from '@/app/theme/theme-provider';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/design-system/primitives/dropdown-menu';
import { IconButton } from '@/design-system/primitives/icon-button';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/design-system/primitives/sheet';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/design-system/primitives/tooltip';
import { BrandMark } from '@/design-system/workspace/panel';
import { cn } from '@/shared/lib/utils';
import { accountRoleLabels } from '@/shared/ui-copy';

const SIDEBAR_STORAGE_KEY = 'partsignal:sidebar-collapsed';

function readCollapsedPreference(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapsedPreference(collapsed: boolean) {
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // 无本地存储权限时退化为当前会话状态。
  }
}

type AppShellProps = {
  auth: AuthContextValue;
  children: ReactNode;
};

function AppShell({ auth, children }: AppShellProps) {
  const matches = useMatches();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const mainRef = useRef<HTMLElement>(null);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readCollapsedPreference);
  const activeNavId = resolveActiveNavId(matches);
  const breadcrumbs = resolveBreadcrumbs(matches);
  const layout = resolveAppLayout(matches);
  const accountType: NavAccountRole =
    auth.user?.account_type ?? (auth.isAdmin ? 'ADMIN' : 'ENGINEER');

  useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeCollapsedPreference(next);
      return next;
    });
  }

  if (layout === 'print') {
    return (
      <main
        className="geo-insights-print-shell min-h-screen bg-surface-app px-4 py-6 text-text-primary outline-none sm:px-6 md:py-8 print:bg-surface-panel print:p-0"
        id="main-content"
        ref={mainRef}
        tabIndex={-1}
      >
        <div className="mx-auto max-w-[70rem] rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel p-6 shadow-[var(--shadow-panel)] sm:px-12 sm:py-10 print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
          {children}
        </div>
      </main>
    );
  }

  return (
    <div
      className={cn(
        'ps-app-ambient min-h-screen text-text-primary lg:grid lg:gap-3 lg:p-3 lg:transition-[grid-template-columns] lg:duration-200',
        sidebarCollapsed
          ? 'lg:grid-cols-[4rem_minmax(0,1fr)]'
          : 'lg:grid-cols-[14.25rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)]',
      )}
    >
      <a
        className="fixed top-2 left-2 z-[70] -translate-y-20 rounded-[var(--radius-control)] bg-cta-primary px-3 py-2 text-cta-primary-foreground shadow-[var(--shadow-raised)] transition-transform focus:translate-y-0 focus:outline-none focus:ring-3 focus:ring-ring/50"
        href="#main-content"
      >
        跳到主内容
      </a>

      <aside
        className="glass-shell hidden overflow-hidden rounded-[var(--radius-shell)] lg:sticky lg:top-3 lg:flex lg:h-[calc(100vh-1.5rem)] lg:flex-col"
        data-collapsed={sidebarCollapsed ? 'true' : 'false'}
      >
        <Brand collapsed={sidebarCollapsed} />
        <Navigation
          accountType={accountType}
          activeNavId={activeNavId}
          collapsed={sidebarCollapsed}
        />
        <div className="shrink-0 p-2">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-expanded={!sidebarCollapsed}
                  aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
                  className={cn(
                    'w-full rounded-[var(--radius-control)] text-text-tertiary hover:bg-surface-panel/80 hover:text-text-primary',
                    sidebarCollapsed ? 'justify-center px-0' : 'justify-between px-2.5',
                  )}
                  onClick={toggleSidebar}
                  size="sm"
                  type="button"
                  variant="ghost"
                />
              }
            >
              {!sidebarCollapsed && <span className="text-xs">收起导航</span>}
              {sidebarCollapsed ? (
                <PanelLeftOpenIcon aria-hidden="true" className="size-4" />
              ) : (
                <PanelLeftCloseIcon aria-hidden="true" className="size-4" />
              )}
            </TooltipTrigger>
            <TooltipContent side="right">
              {sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
            </TooltipContent>
          </Tooltip>
        </div>
      </aside>

      <div className="flex min-h-screen min-w-0 flex-col lg:min-h-[calc(100vh-1.5rem)]">
        <div className="flex min-h-screen min-w-0 flex-1 flex-col bg-surface-canvas lg:min-h-[calc(100vh-1.5rem)] lg:rounded-[var(--radius-shell)] lg:border lg:border-border-subtle/85 lg:shadow-[var(--shadow-canvas)]">
          <header className="glass-shell sticky top-0 z-40 isolate flex h-[3.5rem] shrink-0 items-center gap-2.5 border-x-0 border-t-0 border-b border-border-subtle/60 px-4 shadow-none md:px-6 lg:rounded-t-[var(--radius-shell)] lg:px-7">
            <MobileNavigation
              accountType={accountType}
              activeNavId={activeNavId}
              open={mobileNavigationOpen}
              onOpenChange={setMobileNavigationOpen}
            />
            <span className="flex shrink-0 items-center gap-2 font-heading text-sm font-semibold tracking-tight text-text-primary lg:hidden">
              <BrandMark className="h-6 w-6 rounded-[7px]" />
              <span className="hidden sm:inline">PartSignal</span>
            </span>
            <div className="min-w-0 flex-1">
              <Breadcrumbs items={breadcrumbs} />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                aria-label="打开快捷导航"
                className="glass-pill inline-flex h-8 items-center gap-2 rounded-full px-3 text-xs text-text-muted transition-[color,background-color,border-color,box-shadow] duration-150 hover:border-border-default hover:text-text-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                onClick={() => setCommandOpen(true)}
                type="button"
              >
                <SearchIcon aria-hidden="true" className="size-3.5 text-text-tertiary" />
                <span className="hidden sm:inline">快捷操作</span>
                <kbd className="hidden rounded-full bg-surface-raised/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-tertiary ring-1 ring-border-subtle md:inline-block">
                  ⌘K
                </kbd>
              </button>

              <div className="inline-flex items-center gap-1 rounded-full border border-border-subtle/80 bg-surface-panel/85 p-0.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <ThemeModeMenu className="rounded-full" />

                {auth.user?.account_type === 'VIEWER' && (
                  <Badge className="hidden rounded-full sm:inline-flex" dot variant="info">
                    领导只读视角
                  </Badge>
                )}

                <AccountMenu auth={auth} />
              </div>
            </div>
          </header>

          <main
            id="main-content"
            ref={mainRef}
            tabIndex={-1}
            className="min-w-0 flex-1 px-4 py-5 outline-none md:px-6 md:py-6 lg:px-8 lg:py-7"
          >
            <div className="mx-auto min-w-0 max-w-[96rem]">{children}</div>
          </main>
        </div>
      </div>

      <CommandPalette
        accountType={accountType}
        onOpenChange={setCommandOpen}
        open={commandOpen}
      />
    </div>
  );
}

function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <div
      className={cn(
        'flex h-14 shrink-0 items-center',
        collapsed ? 'justify-center px-2' : 'gap-2.5 px-4',
      )}
    >
      <BrandMark className="h-7 w-7 rounded-[9px]" />
      {!collapsed && (
        <span className="truncate font-heading text-[16px] font-semibold tracking-[-0.025em] text-text-primary">
          PartSignal
        </span>
      )}
    </div>
  );
}

function Navigation({
  accountType,
  activeNavId,
  collapsed = false,
  onNavigate,
}: {
  accountType: NavAccountRole;
  activeNavId?: NavId;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  const sections = visibleNavigationSections(accountType);
  const primarySections = sections.filter((section) => !section.pinnedBottom);
  const pinnedSections = sections.filter((section) => section.pinnedBottom);

  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      sections
        .filter((section) => section.collapsible && section.defaultCollapsed)
        .map((section) => [section.id, true]),
    ),
  );

  useEffect(() => {
    const activeEl = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeNavId]);

  function toggleSection(sectionId: string) {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  }

  return (
    <nav
      aria-label="主导航"
      className="flex min-h-0 flex-1 flex-col"
      ref={navRef}
    >
      <div
        className={cn(
          'min-h-0 flex-1 overflow-y-auto',
          collapsed ? 'space-y-2 p-2' : 'space-y-3 px-2.5 py-1.5',
        )}
      >
        {primarySections.map((section) => (
          <NavigationSectionGroup
            activeNavId={activeNavId}
            collapsed={collapsed}
            isSectionCollapsed={
              !collapsed
              && Boolean(section.collapsible)
              && Boolean(collapsedSections[section.id])
              && !section.items.some((item) => isNavItemActive(item, activeNavId))
            }
            key={section.id}
            onNavigate={onNavigate}
            onToggle={() => toggleSection(section.id)}
            section={section}
          />
        ))}
      </div>

      {pinnedSections.length > 0 && (
        <div
          className={cn(
            'shrink-0 border-t border-border-subtle/70',
            collapsed
              ? 'max-h-[38vh] overflow-y-auto p-2'
              : 'max-h-[42vh] overflow-y-auto bg-surface-raised/35 px-2.5 py-2',
          )}
        >
          {pinnedSections.map((section) => (
            <NavigationSectionGroup
              activeNavId={activeNavId}
              collapsed={collapsed}
              isSectionCollapsed={
                !collapsed
                && Boolean(section.collapsible)
                && Boolean(collapsedSections[section.id])
                && !section.items.some((item) => isNavItemActive(item, activeNavId))
              }
              key={section.id}
              onNavigate={onNavigate}
              onToggle={() => toggleSection(section.id)}
              section={section}
            />
          ))}
        </div>
      )}
    </nav>
  );
}

function NavigationSectionGroup({
  activeNavId,
  collapsed,
  isSectionCollapsed,
  onNavigate,
  onToggle,
  section,
}: {
  activeNavId?: NavId;
  collapsed: boolean;
  isSectionCollapsed: boolean;
  onNavigate?: () => void;
  onToggle: () => void;
  section: NavigationSection;
}) {
  return (
    <section aria-labelledby={collapsed ? undefined : `nav-${section.id}`}>
      {!collapsed &&
        (section.collapsible ? (
          <button
            aria-expanded={!isSectionCollapsed}
            className="mb-1 flex w-full items-center justify-between rounded-[var(--radius-control)] px-2.5 py-1 text-left text-[11.5px] font-medium text-text-tertiary transition-colors duration-150 hover:bg-surface-panel/70 hover:text-text-secondary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            id={`nav-${section.id}`}
            onClick={onToggle}
            type="button"
          >
            <span>{section.label}</span>
            {isSectionCollapsed ? (
              <ChevronRightIcon aria-hidden="true" className="size-3.5" />
            ) : (
              <ChevronDownIcon aria-hidden="true" className="size-3.5" />
            )}
          </button>
        ) : (
          <h2
            className="mb-1 px-2.5 py-0.5 text-[11.5px] font-medium text-text-tertiary"
            id={`nav-${section.id}`}
          >
            {section.label}
          </h2>
        ))}
      {!isSectionCollapsed && (
        <ul className="space-y-0.5">
          {section.items.map((item) => (
            <NavListItem
              active={isNavItemActive(item, activeNavId)}
              collapsed={collapsed}
              item={item}
              key={item.id}
              onNavigate={onNavigate}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function NavListItem({
  active,
  collapsed,
  item,
  onNavigate,
}: {
  active: boolean;
  collapsed: boolean;
  item: NavigationItem;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const linkClass = cn(
    'relative flex min-h-[2rem] items-center rounded-[var(--radius-control)] text-[13px] outline-none transition-[color,background-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50',
    collapsed ? 'justify-center px-0 py-1.5' : 'gap-2.5 px-2.5 py-1',
    active
      ? 'bg-surface-panel font-semibold text-text-primary shadow-[var(--shadow-panel)] ring-1 ring-border-subtle'
      : 'font-medium text-text-secondary hover:bg-surface-panel/75 hover:text-text-primary',
  );

  const link = (
    <Link
      activeOptions={{ exact: true }}
      aria-current={active ? 'page' : undefined}
      className={linkClass}
      onClick={onNavigate}
      to={item.to}
    >
      {active && !collapsed && (
        <span
          aria-hidden="true"
          className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r-full bg-primary"
        />
      )}
      <Icon
        aria-hidden="true"
        className={cn(
          'size-4 shrink-0 transition-colors duration-150',
          active ? 'text-primary' : 'text-text-tertiary',
        )}
      />
      {collapsed ? (
        <span className="sr-only">{item.label}</span>
      ) : (
        <span className="truncate">{item.label}</span>
      )}
    </Link>
  );

  if (collapsed) {
    return (
      <li>
        <Tooltip>
          <TooltipTrigger render={link} />
          <TooltipContent side="right">{item.label}</TooltipContent>
        </Tooltip>
      </li>
    );
  }

  return <li>{link}</li>;
}

function MobileNavigation({
  accountType,
  activeNavId,
  open,
  onOpenChange,
}: {
  accountType: NavAccountRole;
  activeNavId?: NavId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger render={<IconButton aria-label="打开主导航" variant="ghost" className="lg:hidden" />}>
        <MenuIcon />
      </SheetTrigger>
      <SheetContent side="left" className="w-[min(20rem,88vw)] overflow-hidden">
        <SheetHeader>
          <SheetTitle>PartSignal 导航</SheetTitle>
          <SheetDescription>选择业务工作区或系统设置入口。</SheetDescription>
        </SheetHeader>
        <SheetBody className="flex flex-col overflow-hidden p-0">
          <Navigation
            accountType={accountType}
            activeNavId={activeNavId}
            onNavigate={() => onOpenChange(false)}
          />
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  if (items.length === 0) return null;

  return (
    <nav aria-label="面包屑" className="min-w-0">
      <ol className="flex min-w-0 flex-wrap items-center gap-1 text-[13px] text-text-muted">
        {items.map((item, index) => {
          const current = index === items.length - 1;
          return (
            <li key={`${item.pathname}-${item.label}`} className="flex min-w-0 items-center gap-1">
              {index > 0 && <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />}
              {current ? (
                <span aria-current="page" className="truncate font-medium text-text-primary">
                  {item.label}
                </span>
              ) : (
                <Link
                  activeOptions={{ exact: true }}
                  className="truncate rounded-sm text-text-secondary underline-offset-4 hover:text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  to={item.pathname}
                >
                  {item.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function AccountMenu({ auth }: { auth: AuthContextValue }) {
  const [signOutError, setSignOutError] = useState<string | null>(null);

  if (auth.isLoading) {
    return <Skeleton aria-label="正在读取账户信息" className="h-8 w-24 rounded-full" />;
  }

  if (auth.error) {
    return (
      <div className="flex items-center gap-2" role="alert">
        <span className="text-xs text-text-danger">账户状态读取失败</span>
        <Button variant="outline" size="sm" onClick={() => void auth.refresh()}>重试</Button>
      </div>
    );
  }

  if (!auth.user) return null;

  const handleSignOut = async () => {
    setSignOutError(null);
    try {
      await auth.signOut();
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : '退出登录失败');
    }
  };

  return (
    <div className="flex shrink-0 items-center gap-2">
      {signOutError && <span className="hidden text-xs text-text-danger sm:inline" role="alert">{signOutError}</span>}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="h-7.5 max-w-44 gap-2 rounded-full px-2 text-text-primary hover:bg-surface-hover"
            />
          }
        >
          <span
            aria-hidden="true"
            className="flex size-5.5 shrink-0 items-center justify-center rounded-full bg-cta-primary text-[11px] font-semibold text-cta-primary-foreground"
          >
            {auth.user.display_name.slice(0, 1) || <UserRoundIcon className="size-3" />}
          </span>
          <span className="sr-only truncate text-[13px] font-medium sm:not-sr-only sm:inline">
            {auth.user.display_name}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-text-primary">{auth.user.display_name}</span>
                <Badge variant={auth.isAdmin ? 'info' : 'secondary'}>
                  {accountRoleLabels[auth.user.account_type]}
                </Badge>
              </div>
              <span className="block truncate font-normal text-text-tertiary">@{auth.user.username}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link to="/account/security" />}>
              <KeyRoundIcon />
              修改密码
            </DropdownMenuItem>
            <DropdownMenuItem disabled={auth.isSigningOut} onClick={() => void handleSignOut()}>
              <LogOutIcon />
              {auth.isSigningOut ? '正在退出…' : '退出登录'}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export { AppShell };
