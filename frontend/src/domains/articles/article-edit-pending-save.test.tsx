import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ArticleEditPanel } from './article-edit-panel';
import type { ArticleDetail } from './articles.api';

const mockPatch = vi.fn();

vi.mock('@/shared/api/client', () => ({
  api: {
    PATCH: (...args: unknown[]) => mockPatch(...args),
  },
}));

const baseArticle: ArticleDetail = {
  id: '99999999-9999-4999-8999-999999999999',
  product_id: '88888888-8888-4888-8888-888888888888',
  product_label: 'PartSignal PS-OPA2333',
  parent_article_id: null,
  title: '初始标题',
  summary: '初始摘要',
  body_markdown: '# 初始正文 A',
  target_keywords: ['低功耗运放'],
  origin_type: 'EXTERNAL_AI',
  external_model_name: 'DeepSeek',
  status: 'DRAFT',
  current_revision: 1,
  revision: 1,
  owner_id: '77777777-7777-4777-8777-777777777777',
  owner_name: '运营同事',
  created_by: '77777777-7777-4777-8777-777777777777',
  updated_by: '77777777-7777-4777-8777-777777777777',
  source_content_task_id: null,
  source_content_version_id: null,
  publication_count: 0,
  verified_publication_count: 0,
  created_at: '2026-11-29T08:00:00Z',
  updated_at: '2026-11-29T08:00:00Z',
  publications: [],
  revisions: [],
  ai_generation_snapshots: [],
};

describe('ArticleEditPanel concurrent typing during slow save', () => {
  it('preserves edits typed while save is in flight and advances baseRevision instead of closing editor', async () => {
    let resolveFirstSave!: (value: unknown) => void;
    const firstSavePromise = new Promise((resolve) => {
      resolveFirstSave = resolve;
    });

    mockPatch
      .mockImplementationOnce(() => firstSavePromise)
      .mockImplementationOnce(async (_path: string, opts: { body: Record<string, unknown> }) => ({
        data: {
          ...baseArticle,
          title: opts.body.title,
          body_markdown: opts.body.body_markdown,
          current_revision: 3,
          revision: 3,
        },
        response: new Response(null, { status: 200 }),
      }));

    const onSaved = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ArticleEditPanel
          article={baseArticle}
          csrfToken="csrf-article-12345678901234567890123"
          onCancel={vi.fn()}
          onReloadCanonical={vi.fn()}
          onSaved={onSaved}
        />
      </QueryClientProvider>,
    );

    const titleInput = screen.getByLabelText('编辑文章标题') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '版本 A 标题' } });
    fireEvent.click(screen.getByRole('button', { name: '保存新修订' }));

    // 模拟请求尚未返回期间，用户继续输入内容 B
    fireEvent.change(titleInput, { target: { value: '版本 B 新输入标题' } });

    // 第一轮慢请求返回（保存的是版本 A，revision=2）
    resolveFirstSave({
      data: {
        ...baseArticle,
        title: '版本 A 标题',
        current_revision: 2,
        revision: 2,
      },
      response: new Response(null, { status: 200 }),
    });

    // 不得关闭编辑器，必须保留版本 B 内容并提示基准 revision 已推进到 2
    expect(await screen.findByText(/上一版已保存（v2，Revision 2）/)).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect(titleInput.value).toBe('版本 B 新输入标题');
    expect(screen.getByText('编辑正文与元数据（基于 Revision 2）')).toBeTruthy();

    // 再次保存版本 B：携带最新 expected_revision=2，且无后续改动时正常触发 onSaved
    fireEvent.click(screen.getByRole('button', { name: '保存新修订' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));

    const secondPatchCall = mockPatch.mock.calls[1];
    expect(secondPatchCall).toBeDefined();
    const secondPatchBody = (secondPatchCall![1] as { body: Record<string, unknown> }).body;
    expect(secondPatchBody.expected_revision).toBe(2);
    expect(secondPatchBody.title).toBe('版本 B 新输入标题');
  });
});
