import { errorMessage } from './errors.ts';

/** BitShares protocol amounts are signed int64, in the asset's smallest unit. */
export const INT64_MAX = 9223372036854775807n;

export function normalizeAmount(raw: string): string | null {
  let value = raw.trim().replace(/[\s\u00a0]/g, '');
  if (!value) return null;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(value)) value = value.replace(/,/g, '');
  if (value.startsWith('.')) value = `0${value}`;
  if (value.endsWith('.')) value = value.slice(0, -1);
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  return value;
}

export function toInteger(human: string, precision: number): string {
  if (!Number.isInteger(precision) || precision < 0 || precision > 18) {
    throw new Error(`资产精度无效：${precision}`);
  }
  const normalized = normalizeAmount(human);
  if (normalized === null) throw new Error(`金额格式不正确：${human.trim() || '空'}`);
  const [whole, fraction = ''] = normalized.split('.');
  if (fraction.length > precision) {
    throw new Error(`小数位超过资产精度 ${precision}`);
  }
  const value = BigInt(whole + fraction.padEnd(precision, '0'));
  if (value <= 0n) throw new Error('金额必须大于 0');
  if (value > INT64_MAX) throw new Error('金额超过链上允许的最大值');
  return value.toString();
}

export function formatInteger(amount: string, precision: number): string {
  const negative = amount.startsWith('-');
  const digits = (negative ? amount.slice(1) : amount).replace(/\D/g, '') || '0';
  const padded = digits.padStart(precision + 1, '0');
  if (precision === 0) return `${negative ? '-' : ''}${padded}`;
  const whole = padded.slice(0, -precision);
  const fraction = padded.slice(-precision);
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

export function amountFailure(raw: string): string | null {
  const normalized = normalizeAmount(raw);
  if (normalized === null) return `金额格式不正确：${raw.trim() || '空'}`;
  const places = normalized.split('.')[1]?.length ?? 0;
  try {
    toInteger(normalized, places);
    return null;
  } catch (error) {
    return errorMessage(error);
  }
}
