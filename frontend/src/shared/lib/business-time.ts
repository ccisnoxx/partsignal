export const BUSINESS_TIMEZONE = 'Asia/Shanghai';
export const BUSINESS_UTC_OFFSET = '+08:00';
export const BUSINESS_TIMEZONE_LABEL = '北京时间（Asia/Shanghai）';

function extractDateTimeParts(
  date: Date,
  timeZone: string,
): { year: string; month: string; day: string; hour: string; minute: string } {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '00';
  const rawHour = pick('hour');
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: rawHour === '24' ? '00' : rawHour,
    minute: pick('minute'),
  };
}

/**
 * 按指定业务时区格式化 YYYY-MM-DD 日期字符串，不依赖浏览器或操作系统本地时区。
 */
export function formatDateInTimeZone(date: Date, timeZone = BUSINESS_TIMEZONE): string {
  const { year, month, day } = extractDateTimeParts(date, timeZone);
  return `${year}-${month}-${day}`;
}

/**
 * 按指定业务时区生成 `<input type="datetime-local">` 所需的 YYYY-MM-DDTHH:mm 值。
 */
export function formatDateTimeLocalInTimeZone(date: Date, timeZone = BUSINESS_TIMEZONE): string {
  const { year, month, day, hour, minute } = extractDateTimeParts(date, timeZone);
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

/**
 * 将业务时区（北京时间 UTC+8）的 datetime-local 字符串转换为带显式时区偏移的 ISO-8601 时间戳。
 */
export function parseBusinessDateTimeLocalToIso(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error('请填写有效的北京时间');
  }
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) {
    throw new Error('时间格式无效，请使用日期与时间选择器重新填写');
  }
  const [, datePart, hmPart, secPart] = match;
  const iso = `${datePart}T${hmPart}:${secPart ?? '00'}${BUSINESS_UTC_OFFSET}`;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    throw new Error('时间值无效，请检查日期与时刻');
  }
  return iso;
}

/**
 * 基于业务时区的当前日期，按日历天数回推生成起止业务日期（含首尾两天）。
 */
export function buildPresetBusinessDateRange(
  days: number,
  now: Date = new Date(),
  timeZone = BUSINESS_TIMEZONE,
): { fromDate: string; toDate: string } {
  const toDate = formatDateInTimeZone(now, timeZone);
  const [y = 1970, m = 1, d = 1] = toDate.split('-').map(Number);
  const startUtc = new Date(Date.UTC(y, m - 1, d - Math.max(days - 1, 0)));
  const fromDate = `${startUtc.getUTCFullYear()}-${String(startUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(startUtc.getUTCDate()).padStart(2, '0')}`;
  return { fromDate, toDate };
}

/**
 * 按业务时区格式化展示精确时间。
 */
export function formatBusinessDateTime(
  iso: string | null | undefined,
  options?: Intl.DateTimeFormatOptions,
  timeZone = BUSINESS_TIMEZONE,
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', {
    timeZone,
    hour12: false,
    ...options,
  });
}
