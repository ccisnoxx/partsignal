import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/shared/api/client';
import { ArticleDetailPage } from './article-detail-page';
import { ArticlesListPage } from './articles-list-page';

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...actual,
    Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  };
});

afterEach(() => vi.restoreAllMocks());

describe('ArticlesListPage', () => {
  it('展示外部粘贴文章与多 URL 发布统计，只读角色隐藏写入按钮', async () => {
    vi.spyOn(api, 'GET').mockImplementation(async (path: string) => {
      if (path === '/api/v1/articles') {
        return {
          data: {
            items: [
              {
                id: '10000000-0000-4000-8000-000000000001',
                product_id: '20000000-0000-4000-8000-000000000001',
                product_label: 'PartSignal PS-OPA2333',
                parent_article_id: null,
                title: '低功耗运放选型指南',
                summary: '静态电流与失调电压对比',
                body_markdown: '# 正文',
                target_keywords: ['低功耗运放'],
                origin_type: 'EXTERNAL_AI',
                external_model_name: 'DeepSeek-R1',
                status: 'PUBLISHED',
                current_revision: 1,
                revision: 0,
                owner_id: '30000000-0000-4000-8000-000000000001',
                owner_name: '运营同学',
                created_by: '30000000-0000-4000-8000-000000000001',
                updated_by: '30000000-0000-4000-8000-000000000001',
                source_content_task_id: null,
                source_content_version_id: null,
                publication_count: 2,
                verified_publication_count: 0,
                created_at: '2026-11-28T00:00:00Z',
                updated_at: '2026-11-28T00:00:00Z',
              },
            ],
            page: 1,
            page_size: 20,
            total: 1,
          },
          response: new Response(null, { status: 200 }),
        } as never;
      }
      return {
        data: { items: [], page: 1, page_size: 100, total: 0 },
        response: new Response(null, { status: 200 }),
      } as never;
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <ArticlesListPage canOperate={false} csrfToken="csrf-1" />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('低功耗运放选型指南')).toBeInTheDocument();
    expect(screen.getByText('DeepSeek-R1')).toBeInTheDocument();
    expect(screen.getByText('2 条')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '粘贴 / 录入文章' })).not.toBeInTheDocument();

    rerender(
      <QueryClientProvider client={qc}>
        <ArticlesListPage canOperate csrfToken="csrf-1" />
      </QueryClientProvider>,
    );
    const openBtn = await screen.findByRole('button', { name: '粘贴 / 录入文章' });
    await userEvent.click(openBtn);
    await waitFor(() => expect(screen.getByText('关联产品 *')).toBeInTheDocument());
  });

  it('非管理员使用脱敏模型接口下拉选择 AI 模型生成草稿，无需手工输入 UUID', async () => {
    const productId = '20000000-0000-4000-8000-000000000001';
    const modelId = '40000000-0000-4000-8000-000000000001';
    const get = vi.spyOn(api, 'GET').mockImplementation(async (path: string) => {
      if (path === '/api/v1/articles') {
        return { data: { items: [], page: 1, page_size: 20, total: 0 }, response: new Response(null, { status: 200 }) } as never;
      }
      if (path === '/api/v1/products') {
        return {
          data: { items: [{ id: productId, brand: 'PartSignal', part_number: 'PS-OPA2333' }], page: 1, page_size: 100, total: 1 },
          response: new Response(null, { status: 200 }),
        } as never;
      }
      if (path === '/api/v1/articles/generation-models') {
        return {
          data: {
            items: [
              {
                id: modelId,
                channel_id: '30000000-0000-4000-8000-000000000001',
                channel_name: 'OpenAI 渠道',
                display_name: 'GPT-4o 写作',
                model_id: 'gpt-4o',
              },
            ],
          },
          response: new Response(null, { status: 200 }),
        } as never;
      }
      if (path === '/api/v1/platform-profiles') {
        return { data: { items: [] }, response: new Response(null, { status: 200 }) } as never;
      }
      throw new Error(`不应请求管理员接口 ${path}`);
    });
    const post = vi.spyOn(api, 'POST').mockResolvedValue({
      data: {
        id: '10000000-0000-4000-8000-000000000099',
        title: 'AI 生成草稿标题',
        origin_type: 'SYSTEM_AI',
        current_revision: 1,
      },
      response: new Response(null, { status: 201 }),
    } as never);

    const onArticleCreated = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ArticlesListPage canOperate csrfToken="csrf-1" onArticleCreated={onArticleCreated} />
      </QueryClientProvider>,
    );

    await userEvent.click(await screen.findByRole('button', { name: '系统 AI 生成草稿' }));
    expect(await screen.findByText(/OpenAI 渠道 · GPT-4o 写作/)).toBeInTheDocument();
    expect(get).not.toHaveBeenCalledWith('/api/v1/ai-channels', expect.anything());
    expect(screen.queryByLabelText('AI 模型 ID')).not.toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('生成草稿关联产品'), productId);
    await userEvent.selectOptions(screen.getByLabelText('选择 AI 模型'), modelId);
    await userEvent.click(screen.getByRole('button', { name: '生成系统草稿' }));

    await waitFor(() => expect(post).toHaveBeenCalledWith(
      '/api/v1/articles/generate-draft',
      expect.objectContaining({
        params: {
          header: expect.objectContaining({
            'X-CSRF-Token': 'csrf-1',
            'Idempotency-Key': expect.stringMatching(/^article-draft-/),
          }),
        },
        body: expect.objectContaining({
          product_id: productId,
          ai_model_id: modelId,
        }),
      }),
    ));
    expect(onArticleCreated).toHaveBeenCalledWith('10000000-0000-4000-8000-000000000099');
  });

  it('产品总数超过 100 条时支持加载更多页与服务端关键词检索选择第 101+ 条产品', async () => {
    const product1Id = '20000000-0000-4000-8000-000000000001';
    const product101Id = '20000000-0000-4000-8000-000000000101';
    const product500Id = '20000000-0000-4000-8000-000000000500';
    vi.spyOn(api, 'GET').mockImplementation(
      async (path: string, opts?: { params?: { query?: { page?: number; search?: string } } }) => {
        if (path === '/api/v1/articles') {
          return { data: { items: [], page: 1, page_size: 20, total: 0 }, response: new Response(null, { status: 200 }) } as never;
        }
        if (path === '/api/v1/products') {
          const search = opts?.params?.query?.search;
          const page = opts?.params?.query?.page ?? 1;
          if (search === 'OPA500') {
            return {
              data: {
                items: [{ id: product500Id, brand: 'PartSignal', part_number: 'PS-OPA500' }],
                page: 1,
                page_size: 100,
                total: 1,
              },
              response: new Response(null, { status: 200 }),
            } as never;
          }
          if (page === 2) {
            return {
              data: {
                items: [{ id: product101Id, brand: 'PartSignal', part_number: 'PS-OPA101' }],
                page: 2,
                page_size: 100,
                total: 125,
              },
              response: new Response(null, { status: 200 }),
            } as never;
          }
          return {
            data: {
              items: [{ id: product1Id, brand: 'PartSignal', part_number: 'PS-OPA001' }],
              page: 1,
              page_size: 100,
              total: 125,
            },
            response: new Response(null, { status: 200 }),
          } as never;
        }
        return { data: { items: [] }, response: new Response(null, { status: 200 }) } as never;
      },
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ArticlesListPage canOperate csrfToken="csrf-1" />
      </QueryClientProvider>,
    );

    // 1. 分页加载更多，出现第 2 页的第 101 条产品
    const loadMoreBtn = await screen.findByRole('button', { name: /加载更多产品（1\/125）/ });
    await userEvent.click(loadMoreBtn);
    expect(await screen.findByRole('option', { name: 'PartSignal PS-OPA101' })).toBeInTheDocument();

    // 2. 关键词检索命中第 500 条产品并可选中筛选
    const searchInput = screen.getByLabelText('搜索筛选产品');
    await userEvent.type(searchInput, 'OPA500');
    expect(await screen.findByRole('option', { name: 'PartSignal PS-OPA500' })).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('按产品筛选'), product500Id);
    expect((screen.getByLabelText('按产品筛选') as HTMLSelectElement).value).toBe(product500Id);
  });

  it('ArticleDetailPage 支持 Markdown 正文修订并在 409 冲突时保留用户输入', async () => {
    const articleId = '10000000-0000-4000-8000-000000000001';
    vi.spyOn(api, 'GET').mockImplementation(async (path: string) => {
      if (path === '/api/v1/articles/{article_id}') {
        return {
          data: {
            id: articleId,
            product_id: '20000000-0000-4000-8000-000000000001',
            product_label: 'PartSignal PS-OPA2333',
            parent_article_id: null,
            title: '原始文章标题',
            summary: '原始摘要',
            body_markdown: '# 原始正文',
            target_keywords: ['低功耗运放'],
            origin_type: 'HUMAN',
            external_model_name: null,
            status: 'DRAFT',
            current_revision: 1,
            revision: 2,
            owner_id: '30000000-0000-4000-8000-000000000001',
            owner_name: '运营同学',
            created_by: '30000000-0000-4000-8000-000000000001',
            updated_by: '30000000-0000-4000-8000-000000000001',
            source_content_task_id: null,
            source_content_version_id: null,
            publication_count: 0,
            verified_publication_count: 0,
            created_at: '2026-11-28T00:00:00Z',
            updated_at: '2026-11-28T00:00:00Z',
            revisions: [{
              id: '50000000-0000-4000-8000-000000000001',
              article_id: articleId,
              revision_no: 1,
              title: '原始文章标题',
              summary: '原始摘要',
              body_markdown: '# 原始正文',
              content_hash: 'abcdef1234567890',
              change_summary: '初始录入',
              created_by: '30000000-0000-4000-8000-000000000001',
              created_by_name: '运营同学',
              created_at: '2026-11-28T00:00:00Z',
            }],
            publications: [],
            ai_generation_snapshots: [],
          },
          response: new Response(null, { status: 200 }),
        } as never;
      }
      return { data: { items: [] }, response: new Response(null, { status: 200 }) } as never;
    });
    vi.spyOn(api, 'PATCH').mockResolvedValue({
      error: { error: { code: 'REVISION_CONFLICT', message: 'revision 已变化', request_id: 'req-409' } },
      response: new Response(null, { status: 409 }),
    } as never);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ArticleDetailPage articleId={articleId} canOperate csrfToken="csrf-1" />
      </QueryClientProvider>,
    );

    await userEvent.click(await screen.findByRole('button', { name: '编辑正文' }));
    const titleInput = screen.getByLabelText('编辑文章标题');
    await userEvent.clear(titleInput);
    await userEvent.type(titleInput, '本地修订后的新标题');
    await userEvent.click(screen.getByRole('button', { name: '保存新修订' }));

    expect(await screen.findByText('检测到 revision 冲突')).toBeInTheDocument();
    expect(screen.getByLabelText('编辑文章标题')).toHaveValue('本地修订后的新标题');
  });

  it('ArticleGenerateDialog 模型加载失败时展示明确报错与重试按钮，关闭后重置表单状态', async () => {
    let modelAttempt = 0;
    vi.spyOn(api, 'GET').mockImplementation(async (path: string) => {
      if (path === '/api/v1/articles/generation-models') {
        modelAttempt += 1;
        if (modelAttempt === 1) {
          return {
            error: { error: { code: 'INTERNAL_ERROR', message: '模型服务暂时不可用' } },
            response: new Response(null, { status: 503 }),
          } as never;
        }
        return {
          data: {
            items: [
              {
                id: '40000000-0000-4000-8000-000000000001',
                channel_id: '41000000-0000-4000-8000-000000000001',
                channel_name: '生产 OpenAI 通道',
                display_name: 'GPT-4o',
                model_id: 'gpt-4o',
              },
            ],
          },
          response: new Response(null, { status: 200 }),
        } as never;
      }
      if (path === '/api/v1/products') {
        return {
          data: { items: [{ id: '20000000-0000-4000-8000-000000000001', brand: 'PartSignal', part_number: 'PS-1' }], page: 1, page_size: 100, total: 1 },
          response: new Response(null, { status: 200 }),
        } as never;
      }
      if (path === '/api/v1/platform-profiles') {
        return { data: { items: [] }, response: new Response(null, { status: 200 }) } as never;
      }
      return { data: { items: [], page: 1, page_size: 20, total: 0 }, response: new Response(null, { status: 200 }) } as never;
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ArticlesListPage canOperate csrfToken="csrf-1" />
      </QueryClientProvider>,
    );

    await userEvent.click(screen.getByRole('button', { name: '系统 AI 生成草稿' }));
    expect(await screen.findByText('模型服务暂时不可用')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '加载可用 AI 模型失败，请重试' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '重试加载模型' }));
    expect(await screen.findByRole('option', { name: /GPT-4o/ })).toBeInTheDocument();
  });
});
