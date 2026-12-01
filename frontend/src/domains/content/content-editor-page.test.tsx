import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { EditorView } from '@codemirror/view';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthContextValue, AuthUser } from '@/app/auth/auth-provider';
import { TooltipProvider } from '@/design-system/primitives/tooltip';
import { routeTree } from '@/routeTree.gen';
import { api } from '@/shared/api/client';
import type { components } from '@/shared/api/generated/schema';
import { createAuthenticatedTestQueryClient } from '@/test/auth-session';

type EditorContext = components['schemas']['ContentEditorContext'];
type ContentVersion = components['schemas']['ContentVersion'];

const ids = {
  task: '20000000-0000-4000-8000-000000000001',
  product: '20000000-0000-4000-8000-000000000002',
  fact: '20000000-0000-4000-8000-000000000003',
  content: '20000000-0000-4000-8000-000000000004',
  previous: '20000000-0000-4000-8000-000000000005',
  user: '20000000-0000-4000-8000-000000000006',
} as const;

const authUser: AuthUser = {
  id: ids.user,
  username: 'editor',
  display_name: '内容编辑',
  account_type: 'ENGINEER',
  is_active: true,
  must_change_password: false,
  workflow_stage: 'ACTIVE',
  primary_task: 'MANAGE_USER',
  available_actions: [],
  deletion: null,
  revision: 0,
  created_at: '2026-08-10T00:00:00Z',
};
const auth: AuthContextValue = {
  user: authUser,
  csrfToken: 'content-editor-component-csrf',
  isLoading: false,
  isSigningOut: false,
  error: null,
  isAdmin: false,
  refresh: vi.fn(),
    reconcileUnknownPrincipalResult: async () => {},
    runPrincipalBoundary: async (command) => command(new AbortController().signal, { assertCanSend: () => {} }),
  signOut: vi.fn(),
};

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({
      matches: false,
      media: '(min-width: 1280px)',
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  Range.prototype.getClientRects = vi.fn(() => Object.assign([], { item: () => null }));
  Range.prototype.getBoundingClientRect = vi.fn(() => ({
    bottom: 0,
    height: 0,
    left: 0,
    right: 0,
    top: 0,
    width: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  }));
});

function version(overrides: Partial<ContentVersion> = {}): ContentVersion {
  return {
    id: ids.content,
    task_id: ids.task,
    fact_version_id: ids.fact,
    source_job_id: null,
    based_on_id: ids.previous,
    version: 2,
    source_type: 'HUMAN',
    title: '当前人工草稿',
    summary: '当前摘要',
    body_markdown: '# 当前正文',
    tags: ['人工', '工业,控制'],
    content_hash: 'a'.repeat(64),
    status: 'DRAFT',
    workflow_stage: 'CURRENT_DRAFT',
    primary_task: 'EDIT_AND_SUBMIT_REVIEW',
    available_actions: ['SUBMIT_REVIEW', 'SAVE', 'DELETE'],
    revision: 2,
    quality_issues: [{ code: 'MISSING_SOURCE', severity: 'WARNING', message: '建议补充来源说明' }],
    created_by: ids.user,
    created_at: '2026-08-10T00:00:00Z',
    ...overrides,
  };
}

function editorContext(
  current: ContentVersion | null,
  overrides: Partial<EditorContext> = {},
): EditorContext {
  return {
    task: {
      id: ids.task,
      identifier: 'CT-ABCD1234',
      status: 'OPEN',
      workflow_stage: current ? 'DRAFT' : 'NO_DRAFT',
      primary_task: current ? 'EDIT_AND_SUBMIT_REVIEW' : 'CREATE_FIRST_DRAFT',
      available_actions: current ? ['CANCEL'] : ['CREATE_MANUAL_VERSION', 'CANCEL'],
      deletion: null,
      revision: 4,
      created_by: ids.user,
      created_at: '2026-08-10T00:00:00Z',
      archived_at: null,
    },
    product: {
      id: ids.product,
      brand: 'PartSignal',
      part_number: 'PS-EDITOR',
      category: 'MCU',
      status: 'ACTIVE',
    },
    platform: { id: null, name: '工程师社区', website_url: null, logo: null },
    campaign: null,
    brief: null,
    locked_fact_version: {
      id: ids.fact,
      version: 3,
      status: 'APPROVED',
      classification: 'PUBLIC',
      body_markdown: '## 锁定事实\n\n工作电压 3.3 V。',
    },
    current_content: current,
    comparison_content: current ? {
      id: ids.previous,
      version: 1,
      source_type: 'AI',
      status: 'DRAFT',
      title: '比较版本',
    } : null,
    diff: current ? {
      left_id: ids.previous,
      right_id: current.id,
      lines: [
        { kind: 'DELETE', old_line: 1, new_line: null, text: '旧正文' },
        { kind: 'ADD', old_line: null, new_line: 1, text: '当前正文' },
      ],
    } : null,
    latest_generation: null,
    current_lineage: null,
    source: null,
    ...overrides,
  };
}

function renderEditor(entry = `/content/tasks/${ids.task}/editor`) {
  const queryClient = createAuthenticatedTestQueryClient(auth);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [entry] }),
    context: { queryClient, auth },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} context={{ queryClient, auth }} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { queryClient, router };
}

function response<T>(value: T, status = 200) {
  return { data: value, response: Response.json(value, { status }) } as never;
}

function apiError(code: string, message: string, requestId: string, status: number) {
  return {
    error: { error: { code, message, details: {}, request_id: requestId } },
    response: Response.json({}, { status }),
  } as never;
}

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.restoreAllMocks();
});

describe('ContentEditorPage', () => {
  it.each(['pointer', 'revision', 'status', 'actions'] as const)('后台 %s 变化保留 dirty 表单，重载失败也不丢失现场', async (change) => {
    const initial = editorContext(version());
    const next = editorContext(version({
      ...(change === 'pointer' ? { id: ids.previous } : {}),
      ...(change === 'revision' ? { revision: 3 } : {}),
      ...(change === 'status' ? { status: 'CHANGES_REQUESTED' } : {}),
      ...(change === 'actions' ? { available_actions: ['CREATE_REVISION'] } : {}),
      title: '最新服务端标题',
    }));
    const get = vi.spyOn(api, 'GET').mockResolvedValueOnce(response(initial)).mockResolvedValue(response(next));
    const put = vi.spyOn(api, 'PUT');
    const user = userEvent.setup();
    const { queryClient } = renderEditor();
    const title = await screen.findByRole('textbox', { name: '标题' });
    await user.clear(title);
    await user.type(title, '必须保留的本地草稿');
    await act(async () => { await queryClient.invalidateQueries(); });
    expect(await screen.findByText('服务端内容已更新')).toBeInTheDocument();
    expect(title).toHaveValue('必须保留的本地草稿');
    expect(screen.getByRole('button', { name: '保存草稿' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText(/错误代码：undefined/)).not.toBeInTheDocument();
    get.mockResolvedValueOnce(apiError('EDITOR_CONTEXT_UNAVAILABLE', '稍后重试', 'req-background', 503));
    await user.click(screen.getByRole('button', { name: '重新加载最新版本' }));
    expect(await screen.findByText('重新加载失败')).toBeInTheDocument();
    expect(title).toHaveValue('必须保留的本地草稿');
    await user.click(screen.getByRole('button', { name: '重新加载最新版本' }));
    await waitFor(() => expect(title).toHaveValue('最新服务端标题'));
    expect(put).not.toHaveBeenCalled();
  });

  it('后台主线切换保留提交 Dialog 的备注并阻止旧版本提交', async () => {
    vi.spyOn(api, 'GET').mockResolvedValueOnce(response(editorContext(version())))
      .mockResolvedValue(response(editorContext(version({ id: ids.previous, title: '另一会话的版本' }))));
    const post = vi.spyOn(api, 'POST');
    const user = userEvent.setup();
    const { queryClient } = renderEditor();
    await screen.findByRole('textbox', { name: '标题' });
    await user.click(screen.getByRole('button', { name: '提交审核' }));
    const dialog = screen.getByRole('dialog', { name: '提交内容审核' });
    const comment = within(dialog).getByRole('textbox', { name: '备注（可选）' });
    await user.type(comment, '本地审核备注');
    await act(async () => { await queryClient.invalidateQueries(); });
    expect(await within(dialog).findByText('服务端内容已更新')).toBeInTheDocument();
    expect(comment).toHaveValue('本地审核备注');
    expect(within(dialog).getByRole('button', { name: '确认提交审核' })).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });

  it('已开始但尚未改字的人工修订在后台主线变化时保留，clean 草稿可自动采用', async () => {
    const get = vi.spyOn(api, 'GET').mockResolvedValueOnce(response(editorContext(version())))
      .mockResolvedValue(response(editorContext(version({ id: ids.previous, title: 'AI 新版本', source_type: 'AI', available_actions: ['CREATE_REVISION'] }))));
    const { queryClient } = renderEditor();
    const title = await screen.findByRole('textbox', { name: '标题' });
    await act(async () => { await queryClient.invalidateQueries(); });
    await waitFor(() => expect(title).toHaveValue('AI 新版本'));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '创建人工修订' }));
    get.mockResolvedValue(response(editorContext(version({ title: '更新主线' }))));
    await act(async () => { await queryClient.invalidateQueries(); });
    expect(await screen.findByText('服务端内容已更新')).toBeInTheDocument();
    expect(title).toHaveValue('AI 新版本');
    expect(screen.getByText('新人工修订')).toBeInTheDocument();
  });

  it('保存请求未完成时后台切换主线也保留输入，命令失败不解除过期保护', async () => {
    vi.spyOn(api, 'GET').mockResolvedValueOnce(response(editorContext(version())))
      .mockResolvedValue(response(editorContext(version({ id: ids.previous, title: '后台新主线' }))));
    let finishSave!: (value: ReturnType<typeof apiError>) => void;
    vi.spyOn(api, 'PUT').mockReturnValue(new Promise((resolve) => { finishSave = resolve; }));
    const user = userEvent.setup();
    const { queryClient } = renderEditor();
    const title = await screen.findByRole('textbox', { name: '标题' });
    await user.clear(title);
    await user.type(title, '正在保存的本地输入');
    await user.click(screen.getByRole('button', { name: '保存草稿' }));
    await act(async () => { await queryClient.invalidateQueries(); });
    expect(await screen.findByText('服务端内容已更新')).toBeInTheDocument();
    expect(title).toHaveValue('正在保存的本地输入');
    await act(async () => { finishSave(apiError('REVISION_CONFLICT', '保存目标已变化', 'req-pending', 409)); });
    expect(await screen.findByText('检测到 revision 冲突')).toBeInTheDocument();
    expect(title).toHaveValue('正在保存的本地输入');
    expect(screen.getByRole('button', { name: '保存草稿' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('命令成功但刷新失败时阻止旧快照再次写入，成功重载后恢复', async () => {
    const canonical = editorContext(version({ revision: 3, title: '已保存的标题' }));
    const get = vi.spyOn(api, 'GET').mockResolvedValueOnce(response(editorContext(version())))
      .mockResolvedValueOnce(apiError('EDITOR_CONTEXT_UNAVAILABLE', '刷新失败', 'req-after-save', 503))
      .mockResolvedValue(response(canonical));
    const put = vi.spyOn(api, 'PUT').mockResolvedValue(response(canonical.current_content));
    const user = userEvent.setup();
    renderEditor();
    const title = await screen.findByRole('textbox', { name: '标题' });
    await user.clear(title);
    await user.type(title, '已保存的标题');
    await user.click(screen.getByRole('button', { name: '保存草稿' }));
    expect((await screen.findAllByText('操作已完成，但未能读取最新内容。请重新加载最新版本后继续。')).length).toBeGreaterThan(0);
    expect(title).toHaveValue('已保存的标题');
    expect(screen.getByRole('button', { name: '提交审核' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('button', { name: '重新加载最新版本' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '提交审核' })).toBeEnabled());
    expect(get).toHaveBeenCalledTimes(3);
    expect(put).toHaveBeenCalledOnce();
  });

  it('显示首屏 loading', async () => {
    vi.spyOn(api, 'GET').mockReturnValue(new Promise(() => undefined));
    renderEditor();

    expect(await screen.findByRole('heading', { name: '正在加载 Content Editor' })).toBeInTheDocument();
  });

  it('generic error 显示 request ID 并允许原位重试', async () => {
    const get = vi.spyOn(api, 'GET')
      .mockResolvedValueOnce(apiError('EDITOR_CONTEXT_UNAVAILABLE', '编辑器暂不可用', 'req-editor-load', 503))
      .mockResolvedValue(response(editorContext(null)));
    renderEditor();

    expect(await screen.findByRole('heading', { name: 'Content Editor 加载失败' })).toBeInTheDocument();
    expect(screen.getByText('请求 ID：req-editor-load')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByRole('heading', { name: 'CT-ABCD1234' })).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('no-current 首屏只读取 Editor Context，并创建完整人工首稿 payload', async () => {
    const empty = editorContext(null);
    const created = version({ based_on_id: null, version: 1, revision: 0 });
    const get = vi.spyOn(api, 'GET').mockResolvedValue(response(empty));
    const post = vi.spyOn(api, 'POST').mockResolvedValue(response(created, 201));
    const user = userEvent.setup();
    renderEditor();

    expect(await screen.findByRole('heading', { name: 'CT-ABCD1234' })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: '标题' }), '人工首稿');
    await user.type(screen.getByRole('textbox', { name: '摘要' }), '人工摘要');
    await user.type(screen.getByRole('textbox', { name: '标签' }), '工业,控制\n人工');
    await user.type(screen.getByRole('textbox', { name: '变更说明' }), '创建首稿');
    const editor = screen.getByRole('textbox', { name: '内容 Markdown' });
    const editorView = EditorView.findFromDOM(editor);
    act(() => editorView?.dispatch({ changes: { from: 0, to: editorView.state.doc.length, insert: '# 人工正文' } }));
    await user.click(screen.getByRole('button', { name: '创建人工首稿' }));

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledWith(
      '/api/v1/content-tasks/{content_task_id}/manual-versions',
      {
        body: {
          title: '人工首稿',
          summary: '人工摘要',
          body_markdown: '# 人工正文',
          tags: ['工业,控制', '人工'],
          change_summary: '创建首稿',
        },
        params: {
          path: { content_task_id: ids.task },
          header: { 'X-CSRF-Token': 'content-editor-component-csrf' },
        },
      },
    );
    expect(
      (get.mock.calls as unknown as Array<[string]>).every(
        ([path]) => path === '/api/v1/content-tasks/{content_task_id}/editor-context',
      ),
    ).toBe(true);
  });

  it('当前 HUMAN DRAFT 保存只发送 ContentDraftUpdate，并显示 server Diff/quality', async () => {
    const current = version();
    const context = editorContext(current);
    const canonical = version({ title: '已保存标题', revision: 3 });
    vi.spyOn(api, 'GET').mockResolvedValueOnce(response(context)).mockResolvedValue(response(editorContext(canonical)));
    const put = vi.spyOn(api, 'PUT').mockResolvedValue(response(canonical));
    const user = userEvent.setup();
    renderEditor();

    const title = await screen.findByRole('textbox', { name: '标题' });
    await user.clear(title);
    await user.type(title, '已保存标题');
    await user.click(screen.getByRole('button', { name: '保存草稿' }));

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(put.mock.calls[0]?.[1]).toMatchObject({
      body: {
        expected_revision: 2,
        title: '已保存标题',
        summary: '当前摘要',
        body_markdown: '# 当前正文',
        tags: ['人工', '工业,控制'],
      },
    });
    expect(put.mock.calls[0]?.[1]).not.toHaveProperty('body.change_summary');
    expect(await screen.findByText('已保存 · Revision 3')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '参考' }));
    expect(screen.getByText('建议补充来源说明')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '内容文档' }));
    await user.click(screen.getByRole('tab', { name: 'Diff' }));
    const documentPane = screen.getByRole('region', { name: '内容文档' });
    expect(within(documentPane).getByText(/v1 → v2/)).toBeInTheDocument();
    expect(within(documentPane).getByText(/\+当前正文/)).toBeInTheDocument();
  });

  it('AI DRAFT 保持只读，只能显式创建新 revision', async () => {
    const ai = version({
      source_type: 'AI',
      source_job_id: '20000000-0000-4000-8000-000000000099',
      available_actions: ['CREATE_REVISION', 'SUBMIT_REVIEW', 'ABANDON'],
    });
    vi.spyOn(api, 'GET').mockResolvedValue(response(editorContext(ai)));
    const post = vi.spyOn(api, 'POST').mockResolvedValue(response(version({
      id: '20000000-0000-4000-8000-000000000088',
      source_type: 'HUMAN',
      source_job_id: null,
      based_on_id: ai.id,
      version: 3,
      revision: 0,
    }), 201));
    const user = userEvent.setup();
    renderEditor();

    expect(await screen.findByText('只读')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '标题' })).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: /批准|要求修改/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '创建人工修订' }));
    expect(screen.getByText('新人工修订')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '标题' })).not.toHaveAttribute('readonly');
    await user.type(screen.getByRole('textbox', { name: '变更说明' }), '修订 AI 草稿');
    await user.click(screen.getByRole('button', { name: '创建人工修订' }));

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledWith(
      '/api/v1/content-versions/{content_version_id}/revisions',
      expect.objectContaining({
        body: expect.objectContaining({ change_summary: '修订 AI 草稿' }),
        params: expect.objectContaining({ path: { content_version_id: ai.id } }),
      }),
    );
  });

  it('409 保留本地输入和 request ID，只在显式 reload 后采用服务端值', async () => {
    const current = version();
    const staleContext = editorContext(current);
    const serverContext = editorContext(version({ title: '服务端新标题', revision: 3 }));
    const get = vi.spyOn(api, 'GET')
      .mockResolvedValueOnce(response(staleContext))
      .mockResolvedValue(response(serverContext));
    vi.spyOn(api, 'PUT').mockResolvedValue(
      apiError('REVISION_CONFLICT', '内容版本已被其他请求修改', 'req-editor-409', 409),
    );
    const user = userEvent.setup();
    renderEditor();

    const title = await screen.findByRole('textbox', { name: '标题' });
    await user.clear(title);
    await user.type(title, '本地未保存标题');
    await user.click(screen.getByRole('button', { name: '保存草稿' }));

    expect((await screen.findAllByText('请求 ID：req-editor-409')).length).toBeGreaterThanOrEqual(2);
    expect(title).toHaveValue('本地未保存标题');
    await user.click(screen.getByRole('button', { name: '重新加载最新版本' }));
    await waitFor(() => expect(title).toHaveValue('服务端新标题'));
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('submit-review 409 保留 Dialog 备注并进入页面统一冲突恢复', async () => {
    const current = version({ available_actions: ['SUBMIT_REVIEW', 'SAVE'] });
    const get = vi.spyOn(api, 'GET').mockResolvedValue(response(editorContext(current)));
    const post = vi.spyOn(api, 'POST').mockResolvedValue(
      apiError('REVISION_CONFLICT', '内容版本已被其他请求修改', 'req-submit-409', 409),
    );
    const user = userEvent.setup();
    renderEditor();

    const title = await screen.findByRole('textbox', { name: '标题' });
    expect(title).toHaveValue('当前人工草稿');
    await user.click(screen.getByRole('button', { name: '提交审核' }));
    const dialog = await screen.findByRole('dialog', { name: '提交内容审核' });
    const comment = within(dialog).getByRole('textbox', { name: '备注（可选）' });
    expect(comment).toHaveFocus();
    await user.type(comment, '请保留这条审核备注');
    await user.click(within(dialog).getByLabelText('我已核对全部质量警告，确认提交审核'));
    await user.click(within(dialog).getByRole('button', { name: '确认提交审核' }));

    expect(await within(dialog).findByText('错误代码：REVISION_CONFLICT')).toBeInTheDocument();
    expect(within(dialog).getByText('内容版本已被其他请求修改')).toBeInTheDocument();
    expect(within(dialog).getByText('请求 ID：req-submit-409')).toBeInTheDocument();
    expect(comment).toHaveValue('请保留这条审核备注');
    expect(title).toHaveValue('当前人工草稿');
    expect(within(dialog).getByRole('button', { name: '重新加载最新版本' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '确认提交审核' })).toBeDisabled();
    expect(get).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledOnce();
  });

  it('CONTENT_REVIEW_PENDING 是独立 blocker，保留 Dialog 现场并只在显式 reload 成功后采用 canonical', async () => {
    const current = version({ available_actions: ['SUBMIT_REVIEW', 'SAVE'] });
    const staleContext = editorContext(current);
    const canonicalVersion = version({
      available_actions: ['CREATE_REVISION', 'ABANDON'],
      body_markdown: '# 服务端 canonical 正文',
      primary_task: 'CREATE_REVISION',
      revision: 3,
      status: 'CHANGES_REQUESTED',
      title: '服务端 canonical 标题',
      workflow_stage: 'CURRENT_CHANGES_REQUESTED',
    });
    const canonicalContext = editorContext(canonicalVersion, {
      task: {
        ...staleContext.task,
        primary_task: 'REVISE_CONTENT',
        workflow_stage: 'CHANGES_REQUESTED',
      },
    });
    const get = vi.spyOn(api, 'GET')
      .mockResolvedValueOnce(response(staleContext))
      .mockResolvedValueOnce(apiError('EDITOR_CONTEXT_UNAVAILABLE', '内容编辑器暂不可用', 'req-reload-pending-503', 503))
      .mockResolvedValue(response(canonicalContext));
    const post = vi.spyOn(api, 'POST').mockResolvedValue(
      apiError('CONTENT_REVIEW_PENDING', '该任务已有待审核内容版本', 'req-submit-pending-409', 409),
    );
    const user = userEvent.setup();
    renderEditor();

    const title = await screen.findByRole('textbox', { name: '标题' });
    const markdown = screen.getByRole('textbox', { name: '内容 Markdown' });
    await user.click(screen.getByRole('button', { name: '提交审核' }));
    const dialog = await screen.findByRole('dialog', { name: '提交内容审核' });
    const comment = within(dialog).getByRole('textbox', { name: '备注（可选）' });
    await user.type(comment, 'pending 后必须保留的备注');
    await user.click(within(dialog).getByLabelText('我已核对全部质量警告，确认提交审核'));
    await user.click(within(dialog).getByRole('button', { name: '确认提交审核' }));

    expect(await within(dialog).findByText('提交审核暂不可用')).toBeInTheDocument();
    expect(within(dialog).getByText('错误代码：CONTENT_REVIEW_PENDING')).toBeInTheDocument();
    expect(within(dialog).getByText('该任务已有待审核内容版本')).toBeInTheDocument();
    expect(within(dialog).getByText('请求 ID：req-submit-pending-409')).toBeInTheDocument();
    expect(comment).toHaveValue('pending 后必须保留的备注');
    expect(within(dialog).getByRole('button', { name: '确认提交审核' })).toBeDisabled();
    expect(screen.queryByText('检测到 revision 冲突')).not.toBeInTheDocument();
    expect(post).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledOnce();

    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(get).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledOnce();
    expect(title).toHaveValue('当前人工草稿');
    expect(EditorView.findFromDOM(markdown)?.state.doc.toString()).toBe('# 当前正文');

    await user.click(within(dialog).getByRole('button', { name: '重新加载最新版本' }));
    expect(await within(dialog).findByText('重新加载失败')).toBeInTheDocument();
    expect(within(dialog).getByText('内容编辑器暂不可用')).toBeInTheDocument();
    expect(within(dialog).getByText('请求 ID：req-reload-pending-503')).toBeInTheDocument();
    expect(comment).toHaveValue('pending 后必须保留的备注');
    expect(within(dialog).getByText('错误代码：CONTENT_REVIEW_PENDING')).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledOnce();

    await user.click(within(dialog).getByRole('button', { name: '重新加载最新版本' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '提交内容审核' })).not.toBeInTheDocument());
    expect(title).toHaveValue('服务端 canonical 标题');
    expect(EditorView.findFromDOM(markdown)?.state.doc.toString()).toBe('# 服务端 canonical 正文');
    expect(screen.getByText('REVISE_CONTENT')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建人工修订' })).toBeEnabled();
    expect(screen.queryByText('该任务已有待审核内容版本')).not.toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(3);
    expect(post).toHaveBeenCalledOnce();
  });

  it('submit-review 冲突禁止背景采用，reload 失败保留状态并只在成功后采用 canonical context', async () => {
    const current = version({ available_actions: ['SUBMIT_REVIEW', 'SAVE'] });
    const staleContext = editorContext(current);
    const canonicalVersion = version({
      available_actions: ['CREATE_REVISION', 'ABANDON'],
      body_markdown: '# 服务端 canonical 正文',
      primary_task: 'CREATE_REVISION',
      revision: 3,
      status: 'CHANGES_REQUESTED',
      title: '服务端 canonical 标题',
      workflow_stage: 'CURRENT_CHANGES_REQUESTED',
    });
    const canonicalContext = editorContext(canonicalVersion, {
      task: {
        ...staleContext.task,
        primary_task: 'REVISE_CONTENT',
        workflow_stage: 'CHANGES_REQUESTED',
      },
    });
    const get = vi.spyOn(api, 'GET')
      .mockResolvedValueOnce(response(staleContext))
      .mockResolvedValueOnce(apiError('EDITOR_CONTEXT_UNAVAILABLE', '内容编辑器暂不可用', 'req-reload-503', 503))
      .mockResolvedValue(response(canonicalContext));
    const post = vi.spyOn(api, 'POST').mockResolvedValue(
      apiError('REVISION_CONFLICT', '内容版本已被其他请求修改', 'req-submit-reload-409', 409),
    );
    const user = userEvent.setup();
    renderEditor();

    const title = await screen.findByRole('textbox', { name: '标题' });
    const markdown = screen.getByRole('textbox', { name: '内容 Markdown' });
    await user.click(screen.getByRole('button', { name: '提交审核' }));
    const dialog = await screen.findByRole('dialog', { name: '提交内容审核' });
    const comment = within(dialog).getByRole('textbox', { name: '备注（可选）' });
    await user.type(comment, '冲突后必须保留的备注');
    await user.click(within(dialog).getByLabelText('我已核对全部质量警告，确认提交审核'));
    await user.click(within(dialog).getByRole('button', { name: '确认提交审核' }));
    await within(dialog).findByText('错误代码：REVISION_CONFLICT');

    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(get).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledOnce();

    await user.click(within(dialog).getByRole('button', { name: '重新加载最新版本' }));
    expect(await within(dialog).findByText('重新加载失败')).toBeInTheDocument();
    expect(within(dialog).getByText('内容编辑器暂不可用')).toBeInTheDocument();
    expect(within(dialog).getByText('请求 ID：req-reload-503')).toBeInTheDocument();
    expect(comment).toHaveValue('冲突后必须保留的备注');
    expect(title).toHaveValue('当前人工草稿');
    expect(EditorView.findFromDOM(markdown)?.state.doc.toString()).toBe('# 当前正文');
    expect(get).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledOnce();

    await user.click(within(dialog).getByRole('button', { name: '重新加载最新版本' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '提交内容审核' })).not.toBeInTheDocument());
    expect(title).toHaveValue('服务端 canonical 标题');
    expect(EditorView.findFromDOM(markdown)?.state.doc.toString()).toBe('# 服务端 canonical 正文');
    expect(screen.getByText('REVISE_CONTENT')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建人工修订' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '提交审核' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument();
    expect(screen.queryByText('检测到 revision 冲突')).not.toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(3);
    expect(post).toHaveBeenCalledOnce();
  });

  it('submit-review 冲突后取消只关闭 Dialog，保留页面冲突且将焦点返回稳定标题', async () => {
    const current = version({ available_actions: ['SUBMIT_REVIEW', 'SAVE'] });
    const get = vi.spyOn(api, 'GET').mockResolvedValue(response(editorContext(current)));
    const post = vi.spyOn(api, 'POST').mockResolvedValue(
      apiError('REVISION_CONFLICT', '内容版本已被其他请求修改', 'req-submit-cancel-409', 409),
    );
    const user = userEvent.setup();
    renderEditor();

    await screen.findByRole('textbox', { name: '标题' });
    await user.click(screen.getByRole('button', { name: '提交审核' }));
    const dialog = await screen.findByRole('dialog', { name: '提交内容审核' });
    await user.click(within(dialog).getByLabelText('我已核对全部质量警告，确认提交审核'));
    await user.click(within(dialog).getByRole('button', { name: '确认提交审核' }));
    await within(dialog).findByText('错误代码：REVISION_CONFLICT');
    await user.click(within(dialog).getByRole('button', { name: '取消' }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 1, name: 'CT-ABCD1234' })).toHaveFocus();
    expect(document.getElementById('content-editor-conflict')).toHaveAttribute('role', 'alert');
    expect(screen.getByRole('button', { name: '重新加载最新版本' })).toBeInTheDocument();
    expect(get).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledOnce();
  });

  it.each([
    [401, 'AUTHENTICATION_REQUIRED', '当前会话已失效'],
    [403, 'PERMISSION_DENIED', '没有提交内容的权限'],
    [404, 'NOT_FOUND', '内容版本不存在'],
    [422, 'VALIDATION_ERROR', '提交参数不符合合同'],
    [500, 'CONTENT_SUBMIT_FAILED', '内容提交服务失败'],
  ])('submit-review HTTP %i 保持 Dialog 普通错误路径', async (status, code, message) => {
    const current = version({ available_actions: ['SUBMIT_REVIEW', 'SAVE'] });
    const get = vi.spyOn(api, 'GET').mockResolvedValue(response(editorContext(current)));
    const post = vi.spyOn(api, 'POST').mockResolvedValue(
      apiError(code, message, `req-submit-${status}`, status),
    );
    const user = userEvent.setup();
    renderEditor();

    await screen.findByRole('textbox', { name: '标题' });
    await user.click(screen.getByRole('button', { name: '提交审核' }));
    const dialog = await screen.findByRole('dialog', { name: '提交内容审核' });
    await user.click(within(dialog).getByLabelText('我已核对全部质量警告，确认提交审核'));
    await user.click(within(dialog).getByRole('button', { name: '确认提交审核' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      `${message}（请求 ID：req-submit-${status}）`,
    );
    expect(within(dialog).queryByText('检测到 revision 冲突')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: '重新加载最新版本' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '确认提交审核' })).toBeEnabled();
    expect(get).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledOnce();
  });

  it('dirty 时禁止提交；clean 时按 canonical revision 提交可选备注', async () => {
    const current = version({ available_actions: ['SUBMIT_REVIEW', 'SAVE'] });
    const pending = version({
      status: 'PENDING_REVIEW',
      workflow_stage: 'CURRENT_REVIEW_PENDING',
      primary_task: 'REVIEW_CONTENT',
      available_actions: ['APPROVE', 'REQUEST_CHANGES'],
      revision: 3,
    });
    vi.spyOn(api, 'GET')
      .mockResolvedValueOnce(response(editorContext(current)))
      .mockResolvedValue(response(editorContext(pending, {
        task: {
          ...editorContext(current).task,
          workflow_stage: 'REVIEW_PENDING',
          primary_task: 'REVIEW_CONTENT',
        },
      })));
    const post = vi.spyOn(api, 'POST').mockResolvedValue(response(pending));
    const user = userEvent.setup();
    renderEditor();

    const title = await screen.findByRole('textbox', { name: '标题' });
    await user.type(title, ' 未保存');
    expect(screen.getByRole('button', { name: '提交审核' })).toHaveAttribute('aria-disabled', 'true');
    await user.clear(title);
    await user.type(title, '当前人工草稿');
    await waitFor(() => expect(screen.getByRole('button', { name: '提交审核' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: '提交审核' }));
    const dialog = await screen.findByRole('dialog', { name: '提交内容审核' });
    expect(within(dialog).getByRole('button', { name: '确认提交审核' })).toBeDisabled();
    await user.click(within(dialog).getByLabelText('我已核对全部质量警告，确认提交审核'));
    await user.type(within(dialog).getByRole('textbox', { name: '备注（可选）' }), '请审核');
    await user.click(within(dialog).getByRole('button', { name: '确认提交审核' }));

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body: { expected_revision: 2, comment: '请审核', acknowledge_warnings: true },
    });
    expect(await screen.findByText('只读')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /批准|要求修改/ })).not.toBeInTheDocument();
  });

  it('慢保存草稿期间继续修改标题、摘要、标签与 Markdown 时保留全部新输入并推进 revision', async () => {
    const initial = editorContext(version({ revision: 2 }));
    const savedV1 = version({
      title: '版本 A 标题',
      summary: '版本 A 摘要',
      tags: ['标签A'],
      body_markdown: '# 版本 A 正文',
      revision: 3,
    });
    const savedV2 = version({
      title: '版本 B 新标题',
      summary: '版本 B 新摘要',
      tags: ['标签B1', '标签B2'],
      body_markdown: '# 版本 B 新正文',
      revision: 4,
    });

    let resolveFirstSave!: (value: never) => void;
    const firstSavePromise = new Promise<never>((resolve) => {
      resolveFirstSave = resolve;
    });

    vi.spyOn(api, 'GET')
      .mockResolvedValueOnce(response(initial))
      .mockResolvedValueOnce(response(editorContext(savedV1)))
      .mockResolvedValue(response(editorContext(savedV2)));
    const put = vi.spyOn(api, 'PUT')
      .mockImplementationOnce(() => firstSavePromise)
      .mockResolvedValueOnce(response(savedV2));

    const user = userEvent.setup();
    renderEditor();

    const title = await screen.findByRole('textbox', { name: '标题' });
    const summary = screen.getByRole('textbox', { name: '摘要' });
    const tags = screen.getByRole('textbox', { name: '标签' });
    const markdown = screen.getByRole('textbox', { name: '内容 Markdown' });
    const view = EditorView.findFromDOM(markdown);

    await user.clear(title);
    await user.type(title, '版本 A 标题');
    await user.clear(summary);
    await user.type(summary, '版本 A 摘要');
    await user.clear(tags);
    await user.type(tags, '标签A');
    act(() => view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '# 版本 A 正文' } }));

    await user.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));

    // 请求延迟返回期间，用户继续修改全部四个可编辑文本字段
    await user.clear(title);
    await user.type(title, '版本 B 新标题');
    await user.clear(summary);
    await user.type(summary, '版本 B 新摘要');
    await user.clear(tags);
    await user.type(tags, '标签B1\n标签B2');
    act(() => view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '# 版本 B 新正文' } }));

    resolveFirstSave(response(savedV1));

    expect(
      (await screen.findAllByText(/上一版已保存（Revision 3），当前仍有未保存的新修改/)).length,
    ).toBeGreaterThan(0);
    expect(title).toHaveValue('版本 B 新标题');
    expect(summary).toHaveValue('版本 B 新摘要');
    expect(tags).toHaveValue('标签B1\n标签B2');
    expect(EditorView.findFromDOM(markdown)?.state.doc.toString()).toBe('# 版本 B 新正文');

    // 再次保存携带推进后的 expected_revision=3 及全部新输入
    await user.click(screen.getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1]?.[1]).toMatchObject({
      body: {
        expected_revision: 3,
        title: '版本 B 新标题',
        summary: '版本 B 新摘要',
        tags: ['标签B1', '标签B2'],
        body_markdown: '# 版本 B 新正文',
      },
    });
    expect(await screen.findByText('已保存 · Revision 4')).toBeInTheDocument();
  });

  it('慢创建人工首稿期间继续编辑标题与正文时不覆盖新输入并平滑切换为编辑态', async () => {
    const emptyCtx = editorContext(null);
    const createdV1 = version({
      version: 1,
      revision: 0,
      title: '首稿 A 标题',
      summary: '首稿 A 摘要',
      tags: ['首稿标签'],
      body_markdown: '# 首稿 A 正文',
    });

    let resolveCreate!: (value: never) => void;
    const createPromise = new Promise<never>((resolve) => {
      resolveCreate = resolve;
    });

    vi.spyOn(api, 'GET')
      .mockResolvedValueOnce(response(emptyCtx))
      .mockResolvedValue(response(editorContext(createdV1)));
    const post = vi.spyOn(api, 'POST').mockImplementationOnce(() => createPromise);

    const user = userEvent.setup();
    renderEditor();

    const title = await screen.findByRole('textbox', { name: '标题' });
    const summary = screen.getByRole('textbox', { name: '摘要' });
    const tags = screen.getByRole('textbox', { name: '标签' });
    const changeSummary = screen.getByRole('textbox', { name: '变更说明' });
    const markdown = screen.getByRole('textbox', { name: '内容 Markdown' });
    const view = EditorView.findFromDOM(markdown);

    await user.type(title, '首稿 A 标题');
    await user.type(summary, '首稿 A 摘要');
    await user.type(tags, '首稿标签');
    await user.type(changeSummary, '首稿说明');
    act(() => view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '# 首稿 A 正文' } }));

    await user.click(screen.getByRole('button', { name: '创建人工首稿' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));

    // 首稿创建响应延迟期间，用户继续修改标题与正文
    await user.clear(title);
    await user.type(title, '首稿后继续编辑标题');
    act(() => view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '# 首稿后继续编辑正文' } }));

    resolveCreate(response(createdV1, 201));

    expect(
      (await screen.findAllByText(/上一版已保存（v1，Revision 0），当前仍有未保存的新修改/)).length,
    ).toBeGreaterThan(0);
    expect(title).toHaveValue('首稿后继续编辑标题');
    expect(EditorView.findFromDOM(markdown)?.state.doc.toString()).toBe('# 首稿后继续编辑正文');
    expect(screen.getByRole('button', { name: '保存草稿' })).toBeEnabled();
  });
});
