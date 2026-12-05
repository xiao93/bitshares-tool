import type { Operation } from './ops.ts';
import { ZERO_FEE, accountOrPlaceholder } from './propose.ts';

const ACCOUNT_ID = /^1\.2\.(?:0|[1-9]\d*)$/;
export const PROXY_TO_SELF = '1.2.5';

export type VoteId = { type: number; instance: number };

export const VOTE_TEXT: Record<string, [string, string]> = {
  account: ['账户必须是 1.2.x。', 'The account must be 1.2.x.'],
  proxy: ['代理账户必须是 1.2.x。1.2.5 表示自己投票。', 'The proxy must be 1.2.x. 1.2.5 means vote directly.'],
  count: ['见证人人数和理事会人数必须是 0 到 65535 的整数。', 'Witness and committee counts must be integers from 0 to 65535.'],
  vote: ['投票编号必须是 类型:序号，例如 1:33。', 'A vote id must look like type:instance, for example 1:33.'],
  unchanged: ['投票设置没有改动。', 'The vote settings are unchanged.'],
  options: ['账户选项不完整，不能改投票。', 'The account options are incomplete, so votes cannot be changed.'],
};

export function voteText(lang: 'zh' | 'en', code: string): string {
  const known = VOTE_TEXT[code];
  return known ? (lang === 'en' ? known[1] : known[0]) : code;
}

export function parseVoteId(value: string): VoteId | null {
  const match = /^(\d+):(\d+)$/.exec(value.trim());
  if (!match) return null;
  const type = Number(match[1]);
  const instance = Number(match[2]);
  if (!Number.isInteger(type) || !Number.isInteger(instance) || type < 0 || instance < 0) return null;
  return { type, instance };
}

export function compareVoteIds(left: string, right: string): number {
  const a = parseVoteId(left);
  const b = parseVoteId(right);
  if (!a || !b) return left < right ? -1 : left > right ? 1 : 0;
  if (a.type !== b.type) return a.type - b.type;
  return a.instance - b.instance;
}

export function sortVoteIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter((id) => parseVoteId(id)))].sort(compareVoteIds);
}

export function sameVotes(left: readonly string[], right: readonly string[]): boolean {
  const a = sortVoteIds(left);
  const b = sortVoteIds(right);
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function buildVoteUpdate(input: {
  account: string;
  allowPlaceholder: boolean;
  current: Record<string, unknown>;
  votingAccount: string;
  numWitness: number;
  numCommittee: number;
  votes: readonly string[];
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOrPlaceholder(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (typeof input.current.memo_key !== 'string' || !input.current.memo_key) errors.push('options');
  if (!ACCOUNT_ID.test(input.votingAccount)) errors.push('proxy');
  if (!Number.isInteger(input.numWitness) || input.numWitness < 0 || input.numWitness > 65535) errors.push('count');
  if (!Number.isInteger(input.numCommittee) || input.numCommittee < 0 || input.numCommittee > 65535) errors.push('count');
  if (input.votes.some((id) => !parseVoteId(id))) errors.push('vote');
  const votes = sortVoteIds(input.votes);
  const currentVotes = Array.isArray(input.current.votes) ? input.current.votes.filter((id): id is string => typeof id === 'string') : [];
  const unchanged = input.votingAccount === input.current.voting_account
    && input.numWitness === Number(input.current.num_witness)
    && input.numCommittee === Number(input.current.num_committee)
    && sameVotes(votes, currentVotes);
  if (unchanged) errors.push('unchanged');
  if (errors.length > 0 || !account) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    operation: ['account_update', {
      fee: { ...ZERO_FEE },
      account,
      new_options: {
        ...input.current,
        memo_key: input.current.memo_key,
        voting_account: input.votingAccount,
        num_witness: input.numWitness,
        num_committee: input.numCommittee,
        votes,
      },
      extensions: [],
    }],
  };
}
