import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * 旧版人工观测追加更正路由已由后端永久冻结（不再提供更正上下文与写入入口）。
 * 保留兼容路由并将旧书签/旧链接直接重定向至对应历史观测详情页。
 */
export const Route = createFileRoute('/_app/geo/observations/$observationId_/correct')({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/geo/observations/$observationId',
      params: { observationId: params.observationId },
      replace: true,
    });
  },
  staticData: { breadcrumb: '历史观测详情' },
  component: () => null,
});
