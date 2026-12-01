import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';

import { api } from '@/shared/api/client';
import type { components } from '@/shared/api/generated/schema';

export type Article = components['schemas']['ArticleOut'];
export type ArticleDetail = components['schemas']['ArticleDetail'];
export type ArticleList = components['schemas']['ArticleList'];
export type ArticlePublication = components['schemas']['ArticlePublicationOut'];
export type ArticleRevision = components['schemas']['ArticleRevisionOut'];
export type ArticleAiGenerationSnapshot = components['schemas']['ArticleAiGenerationSnapshotOut'];
export type ArticleCreateRequest = components['schemas']['ArticleCreateRequest'];
export type ArticleUpdateRequest = components['schemas']['ArticleUpdateRequest'];
export type ArticleGenerateDraftRequest = components['schemas']['ArticleGenerateDraftRequest'];
export type ArticlePublicationCreateRequest = components['schemas']['ArticlePublicationCreateRequest'];
export type ArticlePublicationUpdateRequest = components['schemas']['ArticlePublicationUpdateRequest'];
export type ProductPromptCopyBundleRequest = components['schemas']['ProductPromptCopyBundleRequest'];
export type ProductPromptCopyBundleOut = components['schemas']['ProductPromptCopyBundleOut'];
export type ArticleGenerationModelOption = components['schemas']['GenerationOptionModel'];
export type PlatformProfile = components['schemas']['PlatformProfile'];
export type ArticleProductOption = {
  id: string;
  brand: string;
  part_number: string;
};
export type ArticleProductPage = {
  items: ArticleProductOption[];
  page: number;
  page_size: number;
  total: number;
};

export type ArticlesFilterParams = {
  product_id?: string;
  origin_type?: components['schemas']['ArticleOriginType'];
  status?: components['schemas']['ArticleStatus'];
  q?: string;
  page?: number;
  page_size?: number;
};

export class ArticleRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ArticleRequestError';
  }
}

export const articleKeys = {
  lists: () => ['articles', 'list'] as const,
  list: (params: ArticlesFilterParams) => ['articles', 'list', params] as const,
  details: () => ['articles', 'detail'] as const,
  detail: (id: string) => ['articles', 'detail', id] as const,
  publications: () => ['articles', 'publications'] as const,
  generationModels: () => ['articles', 'generation-models'] as const,
  productOptions: (search: string) => ['articles', 'product-options', search] as const,
  productById: (id: string) => ['articles', 'product-option-by-id', id] as const,
  platformProfiles: () => ['articles', 'platform-profiles', 'enabled'] as const,
};

function unwrapError(action: string, result: { error?: unknown; response: Response }): ArticleRequestError {
  const err = result.error as {
    error?: { code?: string; message?: string; request_id?: string };
  } | undefined;
  const code = err?.error?.code;
  const requestId = err?.error?.request_id;
  const baseMessage = err?.error?.message ?? `${action}失败（HTTP ${result.response.status}）`;
  const msg = requestId ? `${baseMessage}（请求 ID：${requestId}）` : baseMessage;
  return new ArticleRequestError(msg, result.response.status, code, requestId);
}

export function articlesListQueryOptions(params: ArticlesFilterParams) {
  return queryOptions({
    queryKey: articleKeys.list(params),
    queryFn: async (): Promise<ArticleList> => {
      const result = await api.GET('/api/v1/articles', { params: { query: params } });
      if (!result.data) throw unwrapError('读取文章列表', result);
      return result.data;
    },
    staleTime: 15_000,
  });
}

export function articleDetailQueryOptions(articleId: string) {
  return queryOptions({
    queryKey: articleKeys.detail(articleId),
    queryFn: async (): Promise<ArticleDetail> => {
      const result = await api.GET('/api/v1/articles/{article_id}', {
        params: { path: { article_id: articleId } },
      });
      if (!result.data) throw unwrapError('读取文章详情', result);
      return result.data;
    },
    staleTime: 15_000,
  });
}

export function articleGenerationModelsQueryOptions() {
  return queryOptions({
    queryKey: articleKeys.generationModels(),
    queryFn: async (): Promise<ArticleGenerationModelOption[]> => {
      const result = await api.GET('/api/v1/articles/generation-models');
      if (!result.data) throw unwrapError('读取可用 AI 模型列表', result);
      return result.data.items;
    },
    staleTime: 30_000,
    retry: false,
  });
}

export const PRODUCT_OPTIONS_PAGE_SIZE = 100;

export function articleProductByIdQueryOptions(productId: string) {
  return queryOptions({
    queryKey: articleKeys.productById(productId),
    queryFn: async ({ signal }): Promise<ArticleProductOption> => {
      const result = await api.GET('/api/v1/products/{product_id}', {
        params: { path: { product_id: productId } },
        signal,
      });
      if (!result.data) throw unwrapError('读取已选产品', result);
      return {
        id: result.data.id,
        brand: result.data.brand,
        part_number: result.data.part_number,
      };
    },
    staleTime: 60_000,
    retry: false,
  });
}

export function articleProductOptionsInfiniteQueryOptions(search: string) {
  const normalized = search.trim();
  return infiniteQueryOptions({
    queryKey: articleKeys.productOptions(normalized),
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }): Promise<ArticleProductPage> => {
      const result = await api.GET('/api/v1/products', {
        params: {
          query: {
            page: pageParam,
            page_size: PRODUCT_OPTIONS_PAGE_SIZE,
            ...(normalized ? { search: normalized } : {}),
          },
        },
        signal,
      });
      if (!result.data) throw unwrapError('读取产品选项列表', result);
      return {
        items: result.data.items.map((item) => ({
          id: item.id,
          brand: item.brand,
          part_number: item.part_number,
        })),
        page: result.data.page,
        page_size: result.data.page_size,
        total: result.data.total,
      };
    },
    getNextPageParam: (lastPage) =>
      lastPage.page * lastPage.page_size < lastPage.total ? lastPage.page + 1 : undefined,
    staleTime: 30_000,
  });
}

export function platformProfilesSimpleQueryOptions() {
  return queryOptions({
    queryKey: articleKeys.platformProfiles(),
    queryFn: async (): Promise<PlatformProfile[]> => {
      const result = await api.GET('/api/v1/platform-profiles', {
        params: { query: { status: 'ENABLED' } },
      });
      if (!result.data) throw unwrapError('读取平台档案列表', result);
      return result.data.items;
    },
    staleTime: 30_000,
    retry: false,
  });
}

export async function createArticle(
  body: ArticleCreateRequest,
  csrfToken: string,
): Promise<ArticleDetail> {
  const result = await api.POST('/api/v1/articles', {
    params: { header: { 'X-CSRF-Token': csrfToken } },
    body,
  });
  if (!result.data) throw unwrapError('录入文章', result);
  return result.data;
}

export async function generateArticleDraft(
  body: ArticleGenerateDraftRequest,
  idempotencyKey: string,
  csrfToken: string,
): Promise<ArticleDetail> {
  const result = await api.POST('/api/v1/articles/generate-draft', {
    params: {
      header: {
        'Idempotency-Key': idempotencyKey,
        'X-CSRF-Token': csrfToken,
      },
    },
    body,
  });
  if (!result.data) throw unwrapError('系统 AI 生成草稿', result);
  return result.data;
}

export async function updateArticle(
  articleId: string,
  body: ArticleUpdateRequest,
  csrfToken: string,
): Promise<ArticleDetail> {
  const result = await api.PATCH('/api/v1/articles/{article_id}', {
    params: { path: { article_id: articleId }, header: { 'X-CSRF-Token': csrfToken } },
    body,
  });
  if (!result.data) throw unwrapError('更新文章', result);
  return result.data;
}

export async function createArticlePublication(
  articleId: string,
  body: ArticlePublicationCreateRequest,
  csrfToken: string,
): Promise<ArticlePublication> {
  const result = await api.POST('/api/v1/articles/{article_id}/publications', {
    params: { path: { article_id: articleId }, header: { 'X-CSRF-Token': csrfToken } },
    body,
  });
  if (!result.data) throw unwrapError('登记发布位置', result);
  return result.data;
}

export async function updateArticlePublication(
  publicationId: string,
  body: ArticlePublicationUpdateRequest,
  csrfToken: string,
): Promise<ArticlePublication> {
  const result = await api.PATCH('/api/v1/article-publications/{publication_id}', {
    params: { path: { publication_id: publicationId }, header: { 'X-CSRF-Token': csrfToken } },
    body,
  });
  if (!result.data) throw unwrapError('更新发布记录', result);
  return result.data;
}

export async function buildProductPromptCopyBundle(
  productId: string,
  body: ProductPromptCopyBundleRequest,
  csrfToken: string,
): Promise<ProductPromptCopyBundleOut> {
  const result = await api.POST('/api/v1/products/{product_id}/prompt-copy-bundle', {
    params: { path: { product_id: productId }, header: { 'X-CSRF-Token': csrfToken } },
    body,
  });
  if (!result.data) throw unwrapError('生成提示词复制包', result);
  return result.data;
}
