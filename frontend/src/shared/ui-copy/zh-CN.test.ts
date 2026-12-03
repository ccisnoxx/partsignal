import { describe, expect, it } from 'vitest';

import {
  aiConfigurationStatusLabels,
  aiConnectionStatusLabels,
  enablementStatusLabels,
  formatTechnicalStatus,
  geoRunStatusLabels,
  geoTriggerTypeLabels,
  navigationCopy,
  pageEyebrows,
  resolveGeoRunStatusLabel,
  resolveGeoTriggerTypeLabel,
  workflowLoopStages,
} from './zh-CN';

describe('shared/ui-copy 中文文案注册表', () => {
  it('覆盖关键状态枚举并避免原始英文泄漏，未知状态保留显式提示', () => {
    expect(enablementStatusLabels).toEqual({ ENABLED: '已启用', DISABLED: '已停用' });
    expect(aiConnectionStatusLabels).toEqual({
      PASSED: '连接通过',
      FAILED: '连接失败',
      UNTESTED: '未测试',
    });
    expect(aiConfigurationStatusLabels).toEqual({
      READY: '已就绪',
      NEEDS_SETUP: '待配置',
    });
    expect(resolveGeoRunStatusLabel('COMPLETED')).toBe(geoRunStatusLabels.COMPLETED);
    expect(resolveGeoRunStatusLabel('failed')).toBe('失败');
    expect(resolveGeoRunStatusLabel('UNKNOWN_NEW_STATE')).toBe('未识别状态（UNKNOWN_NEW_STATE）');
    expect(resolveGeoTriggerTypeLabel('MANUAL')).toBe(geoTriggerTypeLabels.MANUAL);
    expect(formatTechnicalStatus('执行中', 'RUNNING')).toBe('执行中（原始状态：RUNNING）');
  });

  it('页面眉标全部采用中文为主，不包含旧版迁移术语', () => {
    for (const eyebrow of Object.values(pageEyebrows)) {
      expect(eyebrow).toMatch(/[\u4e00-\u9fa5]/);
      expect(eyebrow).not.toMatch(/LEGACY|V1|V2|旧版/i);
    }
    expect(navigationCopy.items.geoAnalysisCenter).toBe('分析中心');
    expect(navigationCopy.items.prompts).toBe('提示词模板');
    expect(workflowLoopStages.map((stage) => stage.label)).toEqual([
      '产品事实',
      '内容任务',
      '审核',
      '发布',
      '监测',
      '优化',
      '复测',
    ]);
  });
});
