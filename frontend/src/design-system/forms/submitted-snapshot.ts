import type { FieldValues, UseFormReturn } from 'react-hook-form';

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableSerialize(item)}`);
  return `{${entries.join(',')}}`;
}

/** 计算表单草稿快照的稳定指纹，用于保存返回后判断期间是否有新增编辑。 */
export function fingerprintDraftSnapshot<T>(values: T): string {
  return stableSerialize(values);
}

/** 比较当前表单值与提交时快照指纹，判断慢请求期间是否发生了本地修改。 */
export function hasDraftDivergedFromSnapshot<T>(
  currentValues: T,
  submittedFingerprint: string,
): boolean {
  return fingerprintDraftSnapshot(currentValues) !== submittedFingerprint;
}

/**
 * 慢请求返回后安全推进表单基准：
 * - 若提交与刷新期间未再修改，接受服务端 canonical 值并清除 dirty；
 * - 若期间继续编辑了任意字段，仅更新 defaultValues 基线并完整保留当前输入与 dirty 状态。
 */
export function rebaseFormAfterSave<T extends FieldValues>(
  form: UseFormReturn<T>,
  canonicalValues: T,
  submittedFingerprint: string,
): { preservedLocalEdits: boolean } {
  if (hasDraftDivergedFromSnapshot(form.getValues(), submittedFingerprint)) {
    form.reset(canonicalValues, { keepValues: true, keepDirty: true, keepErrors: true });
    return { preservedLocalEdits: true };
  }
  form.reset(canonicalValues);
  return { preservedLocalEdits: false };
}
