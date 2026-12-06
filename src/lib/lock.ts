import { toInteger } from './amount.ts';
import type { Operation } from './ops.ts';
import { ZERO_FEE, accountOrPlaceholder } from './propose.ts';

/** bitshares-core ticket_type. liquid is 0 and cannot be a create target. */
export const TICKET_TYPES = ['liquid', 'lock_180_days', 'lock_360_days', 'lock_720_days', 'lock_forever'] as const;
export type TicketTypeName = (typeof TICKET_TYPES)[number];

export const TICKET_STATUS = ['charging', 'stable', 'withdrawing'] as const;

/** From ticket_object.hpp. Mainnet is ticket v2 after hardfork core-2262. */
export const CHARGING_STEP_SECONDS = 15 * 86400;
export const CANCEL_CHARGING_SECONDS = 7 * 86400;
export const LOCK_FOREVER_STEP_SECONDS = 180 * 86400;
export const LOCK_FOREVER_STEPS = 4;
const DOWNGRADE_SECONDS = [180 * 86400, 180 * 86400, 360 * 86400];
const VALUE_MULTIPLIER_V2 = [0, 2, 4, 8, 8, 0];

const TICKET_ID = /^1\.18\.(?:0|[1-9]\d*)$/;
const VESTING_ID = /^1\.13\.(?:0|[1-9]\d*)$/;
const ASSET_ID = /^1\.3\.(?:0|[1-9]\d*)$/;
const CORE = '1.3.0';

export const LOCK_TEXT: Record<string, [string, string]> = {
  account: ['账户必须是 1.2.x。', 'The account must be 1.2.x.'],
  amount: ['数量必须大于 0，并且是 BTS。', 'The amount must be greater than 0 and in BTS.'],
  target: ['新建锁仓票的目标不能是 liquid。', 'A new ticket cannot target liquid.'],
  ticket: ['锁仓票编号必须是 1.18.x。', 'The ticket id must be 1.18.x.'],
  forever: ['当前类型已经是 lock_forever，链上不允许再更新。', 'The current type is lock_forever, so the chain rejects any update.'],
  same_target: ['目标类型没有变化。', 'The target type is unchanged.'],
  split: ['拆分数量必须大于 0，并且不能超过这张票的数量。', 'The split amount must be greater than 0 and no more than the ticket.'],
  vesting: ['归属余额编号必须是 1.13.x。', 'The vesting balance id must be 1.13.x.'],
  withdraw: ['提取数量必须大于 0，并且不能超过当前可提取数量。', 'The withdrawal must be greater than 0 and no more than the withdrawable amount.'],
  none: ['没有可提取的归属余额。', 'Nothing is withdrawable.'],
  policy: ['认不出这种归属策略。', 'This vesting policy is not recognized.'],
};

export function lockText(lang: 'zh' | 'en', code: string): string {
  const known = LOCK_TEXT[code];
  return known ? (lang === 'en' ? known[1] : known[0]) : code;
}

export function ticketTypeName(value: unknown): TicketTypeName | null {
  if (typeof value === 'number' && TICKET_TYPES[value]) return TICKET_TYPES[value];
  if (typeof value === 'string' && (TICKET_TYPES as readonly string[]).includes(value)) return value as TicketTypeName;
  return null;
}

export function ticketTypeId(name: TicketTypeName): number {
  return TICKET_TYPES.indexOf(name);
}

export function ticketStatusName(value: unknown): string {
  if (typeof value === 'number' && TICKET_STATUS[value]) return TICKET_STATUS[value];
  if (typeof value === 'string') return value;
  return 'unknown';
}

/** Voting-power multiplier for ticket v2. liquid is 0 until it charges. */
export function ticketValueMultiplier(type: TicketTypeName): number {
  return VALUE_MULTIPLIER_V2[ticketTypeId(type)] ?? 0;
}

export function downgradeSeconds(typeAfterStepDown: TicketTypeName): number | null {
  const index = ticketTypeId(typeAfterStepDown);
  return DOWNGRADE_SECONDS[index] ?? null;
}

/**
 * Rules taken from ticket_object::update_target_type and ticket_update_evaluator.
 * lock_forever cannot be updated once current_type is lock_forever.
 */
export function ticketUpdateProblem(input: {
  currentType: TicketTypeName;
  currentTarget: TicketTypeName;
  newTarget: TicketTypeName;
  amount?: string | null;
  ticketAmount: string;
}): string | null {
  if (input.currentType === 'lock_forever') return 'forever';
  if (!TICKET_TYPES.includes(input.newTarget)) return 'target';
  if (input.newTarget === input.currentTarget) return 'same_target';
  if (input.amount != null && input.amount !== '') {
    if (!/^[1-9]\d*$/.test(input.amount)) return 'split';
    if (BigInt(input.amount) > BigInt(input.ticketAmount)) return 'split';
  }
  return null;
}

export function buildTicketCreate(input: {
  account: string;
  allowPlaceholder: boolean;
  target: TicketTypeName;
  amount: string;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOrPlaceholder(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (input.target === 'liquid' || !TICKET_TYPES.includes(input.target)) errors.push('target');
  if (!/^[1-9]\d*$/.test(input.amount)) errors.push('amount');
  if (errors.length > 0 || !account) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    operation: ['ticket_create', {
      fee: { ...ZERO_FEE },
      account,
      target_type: ticketTypeId(input.target),
      amount: { amount: input.amount, asset_id: CORE },
      extensions: [],
    }],
  };
}

export function buildTicketUpdate(input: {
  account: string;
  allowPlaceholder: boolean;
  ticket: string;
  currentType: TicketTypeName;
  currentTarget: TicketTypeName;
  newTarget: TicketTypeName;
  ticketAmount: string;
  amountForNew?: string | null;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOrPlaceholder(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (!TICKET_ID.test(input.ticket)) errors.push('ticket');
  const problem = ticketUpdateProblem({
    currentType: input.currentType,
    currentTarget: input.currentTarget,
    newTarget: input.newTarget,
    amount: input.amountForNew,
    ticketAmount: input.ticketAmount,
  });
  if (problem) errors.push(problem);
  if (errors.length > 0 || !account) return { ok: false, errors: [...new Set(errors)] };
  const body: Record<string, unknown> = {
    fee: { ...ZERO_FEE },
    ticket: input.ticket,
    account,
    target_type: ticketTypeId(input.newTarget),
    extensions: [],
  };
  if (input.amountForNew && input.amountForNew !== input.ticketAmount) {
    body.amount_for_new_target = { amount: input.amountForNew, asset_id: CORE };
  }
  return { ok: true, operation: ['ticket_update', body] };
}

export type VestingKind = 'linear' | 'cdd' | 'instant';

export type LinearPolicy = {
  kind: 'linear';
  beginTimestamp: number;
  cliffSeconds: number;
  durationSeconds: number;
  beginBalance: bigint;
};

export type CddPolicy = {
  kind: 'cdd';
  vestingSeconds: number;
  startClaim: number;
  coinSecondsEarned: bigint;
  lastUpdate: number;
};

export type InstantPolicy = { kind: 'instant' };

export type VestingPolicy = LinearPolicy | CddPolicy | InstantPolicy;

function integer(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return null;
}

function chainSeconds(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value !== 'string' || !value.trim()) return null;
  if (/^\d+$/.test(value)) return Number(value);
  const parsed = Date.parse(value.includes('T') || value.endsWith('Z') ? value.replace(/Z$/, 'Z') : `${value.replace(' ', 'T')}Z`);
  return Number.isFinite(parsed) ? Math.trunc(parsed / 1000) : null;
}

function policyKind(label: unknown): VestingKind | null {
  if (label === 0 || label === 'linear' || label === 'linear_vesting_policy') return 'linear';
  if (label === 1 || label === 'cdd' || label === 'cdd_vesting_policy') return 'cdd';
  if (label === 2 || label === 'instant' || label === 'instant_vesting_policy') return 'instant';
  return null;
}

export function parseVestingPolicy(raw: unknown): VestingPolicy | null {
  if (!Array.isArray(raw) || raw.length < 1) return null;
  const kind = policyKind(raw[0]);
  const body = (raw[1] ?? {}) as Record<string, unknown>;
  if (kind === 'instant') return { kind: 'instant' };
  if (kind === 'linear') {
    const begin = chainSeconds(body.begin_timestamp);
    const beginBalance = integer(body.begin_balance);
    if (begin === null || beginBalance === null) return null;
    return {
      kind: 'linear',
      beginTimestamp: begin,
      cliffSeconds: Number(body.vesting_cliff_seconds ?? 0),
      durationSeconds: Number(body.vesting_duration_seconds ?? 0),
      beginBalance,
    };
  }
  if (kind === 'cdd') {
    const start = chainSeconds(body.start_claim);
    const last = chainSeconds(body.coin_seconds_earned_last_update);
    const earned = integer(body.coin_seconds_earned);
    if (start === null || last === null || earned === null) return null;
    return {
      kind: 'cdd',
      vestingSeconds: Number(body.vesting_seconds ?? 0),
      startClaim: start,
      coinSecondsEarned: earned,
      lastUpdate: last,
    };
  }
  return null;
}

/** Allowed withdrawal at `nowSeconds`, matching vesting_balance_object::get_allowed_withdraw. */
export function allowedVestingWithdraw(policy: VestingPolicy, balance: bigint, nowSeconds: number): bigint {
  if (balance < 0n) return 0n;
  if (policy.kind === 'instant') return balance;
  if (policy.kind === 'linear') {
    if (nowSeconds <= policy.beginTimestamp) return 0n;
    const elapsed = nowSeconds - policy.beginTimestamp;
    if (elapsed < policy.cliffSeconds) return 0n;
    const totalVested = elapsed >= policy.durationSeconds
      ? policy.beginBalance
      : policy.beginBalance * BigInt(elapsed) / BigInt(policy.durationSeconds || 1);
    const withdrawn = policy.beginBalance - balance;
    const allowed = totalVested - withdrawn;
    if (allowed <= 0n) return 0n;
    return allowed > balance ? balance : allowed;
  }
  if (nowSeconds <= policy.startClaim) return 0n;
  const period = BigInt(Math.max(policy.vestingSeconds, 1));
  const delta = BigInt(Math.max(0, nowSeconds - policy.lastUpdate));
  const accrued = policy.coinSecondsEarned + balance * delta;
  const cap = balance * period;
  const earned = accrued < cap ? accrued : cap;
  const allowed = earned / period;
  return allowed > balance ? balance : allowed;
}

export function buildVestingWithdraw(input: {
  owner: string;
  allowPlaceholder: boolean;
  vestingBalance: string;
  amount: string;
  assetId: string;
  allowed?: bigint;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const owner = accountOrPlaceholder(input.owner, input.allowPlaceholder);
  if (!owner) errors.push('account');
  if (!VESTING_ID.test(input.vestingBalance)) errors.push('vesting');
  if (!ASSET_ID.test(input.assetId)) errors.push('amount');
  if (!/^[1-9]\d*$/.test(input.amount)) errors.push('withdraw');
  else if (input.allowed !== undefined && BigInt(input.amount) > input.allowed) errors.push('withdraw');
  if (errors.length > 0 || !owner) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    operation: ['vesting_balance_withdraw', {
      fee: { ...ZERO_FEE },
      vesting_balance: input.vestingBalance,
      owner,
      amount: { amount: input.amount, asset_id: input.assetId },
    }],
  };
}

export function buildVestingWithdrawals(input: {
  owner: string;
  allowPlaceholder: boolean;
  rows: readonly { id: string; amount: string; assetId: string; allowed: bigint }[];
}): { ok: true; operations: Operation[] } | { ok: false; errors: string[] } {
  const ready = input.rows.filter((row) => row.allowed > 0n && /^[1-9]\d*$/.test(row.amount) && BigInt(row.amount) > 0n);
  if (ready.length === 0) return { ok: false, errors: ['none'] };
  const operations: Operation[] = [];
  for (const row of ready) {
    const built = buildVestingWithdraw({
      owner: input.owner,
      allowPlaceholder: input.allowPlaceholder,
      vestingBalance: row.id,
      amount: row.amount,
      assetId: row.assetId,
      allowed: row.allowed,
    });
    if (!built.ok) return built;
    operations.push(built.operation);
  }
  return { ok: true, operations };
}

export function btsAmount(human: string, precision = 5): string | null {
  try {
    return toInteger(human, precision);
  } catch {
    return null;
  }
}
