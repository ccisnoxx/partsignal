import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Button } from '@/design-system/primitives/button';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { DetailSection } from '@/design-system/workspace/detail-section';
import { MetricCard, Panel } from '@/design-system/workspace/panel';
import { RouteError } from '@/design-system/workspace/route-error';
import { StickyActionBar } from '@/design-system/workspace/sticky-action-bar';
import { Timeline } from '@/design-system/workspace/timeline';
import { WorkflowLoopBar } from '@/design-system/workspace/workflow-loop-bar';
import { WorkspaceShell } from '@/design-system/workspace/workspace-shell';

let viewportWidth = 768;
const mediaListeners = new Set<() => void>();

function matchesQuery(query: string) {
  const match = query.match(/min-width:\s*(\d+)px/);
  if (!match) return false;
  return viewportWidth >= Number(match[1]);
}

beforeEach(() => {
  viewportWidth = 768;
  mediaListeners.clear();
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((query: string) => ({
      get matches() {
        return matchesQuery(query);
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: () => void) => mediaListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => mediaListeners.delete(listener),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

function setViewport(width: number) {
  viewportWidth = width;
  act(() => mediaListeners.forEach((listener) => listener()));
}

const slots = {
  context: { label: '上下文', content: <p>上下文内容</p> },
  main: { label: '正文', content: <p>正文内容</p> },
  reference: { label: '参考', content: <p>参考内容</p> },
};

describe('Workspace Kit', () => {
  it('RouteError 保留页面标题、错误信息和重试入口', async () => {
    const retry = vi.fn();
    render(<RouteError error={new Error('读取页面失败')} onRetry={retry} title="页面发生意外错误" />);

    expect(screen.getByRole('alert')).toHaveTextContent('页面发生意外错误');
    expect(screen.getByRole('alert')).toHaveTextContent('读取页面失败');
    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('窄屏只渲染一份 Main-first tabs，并支持键盘切换侧栏', async () => {
    const user = userEvent.setup();
    render(<WorkspaceShell ariaLabel="事实工作区" {...slots} />);

    expect(screen.getByRole('region', { name: '事实工作区' })).toBeInTheDocument();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['正文', '上下文', '参考']);
    const mainTab = tabs[0];
    expect(mainTab).toHaveAttribute('aria-selected', 'true');

    mainTab?.focus();
    await user.keyboard('{ArrowRight}{Enter}');
    expect(screen.getByRole('tab', { name: '上下文' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('上下文内容')).toBeVisible();
  });

  it('窄屏切换工作区面板时保留未提交的本地状态', async () => {
    const user = userEvent.setup();
    render(
      <WorkspaceShell
        ariaLabel="编辑工作区"
        context={slots.context}
        main={{ label: '正文', content: <input aria-label="编辑草稿" /> }}
      />,
    );

    await user.type(screen.getByRole('textbox', { name: '编辑草稿' }), '未保存草稿');
    await user.click(screen.getByRole('tab', { name: '上下文' }));
    await user.click(screen.getByRole('tab', { name: '正文' }));

    expect(screen.getByRole('textbox', { name: '编辑草稿' })).toHaveValue('未保存草稿');
  });

  it('宽屏按真实槽位动态分栏，并支持一键折叠辅助栏扩展主区域', async () => {
    const user = userEvent.setup();
    render(<WorkspaceShell ariaLabel="事实工作区" {...slots} />);
    setViewport(1440);

    const main = screen.getByRole('region', { name: '正文' });
    expect(main).toHaveAttribute('data-workspace-area', 'main');
    expect(main.parentElement).toHaveClass('grid-cols-[15rem_minmax(0,1fr)_20rem]');
    expect(screen.getByRole('region', { name: '上下文' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '参考' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '隐藏上下文' }));
    expect(screen.queryByRole('region', { name: '上下文' })).not.toBeInTheDocument();
    expect(main.parentElement).toHaveClass('grid-cols-[minmax(0,1fr)_20rem]');

    await user.click(screen.getByRole('button', { name: '隐藏参考' }));
    expect(screen.queryByRole('region', { name: '参考' })).not.toBeInTheDocument();
    expect(main.parentElement).toHaveClass('grid-cols-[minmax(0,1fr)]');

    await user.click(screen.getByRole('button', { name: '显示上下文' }));
    expect(screen.getByRole('region', { name: '上下文' })).toBeInTheDocument();
  });

  it('1024px 中等桌面采用主区+单侧辅栏双栏对照，缺槽位不渲染空占位', () => {
    const { rerender } = render(<WorkspaceShell ariaLabel="对照工作区" {...slots} />);
    setViewport(1024);

    const main = screen.getByRole('region', { name: '正文' });
    expect(main.parentElement).toHaveClass('grid-cols-[minmax(0,1fr)_20rem]');
    expect(screen.getByRole('tablist', { name: '辅助工作区面板' })).toBeInTheDocument();

    setViewport(1440);
    rerender(<WorkspaceShell ariaLabel="两栏工作区" main={slots.main} reference={slots.reference} />);
    const mainTwoCol = screen.getByRole('region', { name: '正文' });
    expect(mainTwoCol.parentElement).toHaveClass('grid-cols-[minmax(0,1fr)_20rem]');
  });

  it('缺少 optional pane 时仍保留主区域与 shell', () => {
    render(<WorkspaceShell ariaLabel="最小工作区" main={slots.main} />);

    expect(screen.getByRole('region', { name: '最小工作区' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(screen.queryByText('参考内容')).not.toBeInTheDocument();
  });

  it('loading 与 error 内容不会抹掉 Workspace shell', async () => {
    const retry = vi.fn();
    const { rerender } = render(
      <WorkspaceShell
        ariaLabel="加载工作区"
        context={slots.context}
        main={{ label: '正文', content: <Skeleton aria-label="正文加载中" className="h-40" /> }}
        reference={slots.reference}
      />,
    );
    expect(screen.getByRole('region', { name: '加载工作区' })).toBeInTheDocument();
    expect(screen.getByLabelText('正文加载中')).toBeInTheDocument();

    rerender(
      <WorkspaceShell
        ariaLabel="加载工作区"
        context={slots.context}
        main={{ label: '正文', content: <Button onClick={retry}>重试加载</Button> }}
        reference={slots.reference}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: '重试加载' }));
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole('region', { name: '加载工作区' })).toBeInTheDocument();
  });

  it('StickyActionBar 只执行 resolved actions，并显示禁用原因与 safe area', async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    const disabled = vi.fn();
    render(
      <StickyActionBar
        actions={[
          { key: 'save', label: '保存', intent: 'primary', enabled: true, onSelect: save },
          { key: 'submit', label: '提交', intent: 'secondary', enabled: false, disabledReason: '请先完成必填项', onSelect: disabled },
        ]}
        status="未保存"
      />,
    );

    await user.click(screen.getByRole('button', { name: '保存' }));
    await user.click(screen.getByRole('button', { name: '提交' }));
    expect(save).toHaveBeenCalledOnce();
    expect(disabled).not.toHaveBeenCalled();
    await user.tab();
    expect(await screen.findByText('请先完成必填项')).toBeVisible();
    expect(screen.getByText('未保存').closest('[data-safe-area]')).toHaveAttribute('data-safe-area', 'bottom');
  });

  it('危险动作确认前不执行，取消后恢复触发器焦点', async () => {
    const user = userEvent.setup();
    const remove = vi.fn();
    render(
      <StickyActionBar
        actions={[{
          key: 'remove',
          label: '删除草稿',
          intent: 'danger',
          enabled: true,
          confirmation: { title: '删除草稿？', description: '此操作无法撤销。', confirmLabel: '确认删除' },
          onSelect: remove,
        }]}
      />,
    );

    const trigger = screen.getByRole('button', { name: '删除草稿' });
    await user.click(trigger);
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: '删除草稿？' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: '确认删除' }));
    expect(remove).toHaveBeenCalledOnce();
  });

  it('DetailSection 与 Timeline 暴露结构语义和空态', () => {
    const { rerender } = render(
      <DetailSection title="版本详情" description="不可变快照">
        <Timeline items={[{
          id: '1',
          title: '已提交审核',
          description: '由内容工程师提交',
          meta: '10:30',
          content: <p>只读审核事实</p>,
        }]} />
      </DetailSection>,
    );
    expect(screen.getByRole('heading', { name: '版本详情' })).toBeInTheDocument();
    expect(screen.getByRole('list')).toHaveTextContent('已提交审核');
    expect(screen.getByText('只读审核事实')).toBeInTheDocument();

    rerender(<Timeline items={[]} />);
    expect(screen.getByText('暂无记录')).toBeInTheDocument();
  });

  it('Panel 默认 solid 并支持 glass/raised/inset 变体，MetricCard 支持 tone/trend/visual，WorkflowLoopBar 展示业务闭环', () => {
    render(
      <div>
        <Panel title="默认实色面板">正文</Panel>
        <Panel title="玻璃控制面板" variant="glass">玻璃内容</Panel>
        <Panel title="内嵌面板" variant="inset">内嵌内容</Panel>
        <MetricCard
          label="自然提及率"
          tone="primary"
          trend={<span>+4.2pp</span>}
          value="62.5%"
          variant="glass"
          visual={<span data-testid="kpi-visual">Spark</span>}
        />
        <WorkflowLoopBar
          blocker="等待人工核验"
          currentStage="publishing"
          mode="focus"
          nextTask="登记发布链接"
          title="今日处理重点"
        />
        <WorkflowLoopBar
          completedStages={['facts']}
          currentStage="publishing"
          mode="progress"
          title="任务业务进度"
        />
      </div>,
    );

    expect(screen.getByRole('heading', { name: '默认实色面板' }).closest('section')).toHaveAttribute(
      'data-panel-variant',
      'solid',
    );
    expect(screen.getByRole('heading', { name: '玻璃控制面板' }).closest('section')).toHaveAttribute(
      'data-panel-variant',
      'glass',
    );
    expect(screen.getByRole('heading', { name: '内嵌面板' }).closest('section')).toHaveAttribute(
      'data-panel-variant',
      'inset',
    );
    expect(screen.getByText('+4.2pp')).toBeInTheDocument();
    expect(screen.getByTestId('kpi-visual')).toBeInTheDocument();
    expect(screen.getByText('自然提及率').closest('[data-metric-tone]')).toHaveAttribute(
      'data-metric-tone',
      'primary',
    );
    const focusBar = screen.getByRole('region', { name: '今日处理重点' });
    expect(focusBar).toHaveTextContent('登记发布链接');
    expect(focusBar.querySelector('[aria-current="step"]')).toHaveTextContent('发布');
    expect(focusBar.querySelectorAll('.text-success')).toHaveLength(0);
    expect(screen.getByText(/等待人工核验/)).toBeInTheDocument();

    const progressBar = screen.getByRole('region', { name: '任务业务进度' });
    // 仅显式传入的 facts 标为已完成，不自动将位于当前阶段之前的 content/review 标为已完成。
    const completedPills = progressBar.querySelectorAll('.text-success');
    expect(completedPills).toHaveLength(1);
    expect(completedPills[0]).toHaveTextContent('产品事实');
  });
});
