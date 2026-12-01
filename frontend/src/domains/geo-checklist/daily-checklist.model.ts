import type { components } from '@/shared/api/generated/schema';
import { formatDateInTimeZone, formatDateTimeLocalInTimeZone } from '@/shared/lib/business-time';

export type PromptCategory = components['schemas']['GeoPromptCategory'];
export type RunStatus = components['schemas']['GeoRunStatus'];
export type ManualFailCode = components['schemas']['GeoManualFailCode'];

export const promptCategoryLabels: Record<PromptCategory, string> = {
  NATURAL_DEMAND: '自然需求',
  BRAND_MODEL: '品牌/型号',
  ARTICLE_LOOKUP: '文章定位核查',
};

export const runStatusLabels: Record<RunStatus, string> = {
  PENDING: '待采集',
  RUNNING: '采集中',
  COLLECTED: '已采集待分析',
  ANALYZING: '分析中',
  NEEDS_REVIEW: '待判断',
  COMPLETED: '已完成',
  FAILED: '采集异常',
  CANCELLED: '已取消',
  BUDGET_BLOCKED: '预算拦截',
};

export const manualFailLabels: Record<ManualFailCode, string> = {
  MANUAL_TIMEOUT: '页面超时',
  MANUAL_PLATFORM_UNAVAILABLE: '平台不可用',
  MANUAL_ANSWER_UNAVAILABLE: '回答不可用/中断',
  MANUAL_ACCESS_BLOCKED: '访问受限/风控',
  MANUAL_OTHER: '其他采集异常',
};

export const linkStatusLabels: Record<string, string> = {
  AUTO_EXACT: '精确 URL 自动命中',
  CANDIDATE: '候选匹配（待确认）',
  CONFIRMED: '已人工确认',
  REJECTED: '已驳回',
};

export function todayLocalDate(): string {
  return formatDateInTimeZone(new Date());
}

function randomToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 为单次人工录入会话生成稳定幂等键；应在组件初始化时创建一次，仅在完成或重置后轮换。
 */
export function createStableManualIdempotencyKey(runId: string): string {
  return `manual-${runId.slice(0, 8)}-${randomToken()}`;
}

/**
 * 为单条直录弹窗生成稳定幂等键；网络超时重试复用同一键避免创建重复 Run。
 */
export function createDirectObservationIdempotencyKey(): string {
  return `direct-${randomToken()}`;
}

/**
 * 计算预判输入指纹，确保回答原文或引用列表变更后旧预判结果立即失效。
 */
export function buildPreviewFingerprint(answerText: string, urls: readonly string[]): string {
  const normalizedUrls = Array.from(new Set(urls.map((u) => u.trim()).filter(Boolean))).sort();
  return JSON.stringify({ answer: answerText, urls: normalizedUrls });
}

export type InitialCaptureDraftFields = {
  answerText: string;
  collectedAt: string;
  webSearch: 'UNKNOWN' | 'YES' | 'NO';
  citStatus: 'COMPLETE' | 'NONE' | 'PARTIAL' | 'UNKNOWN';
  missingReason: string;
  citationsText: string;
  screenshotFileId: string | null;
};

/**
 * 将服务端持久化的草稿投影为录入表单初始值，避免携带 draft_revision 时静默覆盖已有草稿。
 */
export function extractInitialCaptureDraft(
  draftOut: components['schemas']['GeoManualDraftOut'] | null | undefined,
): InitialCaptureDraftFields {
  if (!draftOut) {
    return {
      answerText: '',
      collectedAt: formatDateTimeLocalInTimeZone(new Date()),
      webSearch: 'YES',
      citStatus: 'NONE',
      missingReason: '',
      citationsText: '',
      screenshotFileId: null,
    };
  }
  const d = draftOut.draft;
  const citations = d.citations ?? [];
  const webSearch: 'UNKNOWN' | 'YES' | 'NO' =
    d.web_search_observed === true ? 'YES' : d.web_search_observed === false ? 'NO' : 'UNKNOWN';
  const citStatus =
    d.citation_observation?.status ?? (citations.length > 0 ? 'COMPLETE' : 'NONE');
  return {
    answerText: d.answer_text ?? '',
    collectedAt: d.collected_at
      ? formatDateTimeLocalInTimeZone(new Date(d.collected_at))
      : formatDateTimeLocalInTimeZone(new Date()),
    webSearch,
    citStatus,
    missingReason: d.citation_observation?.missing_reason ?? '',
    citationsText: citations.map((c) => c.original_url).join('\n'),
    screenshotFileId: d.screenshot_file_id ?? null,
  };
}
