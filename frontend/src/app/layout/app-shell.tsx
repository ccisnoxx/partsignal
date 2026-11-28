import { Link, useMatches, useRouterState } from '@tanstack/react-router';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  KeyRoundIcon,
  LogOutIcon,
  MenuIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  UserRoundIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { AuthContextValue } from '@/app/auth/auth-provider';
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
} from '@/app/navigation';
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readCollapsedPreference);
  const activeNavId = resolveActiveNavId(matches);
  const breadcrumbs = resolveBreadcrumbs(matches);
  const layout = resolveAppLayout(matches);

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
        'min-h-screen bg-surface-app text-text-primary lg:grid lg:transition-[grid-template-columns] lg:duration-150',
        sidebarCollapsed
          ? 'lg:grid-cols-[4rem_minmax(0,1fr)]'
          : 'lg:grid-cols-[12.5rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,1fr)]',
      )}
    >
      <a
        className="fixed top-2 left-2 z-[70] -translate-y-20 rounded-[var(--radius-control)] bg-primary px-3 py-2 text-primary-foreground shadow-[var(--shadow-raised)] transition-transform focus:translate-y-0 focus:outline-none focus:ring-3 focus:ring-ring/50"
        href="#main-content"
      >
        跳到主内容
      </a>

      <aside
        className="hidden border-r border-border-subtle bg-surface-panel lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col"
        data-collapsed={sidebarCollapsed ? 'true' : 'false'}
      >
        <Brand collapsed={sidebarCollapsed} />
        {!sidebarCollapsed && (
          <div className="mx-3.5 mt-1 mb-3 flex items-center gap-2 rounded-[var(--radius-control)] border border-border-subtle bg-[#f8faff] px-3 py-2 text-xs text-text-secondary">
            <span className="truncate font-medium text-text-primary">GEO 内容运营空间</span>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Navigation
            accountType={auth.user?.account_type ?? (auth.isAdmin ? 'ADMIN' : 'ENGINEER')}
            activeNavId={activeNavId}
            collapsed={sidebarCollapsed}
          />
        </div>
        <div className="shrink-0 space-y-2 border-t border-border-subtle p-3">
          {!sidebarCollapsed && auth.user && (
            <div className="flex items-center gap-2.5 px-1 py-0.5">
              <span
                aria-hidden="true"
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#e7edf9] text-xs font-semibold text-[#3b5684]"
              >
                {auth.user.display_name.slice(0, 1) || <UserRoundIcon className="size-3.5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-text-primary">{auth.user.display_name}</p>
                <p className="truncate text-[11px] text-text-muted">
                  {auth.user.account_type === 'ADMIN'
                    ? '管理员'
                    : auth.user.account_type === 'VIEWER'
                      ? '只读查看'
                      : '运营 / 工程人员'}
                </p>
              </div>
            </div>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-expanded={!sidebarCollapsed}
                  aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
                  className={cn(
                    'w-full text-text-secondary hover:text-text-primary',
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
          {!sidebarCollapsed && (
            <p className="px-1 text-[10px] tracking-wide text-text-tertiary">
              PUBLIC DATA · HUMAN REVIEW
            </p>
          )}
        </div>
      </aside>

      <div className="flex min-h-screen min-w-0 flex-col">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-border-subtle bg-surface-panel/92 px-4 backdrop-blur-sm md:h-[4.25rem] md:px-6 lg:px-8">
          <MobileNavigation
            accountType={auth.user?.account_type ?? (auth.isAdmin ? 'ADMIN' : 'ENGINEER')}
            activeNavId={activeNavId}
            open={mobileNavigationOpen}
            onOpenChange={setMobileNavigationOpen}
          />
          <span className="flex items-center gap-2 font-heading text-sm font-bold tracking-tight text-text-primary lg:hidden">
            <BrandMark className="h-6 w-6 rounded-[7px]" />
            PartSignal
          </span>
          <div className="min-w-0 flex-1">
            <Breadcrumbs items={breadcrumbs} />
          </div>
          {auth.user?.account_type === 'VIEWER' && (
            <Badge className="hidden sm:inline-flex" variant="secondary">领导只读视角</Badge>
          )}
          <AccountMenu auth={auth} />
        </header>

        <main
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
          className="min-w-0 flex-1 px-4 py-5 outline-none md:px-6 md:py-6 lg:px-8 lg:py-7"
        >
          <div className="mx-auto min-w-0 max-w-[104rem]">{children}</div>
        </main>
      </div>
    </div>
  );
}

function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <div
      className={cn(
        'flex h-[4.5rem] shrink-0 items-center',
        collapsed ? 'justify-center px-2' : 'gap-2.5 px-5',
      )}
    >
      <BrandMark />
      {!collapsed && (
        <span className="truncate font-heading text-[19px] font-bold tracking-[-0.025em] text-text-primary">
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
  const sections = visibleNavigationSections(accountType);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      sections
        .filter((section) => section.collapsible && section.defaultCollapsed)
        .map((section) => [section.id, true]),
    ),
  );

  function toggleSection(sectionId: string) {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  }

  return (
    <nav aria-label="主导航" className={cn('flex-1', collapsed ? 'space-y-2 p-2' : 'space-y-4 p-3')}>
      {sections.map((section, sectionIndex) => {
        const hasActiveItem = section.items.some((item) => isNavItemActive(item, activeNavId));
        const isSectionCollapsed =
          !collapsed && Boolean(section.collapsible) && Boolean(collapsedSections[section.id]) && !hasActiveItem;

        return (
          <section
            aria-labelledby={collapsed ? undefined : `nav-${section.id}`}
            className={cn(collapsed && sectionIndex > 0 && 'border-t border-border-subtle pt-2')}
            key={section.id}
          >
            {!collapsed && (
              section.collapsible ? (
                <button
                  aria-expanded={!isSectionCollapsed}
                  className="mb-1 flex w-full items-center justify-between rounded-md px-2 py-1 text-left type-label text-text-tertiary transition-colors hover:bg-surface-raised hover:text-text-secondary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  id={`nav-${section.id}`}
                  onClick={() => toggleSection(section.id)}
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
                  className="mb-1 px-2 py-0.5 type-label text-text-tertiary"
                  id={`nav-${section.id}`}
                >
                  {section.label}
                </h2>
              )
            )}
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
      })}
    </nav>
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
    'relative flex min-h-[2.5rem] items-center rounded-[var(--radius-control)] text-[13px] font-medium outline-none transition-colors focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50',
    collapsed ? 'justify-center px-0 py-2' : 'gap-2.5 px-3 py-2',
    active
      ? 'bg-surface-selected font-semibold text-primary'
      : 'text-text-secondary hover:bg-surface-raised hover:text-text-primary',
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
          className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-[3px] bg-primary"
        />
      )}
      <Icon aria-hidden="true" className={cn('size-[17px] shrink-0', active && 'text-primary')} />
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
          <SheetDescription>选择工作区或系统管理入口。</SheetDescription>
        </SheetHeader>
        <SheetBody className="p-0">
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
      <ol className="flex min-w-0 flex-wrap items-center gap-1 text-sm text-text-muted">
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
    return <Skeleton aria-label="正在读取账户信息" className="h-8 w-28" />;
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
        <DropdownMenuTrigger render={<Button variant="ghost" className="max-w-48 gap-2 px-2" />}>
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-selected text-xs font-semibold text-primary"
          >
            <UserRoundIcon className="size-3.5" />
          </span>
          <span className="truncate">{auth.user.display_name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-text-primary">{auth.user.display_name}</span>
                <Badge variant={auth.isAdmin ? 'info' : 'secondary'}>
                  {auth.user.account_type === 'ADMIN'
                    ? '管理员'
                    : auth.user.account_type === 'VIEWER'
                      ? '只读查看'
                      : '工程师'}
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
