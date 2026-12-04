import { collectAssetIds, explainDocument, parseDocument, type AssetBook, type DecodedOp } from './decode.ts';

const ACCOUNT_ID = /^1\.2\.(?:0|[1-9]\d*)$/;
const ACCOUNT_NAME = /^[a-z][a-z0-9.-]{0,62}$/;
const PROPOSAL_ID = /^1\.10\.(?:0|[1-9]\d*)$/;

export type ReviewState = 'none' | 'pending' | 'in_review' | 'expired';

export type ApprovalSide = {
  required: string[];
  available: string[];
  missing: string[];
};

export type ApprovalChoice = {
  approve: boolean;
  remove: boolean;
  reason: 'ok' | 'already' | 'not_required' | 'review' | 'expired' | 'unknown_account';
};

export type ParsedProposal = {
  id: string;
  proposer: string | null;
  expirationTime: string;
  reviewPeriodTime: string | null;
  review: ReviewState;
  active: ApprovalSide;
  owner: ApprovalSide;
  keyApprovals: string[];
  operations: unknown[];
  operationsReadable: boolean;
  inlineNames: Record<string, string>;
};

export type Lookup =
  | { kind: 'proposal'; id: string }
  | { kind: 'account'; key: string }
  | { kind: 'empty' }
  | { kind: 'invalid' };

export function parseChainTime(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const withT = trimmed.replace(' ', 'T');
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(withT);
  const time = Date.parse(hasZone ? withT : `${withT}Z`);
  return Number.isFinite(time) ? time : null;
}

export function reviewState(expiration: string, reviewPeriod: string | null, now: number): ReviewState {
  const expiresAt = parseChainTime(expiration);
  if (expiresAt !== null && now >= expiresAt) return 'expired';
  const reviewAt = reviewPeriod ? parseChainTime(reviewPeriod) : null;
  if (reviewAt === null) return 'none';
  if (now >= reviewAt) return 'in_review';
  return 'pending';
}

export function approvalSide(required: readonly string[], available: readonly string[]): ApprovalSide {
  const requiredIds = sortAccountIds(required.filter((id) => ACCOUNT_ID.test(id)));
  const availableIds = sortAccountIds(available.filter((id) => ACCOUNT_ID.test(id)));
  const approved = new Set(availableIds);
  return {
    required: requiredIds,
    available: availableIds,
    missing: requiredIds.filter((id) => !approved.has(id)),
  };
}

export function approvalChoice(accountId: string | null, side: ApprovalSide, review: ReviewState): ApprovalChoice {
  if (!accountId) return { approve: false, remove: false, reason: 'unknown_account' };
  if (review === 'expired') return { approve: false, remove: false, reason: 'expired' };
  const required = side.required.includes(accountId);
  const approved = side.available.includes(accountId);
  // bitshares-core proposal_update_evaluator: once head_block_time >= review_period_time,
  // active_approvals_to_add and owner_approvals_to_add must be empty. Removals stay valid.
  if (approved) return { approve: false, remove: true, reason: 'already' };
  if (review === 'in_review') return { approve: false, remove: false, reason: required ? 'review' : 'not_required' };
  if (required) return { approve: true, remove: false, reason: 'ok' };
  return { approve: false, remove: false, reason: 'not_required' };
}

/** True when this side does not involve the account, but the other side still needs its approval. */
export function otherAuthorityPending(accountId: string, current: ApprovalSide, other: ApprovalSide): boolean {
  const involved = current.required.includes(accountId) || current.available.includes(accountId);
  if (involved) return false;
  return other.missing.includes(accountId);
}

export function classifyLookup(input: string): Lookup {
  const raw = input.trim();
  if (!raw) return { kind: 'empty' };
  if (PROPOSAL_ID.test(raw)) return { kind: 'proposal', id: raw };
  if (ACCOUNT_ID.test(raw)) return { kind: 'account', key: raw };
  const name = raw.toLowerCase();
  if (ACCOUNT_NAME.test(name)) return { kind: 'account', key: name };
  return { kind: 'invalid' };
}

export function matchAccountId(
  input: string,
  names: Readonly<Record<string, string>>,
  wallet: { id: string; name: string } | null,
): string | null {
  const raw = input.trim();
  if (!raw) return wallet && ACCOUNT_ID.test(wallet.id) ? wallet.id : null;
  if (ACCOUNT_ID.test(raw)) return raw;
  if (wallet && raw.toLowerCase() === wallet.name.toLowerCase() && ACCOUNT_ID.test(wallet.id)) return wallet.id;
  const name = raw.toLowerCase();
  for (const [id, label] of Object.entries(names)) {
    if (label.toLowerCase() === name && ACCOUNT_ID.test(id)) return id;
  }
  return null;
}

export function accountLabel(id: string, names: Readonly<Record<string, string>>): string {
  const name = names[id];
  return name ? `${name} (${id})` : id;
}

export function collectAccountIds(value: unknown, into = new Set<string>()): string[] {
  if (typeof value === 'string') {
    if (ACCOUNT_ID.test(value)) into.add(value);
    return [...into];
  }
  if (!value || typeof value !== 'object') return [...into];
  if (Array.isArray(value)) {
    value.forEach((item) => collectAccountIds(item, into));
    return [...into];
  }
  Object.values(value as Record<string, unknown>).forEach((child) => collectAccountIds(child, into));
  return [...into];
}

export function labelAccountIds(value: unknown, names: Readonly<Record<string, string>>): unknown {
  if (typeof value === 'string') {
    const name = names[value];
    return name ? `${name} (${value})` : value;
  }
  if (Array.isArray(value)) return value.map((item) => labelAccountIds(item, names));
  if (!value || typeof value !== 'object') return value;
  const next: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) next[key] = labelAccountIds(child, names);
  return next;
}

export function proposalAccountIds(proposal: ParsedProposal): string[] {
  const ids = new Set<string>();
  if (proposal.proposer && ACCOUNT_ID.test(proposal.proposer)) ids.add(proposal.proposer);
  for (const id of [...proposal.active.required, ...proposal.active.available, ...proposal.owner.required, ...proposal.owner.available]) ids.add(id);
  collectAccountIds(proposal.operations, ids);
  return [...ids];
}

export function proposalAssetIds(proposal: ParsedProposal): string[] {
  return collectAssetIds(proposal.operations);
}

export function explainProposalOps(
  operations: readonly unknown[],
  book: AssetBook,
  names: Readonly<Record<string, string>>,
): { ok: true; decoded: DecodedOp[] } | { ok: false; error: 'empty' | 'unrecognized' } {
  if (operations.length === 0) return { ok: false, error: 'empty' };
  const labeled = labelAccountIds({ operations: [...operations] }, names);
  const parsed = parseDocument(JSON.stringify(labeled));
  if (!parsed.ok) return { ok: false, error: parsed.error === 'empty' ? 'empty' : 'unrecognized' };
  return { ok: true, decoded: explainDocument(parsed.document, book) };
}

export function parseProposal(value: unknown, now = Date.now()): ParsedProposal | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || !PROPOSAL_ID.test(record.id)) return null;
  const inlineNames: Record<string, string> = {};
  const expirationTime = typeof record.expiration_time === 'string' ? record.expiration_time.trim() : '';
  const reviewPeriodTime = typeof record.review_period_time === 'string' && record.review_period_time.trim()
    ? record.review_period_time.trim()
    : null;
  const read = readOperations(record);
  const proposer = typeof record.proposer === 'string' && record.proposer.trim() ? record.proposer.trim() : null;
  const active = approvalSide(accountList(record.required_active_approvals, inlineNames), accountList(record.available_active_approvals, inlineNames));
  const owner = approvalSide(accountList(record.required_owner_approvals, inlineNames), accountList(record.available_owner_approvals, inlineNames));
  for (const id of Object.keys(inlineNames)) {
    if (!inlineNames[id]) delete inlineNames[id];
  }
  return {
    id: record.id,
    proposer,
    expirationTime,
    reviewPeriodTime,
    review: reviewState(expirationTime, reviewPeriodTime, now),
    active,
    owner,
    keyApprovals: keyList(record.available_key_approvals),
    operations: read.operations,
    operationsReadable: read.readable,
    inlineNames,
  };
}

export function parseProposals(value: unknown, now = Date.now()): ParsedProposal[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = parseProposal(item, now);
    return parsed ? [parsed] : [];
  });
}

export function sortProposals(list: readonly ParsedProposal[]): ParsedProposal[] {
  const byId = new Map<string, ParsedProposal>();
  for (const proposal of list) byId.set(proposal.id, proposal);
  return [...byId.values()].sort((a, b) => instanceOf(b.id) - instanceOf(a.id));
}

function readOperations(record: Record<string, unknown>): { operations: unknown[]; readable: boolean } {
  const transaction = record.proposed_transaction;
  if (!transaction || typeof transaction !== 'object' || Array.isArray(transaction)) return { operations: [], readable: false };
  const operations = (transaction as { operations?: unknown }).operations;
  if (!Array.isArray(operations)) return { operations: [], readable: false };
  return { operations, readable: true };
}

function accountList(value: unknown, names: Record<string, string>): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const item of value) {
    const id = accountRef(item, names);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function accountRef(value: unknown, names: Record<string, string>): string | null {
  if (typeof value === 'string' && ACCOUNT_ID.test(value)) return value;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('id' in value)) return null;
  const id = (value as { id?: unknown }).id;
  const name = (value as { name?: unknown }).name;
  if (typeof id !== 'string' || !ACCOUNT_ID.test(id)) return null;
  if (typeof name === 'string' && name.trim()) names[id] = name.trim();
  return id;
}

function keyList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const keys: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim() && !keys.includes(item)) keys.push(item);
  }
  return keys;
}

function sortAccountIds(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort((a, b) => instanceOf(a) - instanceOf(b) || (a < b ? -1 : a > b ? 1 : 0));
}

function instanceOf(id: string): number {
  const value = Number(id.split('.')[2] ?? NaN);
  return Number.isFinite(value) ? value : 0;
}
