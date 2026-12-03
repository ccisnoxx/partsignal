import { describe, expect, it } from 'vitest';

import {
  geoAnalysisCenterNavIds,
  geoRunsNavIds,
  isNavItemActive,
  publishingNavIds,
  resolveActiveNavId,
  resolveAppLayout,
  resolveBreadcrumbs,
  visibleNavigationSections,
  type MetadataMatch,
} from './navigation';

const matches = (...items: MetadataMatch[]) => items;

describe('路由导航元数据与 5 层信息架构', () => {
  it('从最深显式声明的路由继承 navId，不依赖 pathname 前缀', () => {
    expect(resolveActiveNavId(matches(
      { pathname: '/products', staticData: { navId: 'products', breadcrumb: '产品资料' } },
      { pathname: '/products/part-1', staticData: { breadcrumb: '产品详情' } },
    ))).toBe('products');

    expect(resolveActiveNavId(matches(
      { pathname: '/products', staticData: { navId: 'products' } },
      { pathname: '/products/part-1', staticData: { navId: 'users' } },
    ))).toBe('users');
  });

  it('按 VIEWER / ENGINEER / ADMIN 严格过滤 5 层导航，且不包含旧版迁移术语', () => {
    expect(resolveBreadcrumbs(matches(
      { pathname: '/', staticData: {} },
      { pathname: '/products', staticData: { breadcrumb: '产品资料' } },
      { pathname: '/products/part-1', staticData: { breadcrumb: '产品详情' } },
    ))).toEqual([
      { label: '产品资料', pathname: '/products' },
      { label: '产品详情', pathname: '/products/part-1' },
    ]);

    const viewerSections = visibleNavigationSections('VIEWER');
    expect(viewerSections.flatMap((section) => section.items.map((item) => item.id))).toEqual([
      'articles',
      'geo-dashboard',
      'geo-overview',
      'products',
    ]);
    expect(viewerSections.flatMap((section) => section.items.map((item) => item.label))).toEqual([
      '文章库',
      '效果总览',
      '分析中心',
      '产品资料',
    ]);

    const engineerSections = visibleNavigationSections('ENGINEER');
    expect(engineerSections.map((section) => section.id)).toEqual([
      'workbench',
      'content',
      'geo',
      'catalog',
    ]);
    expect(engineerSections[0]?.items.map((item) => item.label)).toEqual(['今日工作', '今日监测']);
    expect(engineerSections[1]?.items.map((item) => item.label)).toEqual([
      '内容活动',
      '内容任务',
      '文章库',
      '发布管理',
    ]);
    expect(engineerSections[2]?.items.map((item) => item.label)).toEqual([
      '效果总览',
      '分析中心',
      '监测计划',
      '采集运行',
      '优化机会',
    ]);
    expect(engineerSections[3]?.items.map((item) => item.label)).toEqual([
      '产品资料',
      '监测对象',
      '问题主题',
      '监测问题',
    ]);
    expect(engineerSections.some((section) => section.id === 'settings')).toBe(false);

    const adminSections = visibleNavigationSections('ADMIN');
    expect(adminSections.map((section) => section.id)).toEqual([
      'workbench',
      'content',
      'geo',
      'catalog',
      'settings',
    ]);
    const settingsSection = adminSections[4];
    expect(settingsSection?.pinnedBottom).toBe(true);
    expect(settingsSection?.items.map((item) => item.label)).toEqual([
      '平台与发布渠道',
      '提示词模板',
      'AI 服务渠道',
      '采集配置',
      '指标规则与阈值',
      '用户与权限',
      '审计日志',
    ]);

    const allLabels = adminSections.flatMap((section) => [
      section.label,
      ...section.items.map((item) => item.label),
    ]);
    for (const label of allLabels) {
      expect(label).not.toMatch(/旧版|Legacy|V1|V2/i);
    }
  });

  it('隔离效果总览与分析中心高亮，并正确聚合发布管理与采集运行子路由', () => {
    const items = visibleNavigationSections('ENGINEER').flatMap((section) => section.items);
    const dashboardItem = items.find((item) => item.id === 'geo-dashboard')!;
    const analysisItem = items.find((item) => item.id === 'geo-overview')!;
    const publishingItem = items.find((item) => item.id === 'publishing-work')!;
    const runsItem = items.find((item) => item.id === 'geo-runs')!;

    expect(isNavItemActive(dashboardItem, 'geo-dashboard')).toBe(true);
    for (const subId of geoAnalysisCenterNavIds) {
      expect(isNavItemActive(dashboardItem, subId)).toBe(false);
      expect(isNavItemActive(analysisItem, subId)).toBe(true);
    }
    expect(isNavItemActive(analysisItem, 'geo-dashboard')).toBe(false);

    for (const pubId of publishingNavIds) {
      expect(isNavItemActive(publishingItem, pubId)).toBe(true);
    }
    for (const runId of geoRunsNavIds) {
      expect(isNavItemActive(runsItem, runId)).toBe(true);
    }
  });

  it('只由最深显式路由切换打印布局', () => {
    expect(resolveAppLayout(matches(
      { pathname: '/geo/dashboard', staticData: {} },
      { pathname: '/geo/dashboard/print', staticData: { layout: 'print' } },
    ))).toBe('print');
    expect(resolveAppLayout(matches({ pathname: '/geo/dashboard', staticData: {} }))).toBe('app');
  });
});
