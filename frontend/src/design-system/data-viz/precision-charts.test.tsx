import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  RankedComparisonList,
  RingProgress,
  Sparkline,
  TrendLineChart,
} from '@/design-system/data-viz/data-viz';

describe('Precision data-viz primitives', () => {
  it('Sparkline 在全空样本时不渲染虚假曲线，有断档时分段绘制', () => {
    const { container, rerender } = render(<Sparkline values={[null, undefined, null]} />);
    expect(container.querySelector('svg')).toBeNull();

    rerender(<Sparkline values={[0.2, 0.45, null, 0.6, 0.72]} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    // 两段有效区间各自绘制折线和面积
    expect(svg?.querySelectorAll('path').length).toBe(4);
    expect(svg?.querySelectorAll('circle').length).toBe(1);
  });

  it('RingProgress 暴露 progressbar 无障碍语义，并对 null 值保持无弧线', () => {
    const { container, rerender } = render(
      <RingProgress ariaLabel="核心问题命中覆盖率" centerLabel="75%" value={0.75} />,
    );
    const bar = screen.getByRole('progressbar', { name: '核心问题命中覆盖率' });
    expect(bar).toHaveAttribute('aria-valuenow', '75');
    expect(bar).toHaveTextContent('75%');
    expect(container.querySelectorAll('circle').length).toBe(2);

    rerender(<RingProgress ariaLabel="核心问题命中覆盖率" centerLabel="—" value={null} />);
    expect(screen.getByRole('progressbar', { name: '核心问题命中覆盖率' })).not.toHaveAttribute(
      'aria-valuenow',
    );
    expect(container.querySelectorAll('circle').length).toBe(1);
  });

  it('RankedComparisonList 渲染平台双轨比率及异常提示徽标，并支持点击联动回调', () => {
    const onSelectItem = vi.fn();
    render(
      <RankedComparisonList
        items={[
          {
            id: 's1-MANUAL',
            active: true,
            name: '豆包',
            modeLabel: '人工录入',
            sampleLabel: '12 条有效回答',
            primaryRate: 0.75,
            primaryValueText: '75.0% (9/12)',
            secondaryRate: 0.25,
            secondaryValueText: '25.0% (3/12)',
            warnings: [{ label: '待判断 2', tone: 'warning' }],
          },
        ]}
        onSelectItem={onSelectItem}
      />,
    );

    expect(screen.getByText('豆包')).toBeInTheDocument();
    expect(screen.getByText('75.0% (9/12)')).toBeInTheDocument();
    expect(screen.getByText('25.0% (3/12)')).toBeInTheDocument();
    expect(screen.getByText('待判断 2')).toBeInTheDocument();
    expect(screen.getByText('筛选中')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /豆包/ }));
    expect(onSelectItem).toHaveBeenCalledOnce();
  });

  it('TrendLineChart 支持聚焦明细、点击锁定与图例曲线隔离切换', () => {
    const { container } = render(
      <TrendLineChart
        ariaLabel="趋势图"
        points={[
          { key: '1', label: '11-25', primaryRate: 0.4, primaryDetail: '2/5', secondaryRate: 0.2, secondaryDetail: '1/5' },
          { key: '2', label: '11-26', primaryRate: null, secondaryRate: null },
          { key: '3', label: '11-27', primaryRate: 0.6, primaryDetail: '3/5', secondaryRate: 0.4, secondaryDetail: '2/5' },
        ]}
        primaryLabel="自然提及率"
        secondaryLabel="文章引用命中率"
      />,
    );

    const hitTargets = container.querySelectorAll('rect[tabindex="0"]');
    expect(hitTargets.length).toBe(3);
    fireEvent.focus(hitTargets[2]!);
    expect(screen.getByText(/11-27 · 自然提及率 60\.0% · 文章引用命中率 40\.0%/)).toBeInTheDocument();

    fireEvent.click(hitTargets[2]!);
    fireEvent.blur(hitTargets[2]!);
    expect(screen.getByText('已锁定 · Esc 取消')).toBeInTheDocument();

    const secondaryToggle = screen.getByRole('button', { name: '文章引用命中率' });
    expect(secondaryToggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(secondaryToggle);
    expect(secondaryToggle).toHaveAttribute('aria-pressed', 'false');

    // 不允许同时隐藏两条曲线，确保图表始终有有效数据可读
    const primaryToggle = screen.getByRole('button', { name: '自然提及率' });
    fireEvent.click(primaryToggle);
    expect(primaryToggle).toHaveAttribute('aria-pressed', 'true');
  });
});
