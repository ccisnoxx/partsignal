import { queryOptions } from '@tanstack/react-query';

import { api } from '@/shared/api/client';
import type { components } from '@/shared/api/generated/schema';
import {
  geoObservationSearchToApiParams,
  type GeoObservationListApiParams,
  type GeoObservationSearch,
} from './geo-observation-list.model';
import {
  geoInsightSearchToApiParams,
  type GeoInsightSearch,
  type GeoInsightsApiParams,
  type GeoOptimizationTargetField,
} from './geo-insights.model';
import {
  queryTopicSearchToApiParams,
  type QueryTopicCreate,
  type QueryTopicSearch,
  type QueryTopicUpdate,
} from './query-topic-list.model';
import { assertGeoObservationDetail } from './geo-observation-detail.model';

type ErrorDetail = components['schemas']['ErrorDetail'];
type ErrorEnvelope = components['schemas']['ErrorEnvelope'];
type GeoOptimizationContentTaskCreate = components['schemas']['GeoOptimizationContentTaskCreate'];

class GeoRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly detail?: ErrorDetail,
  ) {
    super(message);
    this.name = 'GeoRequestError';
  }
}

const geoKeys = {
  insights: () => ['geo', 'insights'] as const,
  insight: (params: GeoInsightsApiParams) => ['geo', 'insights', params] as const,
  lists: () => ['geo', 'observations', 'list'] as const,
  list: (params: GeoObservationListApiParams) => (
    ['geo', 'observations', 'list', params] as const
  ),
  details: () => ['geo', 'observations', 'detail'] as const,
  detail: (observationId: string) => (
    ['geo', 'observations', 'detail', observationId.toLowerCase()] as const
  ),
  topics: () => ['geo', 'query-topics'] as const,
  topicOptions: () => ['geo', 'query-topics', 'options'] as const,
  topicLists: () => ['geo', 'query-topics', 'list'] as const,
  topicList: (params: ReturnType<typeof queryTopicSearchToApiParams>) => (
    ['geo', 'query-topics', 'list', params] as const
  ),
};

function geoInsightsQueryOptions(search: GeoInsightSearch) {
  const params = geoInsightSearchToApiParams(search);
  return queryOptions({
    queryKey: geoKeys.insight(params),
    queryFn: async () => {
      const result = await api.GET('/api/v1/geo-insights', {
        params: { query: params },
      });
      if (!result.data) throw geoRequestError('读取 GEO 洞察', result);
      return result.data;
    },
    refetchOnWindowFocus: 'always',
    retry: false,
    retryOnMount: false,
    staleTime: 30_000,
  });
}

function geoObservationDetailQueryOptions(observationId: string) {
  return queryOptions({
    queryKey: geoKeys.detail(observationId),
    queryFn: async () => {
      const result = await api.GET('/api/v1/geo-observations/{observation_id}/detail', {
        params: { path: { observation_id: observationId } },
      });
      if (!result.data) throw geoRequestError('读取 GEO 观测详情', result);
      return assertGeoObservationDetail(result.data, observationId);
    },
    refetchOnWindowFocus: 'always',
    retry: false,
    retryOnMount: false,
    staleTime: 30_000,
  });
}

function geoObservationListQueryOptions(search: GeoObservationSearch) {
  const params = geoObservationSearchToApiParams(search);
  return queryOptions({
    queryKey: geoKeys.list(params),
    queryFn: async () => {
      const result = await api.GET('/api/v1/geo-observations/list-items', {
        params: { query: params },
      });
      if (!result.data) throw geoRequestError('读取 GEO 观测列表', result);
      return result.data;
    },
    refetchOnWindowFocus: 'always',
    retry: false,
    retryOnMount: false,
    staleTime: 30_000,
  });
}

function queryTopicsQueryOptions() {
  return queryOptions({
    queryKey: geoKeys.topicOptions(),
    queryFn: async () => {
      const result = await api.GET('/api/v1/query-topics');
      if (!result.data) throw geoRequestError('读取 GEO 问题主题', result);
      return result.data;
    },
    refetchOnWindowFocus: 'always',
    retry: false,
    retryOnMount: false,
    staleTime: 30_000,
  });
}

function queryTopicListQueryOptions(search: QueryTopicSearch) {
  const params = queryTopicSearchToApiParams(search);
  return queryOptions({
    queryKey: geoKeys.topicList(params),
    queryFn: async () => {
      const result = await api.GET('/api/v1/query-topics/list-items', {
        params: { query: params },
      });
      if (!result.data) throw geoRequestError('读取 Query Topic 列表', result);
      return result.data;
    },
    refetchOnWindowFocus: 'always',
    retry: false,
    retryOnMount: false,
    staleTime: 30_000,
  });
}

async function createQueryTopic(body: QueryTopicCreate, csrfToken: string | null) {
  const result = await api.POST('/api/v1/query-topics', {
    body,
    params: { header: { 'X-CSRF-Token': requireCsrfToken(csrfToken, '创建 Query Topic') } },
  });
  if (result.data) return result.data;
  throw geoRequestError('创建 Query Topic', result);
}

async function updateQueryTopic(
  topicId: string,
  body: QueryTopicUpdate,
  csrfToken: string | null,
) {
  const result = await api.PATCH('/api/v1/query-topics/{query_topic_id}', {
    body,
    params: {
      path: { query_topic_id: topicId },
      header: { 'X-CSRF-Token': requireCsrfToken(csrfToken, '更新 Query Topic') },
    },
  });
  if (result.data) return result.data;
  throw geoRequestError('更新 Query Topic', result);
}

async function deleteQueryTopic(
  topicId: string,
  expectedRevision: number,
  csrfToken: string | null,
) {
  const result = await api.DELETE('/api/v1/query-topics/{query_topic_id}', {
    params: {
      path: { query_topic_id: topicId },
      query: { expected_revision: expectedRevision },
      header: { 'X-CSRF-Token': requireCsrfToken(csrfToken, '删除 Query Topic') },
    },
  });
  if (result.response.ok) return;
  throw geoRequestError('删除 Query Topic', result);
}

async function createGeoOptimizationContentTask(
  body: GeoOptimizationContentTaskCreate,
  csrfToken: string | null,
  idempotencyKey: string,
) {
  const result = await api.POST('/api/v1/geo-insights/optimization-content-tasks', {
    body,
    params: {
      header: {
        'X-CSRF-Token': requireCsrfToken(csrfToken, '创建 GEO 优化任务'),
        'Idempotency-Key': idempotencyKey,
      },
    },
  });
  if (result.data) return result.data;
  throw geoRequestError('创建 GEO 优化任务', result);
}

type GeoOptimizationErrorMapping = {
  fields: Partial<Record<GeoOptimizationTargetField, string>>;
  formMessage?: string;
  requestId?: string;
  code?: string;
  stale: boolean;
};

function mapGeoOptimizationError(error: unknown): GeoOptimizationErrorMapping {
  if (!(error instanceof GeoRequestError) || !error.detail) {
    return {
      fields: {},
      formMessage: error instanceof Error ? error.message : '创建 GEO 优化任务失败',
      stale: false,
    };
  }
  const allowed = new Set<GeoOptimizationTargetField>([
    'product_id', 'platform_profile_id', 'fact_version_id',
  ]);
  const fields: Partial<Record<GeoOptimizationTargetField, string>> = {};
  const issues = error.detail.details.errors;
  let unknownIssue = false;
  if (Array.isArray(issues)) {
    for (const issue of issues) {
      if (!issue || typeof issue !== 'object') {
        unknownIssue = true;
        continue;
      }
      const loc = 'loc' in issue ? issue.loc : undefined;
      const message = 'msg' in issue ? issue.msg : undefined;
      const field = Array.isArray(loc) && loc.length === 2 && loc[0] === 'body'
        ? loc[1]
        : undefined;
      if (typeof field === 'string' && allowed.has(field as GeoOptimizationTargetField)
        && typeof message === 'string') {
        fields[field as GeoOptimizationTargetField] ??= message;
      } else {
        unknownIssue = true;
      }
    }
  }
  return {
    fields,
    formMessage: Object.keys(fields).length === 0 || unknownIssue
      ? error.detail.message
      : undefined,
    requestId: error.detail.request_id,
    code: error.detail.code,
    stale: error.status === 409,
  };
}

async function deleteGeoObservation(observationId: string, csrfToken: string | null) {
  if (!csrfToken) throw new GeoRequestError('缺少会话安全令牌，无法删除 GEO 观测');
  const result = await api.DELETE('/api/v1/geo-observations/{observation_id}', {
    params: {
      path: { observation_id: observationId },
      header: { 'X-CSRF-Token': csrfToken },
    },
  });
  if (!result.response.ok) throw geoRequestError('删除 GEO 观测', result);
}

function requireCsrfToken(csrfToken: string | null, action: string) {
  if (csrfToken) return csrfToken;
  throw new GeoRequestError(`缺少会话安全令牌，无法${action}`);
}

function geoRequestError(
  action: string,
  result: { error?: unknown; response: Response },
) {
  if (isErrorEnvelope(result.error)) {
    const detail = result.error.error;
    return new GeoRequestError(
      `${detail.message}（请求 ID：${detail.request_id}）`,
      result.response.status,
      detail,
    );
  }
  return new GeoRequestError(
    `${action}失败（HTTP ${result.response.status}）`,
    result.response.status,
  );
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  if (!value || typeof value !== 'object' || !('error' in value)) return false;
  const detail = value.error;
  return Boolean(
    detail
    && typeof detail === 'object'
    && 'code' in detail
    && typeof detail.code === 'string'
    && 'message' in detail
    && typeof detail.message === 'string'
    && 'request_id' in detail
    && typeof detail.request_id === 'string',
  );
}

export {
  createGeoOptimizationContentTask,
  createQueryTopic,
  deleteQueryTopic,
  deleteGeoObservation,
  GeoRequestError,
  geoKeys,
  geoInsightsQueryOptions,
  geoObservationDetailQueryOptions,
  geoObservationListQueryOptions,
  queryTopicsQueryOptions,
  queryTopicListQueryOptions,
  mapGeoOptimizationError,
  updateQueryTopic,
};
