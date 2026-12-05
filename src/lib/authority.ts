import type { Operation } from './ops.ts';
import { ZERO_FEE, accountOrPlaceholder } from './propose.ts';

const ACCOUNT_ID = /^1\.2\.(?:0|[1-9]\d*)$/;
const PUBLIC_KEY = /^BTS[1-9A-HJ-NP-Za-km-z]{40,}$/;

export type AuthItem = { id: string; weight: number };

export type Authority = {
  weightThreshold: number;
  accountAuths: AuthItem[];
  keyAuths: AuthItem[];
  addressAuths: AuthItem[];
};

export const AUTHORITY_TEXT: Record<string, [string, string]> = {
  account: ['账户必须是 1.2.x。', 'The account must be 1.2.x.'],
  unchanged: ['权限没有改动。', 'The authority is unchanged.'],
  threshold: ['门槛必须大于 0，并且不能超过权重总和。', 'The threshold must be greater than 0 and no more than the total weight.'],
  weight: ['每一项权重必须是 1 到 65535 的整数。', 'Each weight must be an integer from 1 to 65535.'],
  auth_id: ['账户编号或公钥格式不正确。', 'An account id or public key is not valid.'],
  empty: ['权限里至少要有一个账户或公钥。', 'An authority needs at least one account or key.'],
  unsafe: ['当前钱包账户的权重达不到这个门槛。勾选确认后才会生成这笔操作。', 'The connected wallet accounts do not reach this threshold. Tick the confirmation before building the operation.'],
  owner_change: ['这会修改所有者权限。所有者权限可以改掉活跃权限和备注密钥，请确认你还拿得回控制权。', 'This changes the owner authority. Owner authority can replace the active authority and the memo key. Confirm you will still control the account.'],
};

export function authorityText(lang: 'zh' | 'en', code: string): string {
  const known = AUTHORITY_TEXT[code];
  return known ? (lang === 'en' ? known[1] : known[0]) : code;
}

function items(value: unknown): AuthItem[] {
  if (!Array.isArray(value)) return [];
  const parsed: AuthItem[] = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const weight = Number(item[1]);
    if (typeof item[0] !== 'string' || !Number.isInteger(weight)) continue;
    parsed.push({ id: item[0], weight });
  }
  return parsed;
}

export function parseAuthority(raw: unknown): Authority | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const weightThreshold = Number(record.weight_threshold);
  if (!Number.isInteger(weightThreshold)) return null;
  return {
    weightThreshold,
    accountAuths: items(record.account_auths),
    keyAuths: items(record.key_auths),
    addressAuths: items(record.address_auths),
  };
}

export function totalWeight(authority: Authority): number {
  return [...authority.accountAuths, ...authority.keyAuths, ...authority.addressAuths]
    .reduce((sum, item) => sum + item.weight, 0);
}

export function signerWeight(authority: Authority, signerIds: readonly string[]): number {
  const ids = new Set(signerIds);
  return authority.accountAuths.reduce((sum, item) => sum + (ids.has(item.id) ? item.weight : 0), 0);
}

export function signerCanSatisfy(authority: Authority, signerIds: readonly string[]): boolean {
  return signerWeight(authority, signerIds) >= authority.weightThreshold;
}

function sortedItems(itemsToSort: readonly AuthItem[]): AuthItem[] {
  return [...itemsToSort].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function sameAuthority(left: Authority, right: Authority): boolean {
  const body = (authority: Authority) => JSON.stringify({
    weightThreshold: authority.weightThreshold,
    accountAuths: sortedItems(authority.accountAuths),
    keyAuths: sortedItems(authority.keyAuths),
    addressAuths: sortedItems(authority.addressAuths),
  });
  return body(left) === body(right);
}

function authorityErrors(authority: Authority): string[] {
  const errors: string[] = [];
  const all = [...authority.accountAuths, ...authority.keyAuths, ...authority.addressAuths];
  if (all.length === 0) errors.push('empty');
  if (all.some((item) => !Number.isInteger(item.weight) || item.weight < 1 || item.weight > 65535)) errors.push('weight');
  if (!Number.isInteger(authority.weightThreshold) || authority.weightThreshold < 1 || authority.weightThreshold > totalWeight(authority)) {
    errors.push('threshold');
  }
  if (authority.accountAuths.some((item) => !ACCOUNT_ID.test(item.id))) errors.push('auth_id');
  if (authority.keyAuths.some((item) => !PUBLIC_KEY.test(item.id))) errors.push('auth_id');
  return errors;
}

function authorityJson(authority: Authority): Record<string, unknown> {
  return {
    weight_threshold: authority.weightThreshold,
    account_auths: sortedItems(authority.accountAuths).map((item) => [item.id, item.weight]),
    key_auths: sortedItems(authority.keyAuths).map((item) => [item.id, item.weight]),
    address_auths: sortedItems(authority.addressAuths).map((item) => [item.id, item.weight]),
  };
}

export function buildAccountAuthorities(input: {
  account: string;
  allowPlaceholder: boolean;
  owner: Authority | null;
  active: Authority | null;
  signerIds: readonly string[];
  confirmUnsafe: boolean;
}): { ok: true; operation: Operation; warnings: string[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOrPlaceholder(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (!input.owner && !input.active) errors.push('unchanged');
  for (const authority of [input.owner, input.active]) {
    if (authority) errors.push(...authorityErrors(authority));
  }
  const checkingSigner = account !== null && account !== '1.2.x';
  if (checkingSigner && !input.confirmUnsafe) {
    for (const authority of [input.owner, input.active]) {
      if (authority && !signerCanSatisfy(authority, input.signerIds)) errors.push('unsafe');
    }
  }
  if (errors.length > 0 || !account) return { ok: false, errors: [...new Set(errors)] };
  const body: Record<string, unknown> = {
    fee: { ...ZERO_FEE },
    account,
    extensions: [],
  };
  const warnings: string[] = [];
  if (input.owner) {
    body.owner = authorityJson(input.owner);
    warnings.push('owner_change');
  }
  if (input.active) body.active = authorityJson(input.active);
  return { ok: true, operation: ['account_update', body], warnings };
}
