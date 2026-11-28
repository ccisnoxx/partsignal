import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthContextValue, AuthUser } from '@/app/auth/auth-provider';
import { advancePrincipalEpoch } from '@/app/auth/principal-epoch';
import { TooltipProvider } from '@/design-system/primitives/tooltip';
import { routeTree } from '@/routeTree.gen';
import { api } from '@/shared/api/client';
import type { components } from '@/shared/api/generated/schema';
import { createAuthenticatedTestQueryClient } from '@/test/auth-session';
import { ProductDetailPage } from './product-detail-page';

type ProductDetail = components['schemas']['ProductDetail'];

const productId = '00000000-0000-4000-8000-000000000001';
const admin: AuthUser = {
  id: '00000000-0000-4000-8000-000000000099',
  username: 'admin',
  display_name: '系统管理员',
  account_type: 'ADMIN',
  is_active: true,
  must_change_password: false,
  workflow_stage: 'ACTIVE',
  primary_task: 'MANAGE_USER',
  available_actions: [],
  deletion: null,
  revision: 1,
  created_at: '2026-08-08T00:00:00Z',
};
const auth: AuthContextValue = {
  user: admin,
  csrfToken: 'component-test-csrf',
  isLoading: false,
  isSigningOut: false,
  error: null,
  isAdmin: true,
  refresh: vi.fn(),
    reconcileUnknownPrincipalResult: async () => {},
    runPrincipalBoundary: async (command) => command(new AbortController().signal, { assertCanSend: () => {} }),
  signOut: vi.fn(),
};

const detail = {
  product: {
    id: productId,
    part_number: 'PS-001',
    brand: 'PartSignal',
    category: 'MCU',
    status: 'ACTIVE',
    workflow_stage: 'FACT_APPROVED',
    primary_task: 'CREATE_CONTENT_TASK',
    available_actions: ['UPDATE', 'DELETE'],
    deletion: { blockers: [] },
    source_owner: '产品经理 A',
    next_review_at: '2026-12-31T00:00:00Z',
    facts_freshness: 'FRESH',
    revision: 4,
    created_at: '2026-08-08T00:00:00Z',
    updated_at: '2026-08-09T00:00:00Z',
  },
  approved_fact: {
    id: '00000000-0000-4000-8000-000000000011',
    version: 3,
    status: 'APPROVED',
    classification: 'PUBLIC',
    approved_at: '2026-08-08T12:00:00Z',
  },
  pending_fact: {
    id: '00000000-0000-4000-8000-000000000012',
    version: 4,
    status: 'CHANGES_REQUESTED',
    classification: 'INTERNAL',
    created_at: '2026-08-09T01:00:00Z',
  },
  content: {
    task_count: 2,
    latest_task: {
      task_id: '00000000-0000-4000-8000-000000000021',
      workflow_stage: 'REVIEW_PENDING',
      created_at: '2026-08-09T02:00:00Z',
    },
  },
  publishing: {
    published_article_count: 1,
    latest: {
      work_id: '00000000-0000-4000-8000-000000000031',
      article_id: '00000000-0000-4000-8000-000000000031',
      status: 'COMPLETED',
      actual_title: 'PS-001 选型指南',
      updated_at: '2026-08-09T03:00:00Z',
    },
  },
  geo: {
    observation_count: 3,
    article_result_count: 2,
    discovery_rate: 0.5,
    mention_rate: null,
    accuracy_rate: 1,
  },
  activity: [
    {
      id: '00000000-0000-4000-8000-000000000041',
      kind: 'GEO_OBSERVATION',
      label: '创建 GEO 观测',
      timestamp: '2026-08-09T04:00:00Z',
      actor: {
        id: admin.id,
        username: admin.username,
        display_name: admin.display_name,
      },
      target: {
        kind: 'GEO_OBSERVATION',
        id: '00000000-0000-4000-8000-000000000042',
        label: 'GEO 观测',
      },
    },
    {
      id: '00000000-0000-4000-8000-000000000043',
      kind: 'PRODUCT',
      label: '创建产品',
      timestamp: '2026-08-08T00:00:00Z',
      actor: null,
      target: { kind: 'PRODUCT', id: productId, label: '产品' },
    },
  ],
} satisfies ProductDetail;

function renderDetail(entry = `/products/${productId}`) {
  const queryClient = createAuthenticatedTestQueryClient(auth);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [entry] }),
    context: { queryClient, auth },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} context={{ queryClient, auth }} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { queryClient, router, view };
}

function detailResponse(value: ProductDetail) {
  return { data: value, response: Response.json(value) } as never;
}

function renderDetailComponent(onDeleted: () => Promise<void>) {
  const queryClient = createAuthenticatedTestQueryClient(auth);
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ProductDetailPage
          csrfToken={auth.csrfToken}
          onDeleted={onDeleted}
          productId={productId}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

afterEach(() => vi.restoreAllMocks());

describe('ProductDetailPage', () => {
  it('按批准顺序展示全部 compact summary、产品手册附件、Activity 和服务端动作', async () => {
    const get = vi.spyOn(api, 'GET').mockImplementation(async (path) => {
      if (path === '/api/v1/products/{product_id}/detail') return detailResponse(detail);
      if (path === '/api/v1/products/{product_id}/materials') {
        return { data: { items: [] }, response: Response.json({ items: [] }) } as never;
      }
      throw new Error(`未声明的 GET ${path}`);
    });
    renderDetail();

    expect(await screen.findByRole('heading', { name: 'PS-001', level: 1 })).toBeInTheDocument();
    const detailArticle = screen.getByRole('article', { name: 'PS-001' });
    expect(within(detailArticle).getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      '摘要', '基本信息', '事实', '产品手册与附件', '内容任务', '发布成果', 'GEO 摘要', '最近 Activity',
    ]);
    expect(screen.getByText('下一步')).toBeInTheDocument();
    expect(screen.getByText('其他操作')).toBeInTheDocument();
    expect(screen.getByText('编辑产品')).toBeInTheDocument();
    expect(screen.getByText('删除产品')).toBeInTheDocument();
    expect(screen.queryByText('CREATE_CONTENT_TASK')).not.toBeInTheDocument();
    expect(screen.queryByText('UPDATE')).not.toBeInTheDocument();
    expect(screen.getByText('v3')).toHaveAttribute('href', `/products/${productId}/facts/versions/${detail.approved_fact.id}`);
    expect(screen.getByText(/最近任务：内容待审核/)).toBeInTheDocument();
    expect(screen.getByText(/PS-001 选型指南 · 已完成/)).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getAllByText('暂无').length).toBeGreaterThan(0);
    expect(screen.getByText('创建 GEO 观测')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '创建内容' })).toHaveAttribute('href', `/content/tasks/new?productId=${productId}`);
    expect(get).toHaveBeenCalledWith('/api/v1/products/{product_id}/detail', {
      params: { path: { product_id: productId } },
    });
    expect(get).toHaveBeenCalledWith('/api/v1/products/{product_id}/materials', {
      params: { path: { product_id: productId } },
    });

    const breadcrumb = screen.getByRole('navigation', { name: '面包屑' });
    expect(breadcrumb).toHaveTextContent('产品');
    expect(breadcrumb).toHaveTextContent('产品详情');
    expect(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: '产品资料' }))
      .toHaveAttribute('aria-current', 'page');
  });

  it.each([
    [404, '未找到产品'],
    [403, '无法访问产品详情'],
  ])('区分 HTTP %s 预期错误', async (status, heading) => {
    vi.spyOn(api, 'GET').mockResolvedValue({
      error: { error: { code: status === 404 ? 'PRODUCT_NOT_FOUND' : 'PERMISSION_DENIED', message: heading, details: {}, request_id: `req-${status}` } },
      response: Response.json({}, { status }),
    } as never);
    renderDetail();
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
  });

  it('普通错误保留 retry，空摘要不伪造数据', async () => {
    const empty = {
      ...detail,
      approved_fact: null,
      pending_fact: null,
      content: { task_count: 0, latest_task: null },
      publishing: { published_article_count: 0, latest: null },
      geo: { observation_count: 0, article_result_count: 0, discovery_rate: null, mention_rate: null, accuracy_rate: null },
      activity: [],
    } satisfies ProductDetail;
    let detailAttempts = 0;
    const get = vi.spyOn(api, 'GET').mockImplementation(async (path) => {
      if (path === '/api/v1/products/{product_id}/detail') {
        detailAttempts += 1;
        if (detailAttempts === 1) {
          return {
            error: { error: { code: 'DETAIL_UNAVAILABLE', message: '详情服务暂不可用', details: {}, request_id: 'req-error' } },
            response: Response.json({}, { status: 503 }),
          } as never;
        }
        return detailResponse(empty);
      }
      if (path === '/api/v1/products/{product_id}/materials') {
        return { data: { items: [] }, response: Response.json({ items: [] }) } as never;
      }
      throw new Error(`未声明的 GET ${path}`);
    });
    renderDetail();
    expect(await screen.findByRole('heading', { name: '产品详情加载失败' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('暂无 Activity')).toBeInTheDocument();
    expect(detailAttempts).toBe(2);
    expect(get).toHaveBeenCalledWith('/api/v1/products/{product_id}/materials', {
      params: { path: { product_id: productId } },
    });
  });

  it('产品手册附件支持列表展示、移除以及 VIEWER 只读边界，并接入 PUBLIC 提示词复制包', async () => {
    const fileId = '00000000-0000-4000-8000-000000000088';
    vi.spyOn(api, 'GET').mockImplementation(async (path) => {
      if (path === '/api/v1/products/{product_id}/detail') return detailResponse(detail);
      if (path === '/api/v1/products/{product_id}/materials') {
        return {
          data: {
            items: [{
              product_id: productId,
              file_id: fileId,
              display_label: 'PS-001 规格书 Rev 2',
              original_filename: 'ps-001-datasheet.pdf',
              content_type: 'application/pdf',
              size: 2048,
              created_by: admin.id,
              created_at: '2026-08-09T02:00:00Z',
            }],
          },
          response: Response.json({ items: [] }),
        } as never;
      }
      throw new Error(`未声明的 GET ${path}`);
    });
    const del = vi.spyOn(api, 'DELETE').mockResolvedValue({
      response: new Response(null, { status: 204 }),
    } as never);
    const post = vi.spyOn(api, 'POST').mockResolvedValue({
      data: {
        product_id: productId,
        product_label: 'PartSignal PS-001',
        facts_classification: 'PUBLIC',
        prompt_template_name: null,
        prompt_version_number: null,
        system_prompt: 'sys',
        user_prompt: 'usr',
        combined_copy_text: '# PUBLIC 脱敏资料\nPartSignal PS-001',
      },
      response: Response.json({}),
    } as never);

    const queryClient = createAuthenticatedTestQueryClient(auth);
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <ProductDetailPage canOperate={false} csrfToken={auth.csrfToken} onDeleted={vi.fn()} productId={productId} />
        </TooltipProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('PS-001 规格书 Rev 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '移除' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '复制公开资料与提示词' })).not.toBeInTheDocument();

    rerender(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <ProductDetailPage canOperate csrfToken={auth.csrfToken} onDeleted={vi.fn()} productId={productId} />
        </TooltipProvider>
      </QueryClientProvider>,
    );

    await userEvent.click(await screen.findByRole('button', { name: '移除' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/api/v1/products/{product_id}/materials/{file_id}', {
      params: {
        path: { product_id: productId, file_id: fileId },
        header: { 'X-CSRF-Token': auth.csrfToken },
      },
    }));

    await userEvent.click(screen.getByRole('button', { name: '复制公开资料与提示词' }));
    const copyDialog = await screen.findByRole('dialog', { name: '复制公开产品资料与提示词' });
    await userEvent.click(within(copyDialog).getByRole('button', { name: '生成并复制' }));
    expect(await within(copyDialog).findByDisplayValue(/PUBLIC 脱敏资料/)).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/api/v1/products/{product_id}/prompt-copy-bundle', expect.objectContaining({
      params: {
        path: { product_id: productId },
        header: { 'X-CSRF-Token': auth.csrfToken },
      },
    }));
  });

  it('UPDATE Dialog 只提交四字段与 expected_revision，并刷新 canonical detail', async () => {
    let current = detail;
    vi.spyOn(api, 'GET').mockImplementation(async () => detailResponse(current));
    const patch = vi.spyOn(api, 'PATCH').mockImplementation(async (_path, options) => {
      const body = (options as unknown as { body: components['schemas']['ProductUpdate'] }).body;
      current = { ...current, product: { ...current.product, category: body.category, revision: 5 } };
      return { data: current.product, response: Response.json(current.product) } as never;
    });
    renderDetail();

    await userEvent.click(await screen.findByRole('button', { name: '更多操作：PS-001' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: '编辑产品' }));
    const dialog = await screen.findByRole('dialog', { name: '编辑产品基本信息' });
    const category = within(dialog).getByRole('textbox', { name: '类别' });
    await userEvent.clear(category);
    await userEvent.type(category, 'Processor');
    await userEvent.click(within(dialog).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(patch).toHaveBeenCalledWith('/api/v1/products/{product_id}', {
      body: {
        expected_revision: 4,
        part_number: 'PS-001',
        brand: 'PartSignal',
        category: 'Processor',
        status: 'ACTIVE',
      },
      params: {
        path: { product_id: productId },
        header: { 'X-CSRF-Token': auth.csrfToken },
      },
    }));
    expect(await screen.findByText('Processor')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '编辑产品基本信息' })).not.toBeInTheDocument();
  });

  it('REVISION_CONFLICT 明确展示并重置为最新 canonical detail', async () => {
    let getCount = 0;
    vi.spyOn(api, 'GET').mockImplementation(async () => {
      getCount += 1;
      return detailResponse(getCount === 1 ? detail : {
        ...detail,
        product: { ...detail.product, brand: 'Canonical Brand', revision: 5 },
      });
    });
    vi.spyOn(api, 'PATCH').mockResolvedValue({
      error: { error: { code: 'REVISION_CONFLICT', message: '产品已被其他请求修改', details: {}, request_id: 'req-conflict' } },
      response: Response.json({}, { status: 409 }),
    } as never);
    renderDetail();

    await userEvent.click(await screen.findByRole('button', { name: '更多操作：PS-001' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: '编辑产品' }));
    const dialog = await screen.findByRole('dialog', { name: '编辑产品基本信息' });
    await userEvent.click(within(dialog).getByRole('button', { name: '保存' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('产品已被其他请求修改');
    expect(within(dialog).getByRole('textbox', { name: '品牌' })).toHaveValue('Canonical Brand');
    expect(within(dialog).getByText('请求 ID：req-conflict')).toBeInTheDocument();
  });

  it('DELETE blocker 使用最新 projection，成功删除后导航且不重取旧详情', async () => {
    let current: ProductDetail = {
      ...detail,
      product: {
        ...detail.product,
        available_actions: ['UPDATE'],
        deletion: { blockers: [{ type: 'CONTENT_TASK', count: 2 }] },
      },
    };
    const get = vi.spyOn(api, 'GET').mockImplementation(async (path) => {
      if (path === '/api/v1/products') {
        return { data: { items: [], page: 1, page_size: 20, total: 0 }, response: Response.json({}) } as never;
      }
      return detailResponse(current);
    });
    const remove = vi.spyOn(api, 'DELETE').mockResolvedValue({
      response: new Response(null, { status: 204 }),
    } as never);
    const rendered = renderDetail();

    await userEvent.click(await screen.findByRole('button', { name: '更多操作：PS-001' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: '查看删除条件' }));
    const conditions = await screen.findByRole('dialog', { name: '产品“PS-001”暂时不能删除' });
    expect(within(conditions).getByText('2')).toBeInTheDocument();

    current = { ...detail, product: { ...detail.product, available_actions: ['UPDATE', 'DELETE'], deletion: { blockers: [] } } };
    await userEvent.click(within(conditions).getByRole('button', { name: '重新检查' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '产品“PS-001”暂时不能删除' })).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: '更多操作：PS-001' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: '删除产品' }));
    const confirm = await screen.findByRole('dialog', { name: '确认删除产品“PS-001”' });
    await userEvent.click(within(confirm).getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(rendered.router.state.location.pathname).toBe('/products'));
    expect(remove).toHaveBeenCalledWith('/api/v1/products/{product_id}', {
      params: {
        path: { product_id: productId },
        query: { expected_revision: 4 },
        header: { 'X-CSRF-Token': auth.csrfToken },
      },
    });
    const detailCalls = get.mock.calls as unknown as Array<[string]>;
    expect(detailCalls.filter(([path]) => path === '/api/v1/products/{product_id}/detail')).toHaveLength(2);
  });

  it('DELETE 成功 callback 首个 await 阻塞期间切换主体后不继续失效缓存', async () => {
    vi.spyOn(api, 'GET').mockResolvedValue(detailResponse(detail));
    vi.spyOn(api, 'DELETE').mockResolvedValue({
      response: new Response(null, { status: 204 }),
    } as never);
    let releaseDeleted!: () => void;
    const deleted = new Promise<void>((resolve) => { releaseDeleted = resolve; });
    const onDeleted = vi.fn(() => deleted);
    const queryClient = renderDetailComponent(onDeleted);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    await userEvent.click(await screen.findByRole('button', { name: '更多操作：PS-001' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: '删除产品' }));
    const confirm = await screen.findByRole('dialog', { name: '确认删除产品“PS-001”' });
    await userEvent.click(within(confirm).getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
    expect(invalidate).not.toHaveBeenCalled();
    advancePrincipalEpoch(queryClient, 'engineer-after-delete');
    await act(async () => {
      releaseDeleted();
      await deleted;
      await Promise.resolve();
    });

    expect(invalidate).not.toHaveBeenCalled();
  });
});
