import type { components } from '@/shared/api/generated/schema';

export const commonStatusLabels = {
  DRAFT: '草稿',
  PENDING: '待处理',
  RUNNING: '执行中',
  COMPLETED: '已完成',
  SUCCEEDED: '已完成',
  FAILED: '失败',
  APPROVED: '已批准',
  CANCELLED: '已取消',
  ACTIVE: '使用中',
  RETIRED: '已停用',
  ENABLED: '已启用',
  DISABLED: '已停用',
} as const;

export const enablementStatusLabels = {
  ENABLED: '已启用',
  DISABLED: '已停用',
} as const satisfies Record<components['schemas']['AIChannelStatus'], string>;

export const aiConnectionStatusLabels = {
  PASSED: '连接通过',
  FAILED: '连接失败',
  UNTESTED: '未测试',
} as const satisfies Record<components['schemas']['AIChannelSummary']['latest_test_status'], string>;

export const aiConfigurationStatusLabels = {
  READY: '已就绪',
  NEEDS_SETUP: '待配置',
} as const satisfies Record<components['schemas']['AIChannelSummary']['configuration_status'], string>;

export const aiModelWorkflowStageLabels = {
  UNTESTED: '待测试',
  TEST_FAILED: '待重测',
  READY_TO_ENABLE: '待启用',
  CHANNEL_DISABLED: '渠道已停用',
  RUNNING: '运行中',
} as const satisfies Record<components['schemas']['AIModelOut']['workflow_stage'], string>;

export const generationJobTypeLabels = {
  GENERATE_DRAFT: '生成初稿',
  HUMANIZE_DRAFT: '自然化改写',
  REGENERATE_DRAFT: '重新生成',
} as const;

export const qualityIssueSeverityLabels = {
  BLOCKING: '阻断',
  WARNING: '提醒',
  INFORMATION: '提示',
} as const;

export const contentTaskPrimaryTaskLabels = {
  CREATE_FIRST_DRAFT: '创建初稿',
  EDIT_DRAFT: '编辑草稿',
  WAIT_FOR_GENERATION: '等待生成完成',
  HANDLE_GENERATION_FAILURE: '处理生成失败',
  REVIEW_CONTENT: '审核内容',
  REVISE_CONTENT: '修订内容',
  START_PUBLICATION: '开始发布',
  CONTINUE_PUBLICATION: '继续发布',
  VIEW_PUBLISHED_RESULT: '查看发布结果',
  VIEW_CANCELLED_TASK: '查看已取消任务',
} as const;

export const geoOptimizationRuleLabels = {
  CONTENT_DECLINE: '内容表现下降',
  LONG_UNMENTIONED: '长期未被提及',
  QUESTION_COVERAGE_GAP: '问题覆盖缺口',
} as const;

export const publishedIssueKindLabels = {
  PAGE_UNAVAILABLE: '页面不可用',
  CONTENT_CHANGED: '内容发生变化',
  OTHER: '其他问题',
} as const;

export const reviewActionLabels = {
  APPROVE: '已批准',
  REQUEST_CHANGES: '要求修订',
  SUBMIT_REVIEW: '已提交审核',
  approve: '已批准',
  'request-changes': '要求修订',
  'submit-review': '已提交审核',
} as const;

export const generationStatusLabels = {
  DRAFT: '草稿',
  PENDING: '待处理',
  RUNNING: '执行中',
  SUCCEEDED: '已完成',
  COMPLETED: '已完成',
  FAILED: '失败',
} as const;

export const dataClassificationLabels = {
  PUBLIC: '公开数据',
  INTERNAL: '内部数据',
  RESTRICTED: '受限数据',
} as const;

export const factStatusLabels = {
  PENDING_REVIEW: '待审核',
  CHANGES_REQUESTED: '待修订',
  APPROVED: '已批准',
  RETIRED: '已停用',
} as const satisfies Record<components['schemas']['ContentTaskDetail']['fact']['status'], string>;

export const productStatusLabels = {
  ACTIVE: '使用中',
  RETIRED: '已停用',
} as const satisfies Record<components['schemas']['ContentTaskDetail']['product']['status'], string>;

export const issueStatusLabels = {
  OPEN: '待处理',
  RESOLVED: '已解决',
} as const satisfies Record<
  NonNullable<NonNullable<components['schemas']['ContentTaskDetail']['source']>['published_content_issue']>['status'],
  string
>;

export function formatDataClassificationLabel(
  classification: keyof typeof dataClassificationLabels,
): string {
  return `${dataClassificationLabels[classification]}（${classification}）`;
}

export const geoRunStatusLabels = {
  PENDING: '待采集',
  RUNNING: '采集中',
  COLLECTED: '已采集',
  ANALYZING: '分析中',
  NEEDS_REVIEW: '待复核',
  COMPLETED: '已完成',
  FAILED: '失败',
  CANCELLED: '已取消',
  BUDGET_BLOCKED: '预算阻断',
} as const satisfies Record<components['schemas']['GeoRunListItem']['status'], string>;

export const geoBatchStatusLabels = {
  PLANNED: '准备中',
  QUEUED: '已排队',
  RUNNING: '进行中',
  COMPLETED: '已完成',
  PARTIAL: '部分完成',
  FAILED: '失败',
  CANCELLED: '已取消',
  BUDGET_BLOCKED: '预算阻断',
} as const satisfies Record<components['schemas']['GeoBatchListItem']['status'], string>;

export const geoTriggerTypeLabels = {
  MANUAL: '手动触发',
  SCHEDULED: '定时触发',
  RETEST: '复测触发',
} as const;

export const geoCollectionModeLabels = {
  MANUAL: '人工录入',
  API: 'API 采集',
  BROWSER: '浏览器采集',
} as const satisfies Record<components['schemas']['GeoCollectionMode'], string>;

export const geoLoginStateLabels = {
  LOGGED_OUT: '未登录',
  LOGGED_IN: '已登录',
  ANONYMOUS: '匿名访问',
  UNKNOWN: '未知',
} as const;

export const geoWebSearchPolicyLabels = {
  ENABLED: '开启联网',
  DISABLED: '关闭联网',
  DEFAULT: '默认策略',
  AUTO: '自动联网',
  REQUIRED: '强制联网',
  FORBIDDEN: '禁止联网',
} as const;

export const geoSubjectRoleLabels = {
  OWN_BRAND: '自有品牌',
  OWN_PRODUCT: '自有产品',
  COMPETITOR: '竞品',
  COMPETITOR_BRAND: '竞品品牌',
  COMPETITOR_PRODUCT: '竞品产品',
  REFERENCE: '参考型号',
  PRIMARY: '主监测对象',
  SECONDARY: '对照对象',
} as const;

export const contentTaskStatusLabels = {
  OPEN: '进行中',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  NO_DRAFT: '待创建初稿',
  GENERATING: 'AI 生成中',
  GENERATION_FAILED: '生成失败',
  DRAFT: '草稿编辑中',
  REVIEW_PENDING: '待内容审核',
  CHANGES_REQUESTED: '待修订',
  APPROVED: '待发布',
  PUBLISHING: '发布中',
  VERIFIED: '已完成',
} as const;

export const publicationStatusLabels = {
  PREPARING: '准备中',
  PLATFORM_REVIEW: '平台审核中',
  AWAITING_VERIFICATION: '等待核验',
  ACTION_REQUIRED: '需要处理',
  COMPLETED: '已完成',
  CLOSED: '已关闭',
} as const;

/**
 * 将后端状态枚举安全映射为中文显示名称；若服务端新增未登记的枚举值，
 * 保留原始状态值并明确标示，避免静默吞错或误判语义。
 */
export function lookupStatusLabel<T extends Record<string, string>>(
  registry: T,
  rawStatus: string,
): string {
  const exact = registry[rawStatus];
  if (exact) return exact;
  const upper = rawStatus.toUpperCase();
  const normalized = registry[upper];
  if (normalized) return normalized;
  return `未识别状态（${rawStatus}）`;
}

export function resolveGeoRunStatusLabel(rawStatus: string): string {
  return lookupStatusLabel(geoRunStatusLabels, rawStatus);
}

export function resolveGeoTriggerTypeLabel(rawTrigger: string): string {
  return lookupStatusLabel(geoTriggerTypeLabels, rawTrigger);
}

export function formatTechnicalStatus(displayLabel: string, rawStatus: string): string {
  return `${displayLabel}（原始状态：${rawStatus}）`;
}
