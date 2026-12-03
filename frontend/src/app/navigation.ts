import type { StaticDataRouteOption } from '@tanstack/react-router';
import {
  ActivityIcon,
  BotIcon,
  BoxesIcon,
  CalendarRangeIcon,
  ChartSplineIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  CompassIcon,
  FileTextIcon,
  HelpCircleIcon,
  LayoutDashboardIcon,
  ListTodoIcon,
  NewspaperIcon,
  RadarIcon,
  SendIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TagsIcon,
  TargetIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';

import { navigationCopy } from '@/shared/ui-copy';

type NavAccountRole = 'ADMIN' | 'ENGINEER' | 'VIEWER';

type NavId =
  | 'workbench'
  | 'products'
  | 'articles'
  | 'content-campaigns'
  | 'content-tasks'
  | 'publishing-work'
  | 'publishing-articles'
  | 'publishing-issues'
  | 'geo-dashboard'
  | 'geo-today'
  | 'geo-overview'
  | 'geo-reports'
  | 'geo-answer-insights'
  | 'geo-insights'
  | 'geo-topics'
  | 'geo-questions'
  | 'geo-plans'
  | 'geo-runs'
  | 'geo-opportunities'
  | 'geo-observations'
  | 'geo-entities'
  | 'geo-surfaces'
  | 'geo-rules'
  | 'platforms'
  | 'prompts'
  | 'ai-channels'
  | 'users'
  | 'audit';

type AppLayout = 'app' | 'print';

type NavigationItem = {
  id: NavId;
  matchNavIds?: readonly NavId[];
  label: string;
  to:
    | '/'
    | '/products'
    | '/articles'
    | '/content/campaigns'
    | '/content/tasks'
    | '/publishing/work'
    | '/publishing/articles'
    | '/publishing/issues'
    | '/geo/dashboard'
    | '/geo/today'
    | '/geo/overview'
    | '/geo/reports'
    | '/geo/insights/answers'
    | '/geo/insights'
    | '/geo/topics'
    | '/geo/questions'
    | '/geo/plans'
    | '/geo/runs'
    | '/geo/opportunities'
    | '/geo/observations'
    | '/configuration/geo-entities'
    | '/configuration/geo-surfaces'
    | '/configuration/geo-rules'
    | '/settings/platforms'
    | '/settings/prompts'
    | '/settings/ai'
    | '/system/users'
    | '/system/audit';
  icon: LucideIcon;
  adminOnly?: boolean;
  viewerVisible?: boolean;
};

type NavigationSection = {
  id: 'workbench' | 'content' | 'geo' | 'catalog' | 'settings';
  label: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  pinnedBottom?: boolean;
  items: readonly NavigationItem[];
};

type MetadataMatch = {
  pathname: string;
  staticData: StaticDataRouteOption;
};

type BreadcrumbItem = {
  label: string;
  pathname: string;
};

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    navId?: NavId;
    breadcrumb?: string;
    layout?: AppLayout;
  }
}

/** 分析中心包含的子视图：独立于「效果总览」高亮，确保侧边栏位置感准确。 */
const geoAnalysisCenterNavIds: readonly NavId[] = [
  'geo-overview',
  'geo-answer-insights',
  'geo-reports',
  'geo-insights',
];

/** 发布管理聚合入口：统一承载发布任务、发布成果与发布后问题。 */
const publishingNavIds: readonly NavId[] = [
  'publishing-work',
  'publishing-articles',
  'publishing-issues',
];

/** 采集运行聚合入口：历史观测收归至采集运行的页内二级导航。 */
const geoRunsNavIds: readonly NavId[] = [
  'geo-runs',
  'geo-observations',
];

const navigationSections: readonly NavigationSection[] = [
  {
    id: 'workbench',
    label: navigationCopy.sections.workbench,
    items: [
      {
        id: 'workbench',
        label: navigationCopy.items.workbench,
        to: '/',
        icon: LayoutDashboardIcon,
      },
      {
        id: 'geo-today',
        label: navigationCopy.items.geoToday,
        to: '/geo/today',
        icon: ClipboardCheckIcon,
      },
    ],
  },
  {
    id: 'content',
    label: navigationCopy.sections.content,
    items: [
      {
        id: 'content-campaigns',
        label: navigationCopy.items.contentCampaigns,
        to: '/content/campaigns',
        icon: TargetIcon,
      },
      {
        id: 'content-tasks',
        label: navigationCopy.items.contentTasks,
        to: '/content/tasks',
        icon: ListTodoIcon,
      },
      {
        id: 'articles',
        label: navigationCopy.items.articles,
        to: '/articles',
        icon: NewspaperIcon,
        viewerVisible: true,
      },
      {
        id: 'publishing-work',
        matchNavIds: publishingNavIds,
        label: navigationCopy.items.publishing,
        to: '/publishing/work',
        icon: SendIcon,
      },
    ],
  },
  {
    id: 'geo',
    label: navigationCopy.sections.geo,
    items: [
      {
        id: 'geo-dashboard',
        label: navigationCopy.items.geoDashboard,
        to: '/geo/dashboard',
        icon: ChartSplineIcon,
        viewerVisible: true,
      },
      {
        id: 'geo-overview',
        matchNavIds: geoAnalysisCenterNavIds,
        label: navigationCopy.items.geoAnalysisCenter,
        to: '/geo/overview',
        icon: CompassIcon,
        viewerVisible: true,
      },
      {
        id: 'geo-plans',
        label: navigationCopy.items.geoPlans,
        to: '/geo/plans',
        icon: CalendarRangeIcon,
      },
      {
        id: 'geo-runs',
        matchNavIds: geoRunsNavIds,
        label: navigationCopy.items.geoRuns,
        to: '/geo/runs',
        icon: ActivityIcon,
      },
      {
        id: 'geo-opportunities',
        label: navigationCopy.items.geoOpportunities,
        to: '/geo/opportunities',
        icon: SparklesIcon,
      },
    ],
  },
  {
    id: 'catalog',
    label: navigationCopy.sections.catalog,
    items: [
      {
        id: 'products',
        label: navigationCopy.items.products,
        to: '/products',
        icon: BoxesIcon,
        viewerVisible: true,
      },
      {
        id: 'geo-entities',
        label: navigationCopy.items.geoEntities,
        to: '/configuration/geo-entities',
        icon: RadarIcon,
      },
      {
        id: 'geo-topics',
        label: navigationCopy.items.geoTopics,
        to: '/geo/topics',
        icon: TagsIcon,
      },
      {
        id: 'geo-questions',
        label: navigationCopy.items.geoQuestions,
        to: '/geo/questions',
        icon: HelpCircleIcon,
      },
    ],
  },
  {
    id: 'settings',
    label: navigationCopy.sections.settings,
    collapsible: true,
    defaultCollapsed: true,
    pinnedBottom: true,
    items: [
      {
        id: 'platforms',
        label: navigationCopy.items.platforms,
        to: '/settings/platforms',
        icon: Settings2Icon,
        adminOnly: true,
      },
      {
        id: 'prompts',
        label: navigationCopy.items.prompts,
        to: '/settings/prompts',
        icon: FileTextIcon,
        adminOnly: true,
      },
      {
        id: 'ai-channels',
        label: navigationCopy.items.aiChannels,
        to: '/settings/ai',
        icon: BotIcon,
        adminOnly: true,
      },
      {
        id: 'geo-surfaces',
        label: navigationCopy.items.geoSurfaces,
        to: '/configuration/geo-surfaces',
        icon: RadarIcon,
        adminOnly: true,
      },
      {
        id: 'geo-rules',
        label: navigationCopy.items.geoRules,
        to: '/configuration/geo-rules',
        icon: SlidersHorizontalIcon,
        adminOnly: true,
      },
      {
        id: 'users',
        label: navigationCopy.items.users,
        to: '/system/users',
        icon: UsersIcon,
        adminOnly: true,
      },
      {
        id: 'audit',
        label: navigationCopy.items.audit,
        to: '/system/audit',
        icon: ClipboardListIcon,
        adminOnly: true,
      },
    ],
  },
];

function isNavItemActive(item: NavigationItem, activeNavId?: NavId): boolean {
  if (!activeNavId) return false;
  if (item.id === activeNavId) return true;
  return Boolean(item.matchNavIds?.includes(activeNavId));
}

function resolveActiveNavId(matches: readonly MetadataMatch[]): NavId | undefined {
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const navId = matches[index]?.staticData.navId;
    if (navId) return navId;
  }
  return undefined;
}

function resolveBreadcrumbs(matches: readonly MetadataMatch[]): BreadcrumbItem[] {
  return matches.flatMap((match) =>
    match.staticData.breadcrumb
      ? [{ label: match.staticData.breadcrumb, pathname: match.pathname }]
      : [],
  );
}

function resolveAppLayout(matches: readonly MetadataMatch[]): AppLayout {
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const layout = matches[index]?.staticData.layout;
    if (layout) return layout;
  }
  return 'app';
}

function resolveRole(roleOrIsAdmin: boolean | NavAccountRole): NavAccountRole {
  if (typeof roleOrIsAdmin === 'boolean') {
    return roleOrIsAdmin ? 'ADMIN' : 'ENGINEER';
  }
  return roleOrIsAdmin;
}

function visibleNavigationSections(roleOrIsAdmin: boolean | NavAccountRole): NavigationSection[] {
  const role = resolveRole(roleOrIsAdmin);
  return navigationSections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => {
        if (role === 'VIEWER') return Boolean(item.viewerVisible);
        return !item.adminOnly || role === 'ADMIN';
      }),
    }))
    .filter((section) => section.items.length > 0);
}

export {
  geoAnalysisCenterNavIds,
  geoRunsNavIds,
  isNavItemActive,
  navigationSections,
  publishingNavIds,
  resolveActiveNavId,
  resolveAppLayout,
  resolveBreadcrumbs,
  visibleNavigationSections,
};
export type {
  AppLayout,
  BreadcrumbItem,
  MetadataMatch,
  NavAccountRole,
  NavId,
  NavigationItem,
  NavigationSection,
};
