import { z } from 'zod';

import type { components } from '@/shared/api/generated/schema';
import { canonicalUuidSchema } from '@/shared/lib/canonical-uuid';
import {
  BUSINESS_TIMEZONE,
  buildPresetBusinessDateRange,
  formatBusinessDateTime,
  formatDateInTimeZone,
} from '@/shared/lib/business-time';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidCalendarIsoDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year
    && dt.getUTCMonth() === month - 1
    && dt.getUTCDate() === day
  );
}

const optionalIsoDate = z
  .string()
  .refine(isValidCalendarIsoDate)
  .optional()
  .catch(undefined);

const optionalUuid = canonicalUuidSchema.optional().catch(undefined);

export const dashboardSearchSchema = z
  .object({
    period_from_date: optionalIsoDate,
    period_to_date: optionalIsoDate,
    bucket_granularity: z.enum(['DAY', 'WEEK']).optional().catch(undefined),
    product_id: optionalUuid,
    surface_id: optionalUuid,
    collection_mode: z.enum(['MANUAL', 'API', 'BROWSER']).optional().catch(undefined),
  })
  .transform((parsed) => cleanDashboardSearch(parsed));

export type DashboardSearch = {
  period_from_date?: string;
  period_to_date?: string;
  bucket_granularity?: 'DAY' | 'WEEK';
  product_id?: string;
  surface_id?: string;
  collection_mode?: 'MANUAL' | 'API' | 'BROWSER';
};

export function cleanDashboardSearch(next: DashboardSearch): DashboardSearch {
  const cleaned: DashboardSearch = {};
  const fromValid = Boolean(next.period_from_date && isValidCalendarIsoDate(next.period_from_date));
  const toValid = Boolean(next.period_to_date && isValidCalendarIsoDate(next.period_to_date));
  const bothPresentAndInverted =
    fromValid
    && toValid
    && (next.period_from_date as string) > (next.period_to_date as string);

  if (!bothPresentAndInverted) {
    if (fromValid) {
      cleaned.period_from_date = next.period_from_date;
    }
    if (toValid) {
      cleaned.period_to_date = next.period_to_date;
    }
  }
  if (next.bucket_granularity === 'DAY' || next.bucket_granularity === 'WEEK') {
    cleaned.bucket_granularity = next.bucket_granularity;
  }
  const productParsed = canonicalUuidSchema.safeParse(next.product_id?.trim());
  if (productParsed.success) {
    cleaned.product_id = productParsed.data;
  }
  const surfaceParsed = canonicalUuidSchema.safeParse(next.surface_id?.trim());
  if (surfaceParsed.success) {
    cleaned.surface_id = surfaceParsed.data;
  }
  if (
    next.collection_mode === 'MANUAL'
    || next.collection_mode === 'API'
    || next.collection_mode === 'BROWSER'
  ) {
    cleaned.collection_mode = next.collection_mode;
  }
  return cleaned;
}

export function isCanonicalDashboardSearch(
  raw: Record<string, unknown>,
  search: DashboardSearch,
): boolean {
  const rawEntries = Object.entries(raw).filter(([, v]) => v !== undefined);
  const cleanEntries = Object.entries(search).filter(([, v]) => v !== undefined);
  return (
    rawEntries.length === cleanEntries.length
    && cleanEntries.every(([key, value]) => String(raw[key]) === String(value))
  );
}

export function resolveDashboardDateRange(
  search: DashboardSearch,
  fallback: { fromDate: string; toDate: string },
): { fromDate: string; toDate: string } {
  const from = search.period_from_date;
  const to = search.period_to_date;
  if (from && to) {
    return from <= to ? { fromDate: from, toDate: to } : fallback;
  }
  if (from && !to) {
    return {
      fromDate: from,
      toDate: fallback.toDate >= from ? fallback.toDate : from,
    };
  }
  if (!from && to) {
    return {
      fromDate: fallback.fromDate <= to ? fallback.fromDate : to,
      toDate: to,
    };
  }
  return fallback;
}

export function detectActivePreset(fromDate: string, toDate: string, now?: Date): 7 | 30 | null {
  const preset7 = buildPresetBusinessDateRange(7, now, BUSINESS_TIMEZONE);
  if (fromDate === preset7.fromDate && toDate === preset7.toDate) return 7;
  const preset30 = buildPresetBusinessDateRange(30, now, BUSINESS_TIMEZONE);
  if (fromDate === preset30.fromDate && toDate === preset30.toDate) return 30;
  return null;
}

type RateCi = components['schemas']['GeoRateCiOut'];
type DiffCi = components['schemas']['GeoDiffCiOut'];

export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return '暂无数据';
  return `${(rate * 100).toFixed(1)}%`;
}

export function formatDeltaPp(deltaPp: number | null | undefined): string {
  if (deltaPp === null || deltaPp === undefined) return '暂无上期对比';
  const sign = deltaPp > 0 ? '+' : '';
  return `较上期 ${sign}${deltaPp.toFixed(1)} 个百分点`;
}

export function formatCi(ci: RateCi | null | undefined): string | null {
  if (!ci) return null;
  return `95% CI ${(ci.lower * 100).toFixed(1)}%–${(ci.upper * 100).toFixed(1)}% (n=${ci.sample_size})`;
}

export function formatDiffCi(ci: DiffCi | null | undefined): string | null {
  if (!ci) return null;
  const sig = ci.excludes_zero ? '统计显著' : '样本波动区间含 0';
  return `差值 CI [${ci.lower_pp.toFixed(1)}, ${ci.upper_pp.toFixed(1)}] pp · ${sig}`;
}

export function formatDateInput(date: Date, timeZone = BUSINESS_TIMEZONE): string {
  return formatDateInTimeZone(date, timeZone);
}

export function buildPresetDateInputs(
  days: number,
  now?: Date,
): { fromDate: string; toDate: string } {
  return buildPresetBusinessDateRange(days, now, BUSINESS_TIMEZONE);
}

export function buildDashboardDateRangeQuery(
  fromDate: string,
  toDate: string,
  timezone = BUSINESS_TIMEZONE,
): { period_from_date: string; period_to_date: string; timezone: string } {
  return {
    period_from_date: fromDate,
    period_to_date: toDate,
    timezone,
  };
}

export function formatShortDateTime(
  iso: string | null | undefined,
  timeZone = BUSINESS_TIMEZONE,
): string {
  return formatBusinessDateTime(
    iso,
    {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    },
    timeZone,
  );
}

export function formatBusinessPeriodRange(options: {
  periodFromDate?: string | null;
  periodToDate?: string | null;
  periodFromIso?: string | null;
  periodToIso?: string | null;
  timezone?: string | null;
}): string {
  const tz = options.timezone || BUSINESS_TIMEZONE;
  if (options.periodFromDate && options.periodToDate) {
    return `${options.periodFromDate} 至 ${options.periodToDate}（${tz}）`;
  }
  return `${formatShortDateTime(options.periodFromIso, tz)} — ${formatShortDateTime(options.periodToIso, tz)}（${tz}）`;
}

export const collectionModeLabels: Record<string, string> = {
  MANUAL: '人工录入',
  API: 'API 采集',
  BROWSER: '浏览器采集',
};

export const runStatusLabels: Record<string, string> = {
  COMPLETED: '已完成',
  NEEDS_REVIEW: '待判断',
  PENDING: '待采集',
  RUNNING: '进行中',
  FAILED: '采集异常',
  CANCELLED: '已取消',
};

export const linkStatusLabels: Record<string, string> = {
  AUTO_EXACT: '精确 URL 自动匹配',
  CONFIRMED: '人工已确认',
  CANDIDATE: '待确认候选',
  REJECTED: '已排除',
};

export const verificationStatusLabels: Record<string, string> = {
  UNVERIFIED: '已人工登记（未核验）',
  VERIFIED: '已核验通过',
  ISSUE_OPEN: '存在待处理问题',
  MANUAL_RECORDED: '人工登记',
  AUTO_VERIFIED: '系统核验通过',
  MANUAL_VERIFIED: '人工复核通过',
  LINK_BROKEN: '链接异常',
};

export const snapshotKindLabels: Record<string, string> = {
  WEEKLY: '周报快照',
  MONTHLY: '月报快照',
  CUSTOM: '阶段快照',
};

export const citationObsLabels: Record<string, string> = {
  OBSERVED_COMPLETE: '已完整检查引用',
  PARTIAL: '仅部分可见',
  UNKNOWN: '未检查引用',
};
