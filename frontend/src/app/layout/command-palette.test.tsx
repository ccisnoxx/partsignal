import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CommandPalette } from './command-palette';

const mockNavigate = vi.fn();
const mockSetMode = vi.fn();
const mockToggleReduceTransparency = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock('@/app/theme/theme-provider', () => ({
  useTheme: () => ({
    mode: 'system',
    resolvedTheme: 'light',
    setMode: mockSetMode,
    reduceTransparency: false,
    setReduceTransparency: vi.fn(),
    toggleReduceTransparency: mockToggleReduceTransparency,
  }),
}));

beforeEach(() => {
  mockNavigate.mockReset();
  mockSetMode.mockReset();
  mockToggleReduceTransparency.mockReset();
});

describe('CommandPalette combobox accessibility and scroll management', () => {
  it('exposes combobox ARIA linkage, updates aria-activedescendant, and scrolls active option into view', () => {
    const scrollIntoViewSpy = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: scrollIntoViewSpy,
    });

    const onOpenChange = vi.fn();
    render(<CommandPalette accountType="ENGINEER" onOpenChange={onOpenChange} open />);

    const combobox = screen.getByRole('combobox', { name: '搜索页面或命令' });
    const listbox = screen.getByRole('listbox', { name: '匹配命令列表' });
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(2);

    expect(combobox.getAttribute('aria-expanded')).toBe('true');
    expect(combobox.getAttribute('aria-autocomplete')).toBe('list');
    expect(combobox.getAttribute('aria-controls')).toBe(listbox.id);
    expect(combobox.getAttribute('aria-activedescendant')).toBe(options[0]!.id);
    expect(options[0]!.getAttribute('aria-selected')).toBe('true');
    expect(scrollIntoViewSpy).toHaveBeenCalledWith({ block: 'nearest' });

    scrollIntoViewSpy.mockClear();
    fireEvent.keyDown(combobox, { key: 'ArrowDown' });
    expect(combobox.getAttribute('aria-activedescendant')).toBe(options[1]!.id);
    expect(options[1]!.getAttribute('aria-selected')).toBe('true');
    expect(options[0]!.getAttribute('aria-selected')).toBe('false');
    expect(scrollIntoViewSpy).toHaveBeenCalledWith({ block: 'nearest' });

    fireEvent.keyDown(combobox, { key: 'End' });
    expect(combobox.getAttribute('aria-activedescendant')).toBe(options.at(-1)!.id);

    fireEvent.keyDown(combobox, { key: 'Home' });
    expect(combobox.getAttribute('aria-activedescendant')).toBe(options[0]!.id);

    // 过滤后选择主题命令并回车执行
    fireEvent.change(combobox, { target: { value: '深色' } });
    const filteredOptions = screen.getAllByRole('option');
    expect(filteredOptions).toHaveLength(1);
    expect(combobox.getAttribute('aria-activedescendant')).toBe(filteredOptions[0]!.id);

    fireEvent.keyDown(combobox, { key: 'Enter' });
    expect(mockSetMode).toHaveBeenCalledWith('dark');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('removes aria-activedescendant on empty filter, ignores IME Enter, and resets query on Cmd+K close', () => {
    const onOpenChange = vi.fn();
    render(<CommandPalette accountType="ENGINEER" onOpenChange={onOpenChange} open />);

    const combobox = screen.getByRole('combobox', { name: '搜索页面或命令' }) as HTMLInputElement;

    // IME 组合输入期间回车不得触发导航
    fireEvent.keyDown(combobox, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(mockNavigate).not.toHaveBeenCalled();

    // 空筛选结果移除 aria-activedescendant 且外部 status 播报
    fireEvent.change(combobox, { target: { value: '完全不存在的命令xyz' } });
    expect(combobox.getAttribute('aria-activedescendant')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('未找到匹配「完全不存在的命令xyz」');

    // Cmd+K 关闭应同步清空查询词
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(combobox.value).toBe('');
  });

  it('右侧提示展示所属业务分组而非原始路由路径，同时仍支持按路径关键词检索', () => {
    render(<CommandPalette accountType="ENGINEER" onOpenChange={vi.fn()} open />);

    expect(screen.queryByText('/content/tasks/new')).not.toBeInTheDocument();
    expect(screen.queryByText('/publishing/work')).not.toBeInTheDocument();

    const combobox = screen.getByRole('combobox', { name: '搜索页面或命令' });
    fireEvent.change(combobox, { target: { value: '/publishing/work' } });
    expect(screen.getAllByRole('option').length).toBeGreaterThanOrEqual(1);
  });
});
