import { expirationError } from './expiration.ts';
import { PLACEHOLDER_ACCOUNT, proposalCreateOperation, type Operation } from './ops.ts';

const ACCOUNT_ID = /^1\.2\.(?:0|[1-9]\d*)$/;

export const ZERO_FEE = { amount: 0, asset_id: '1.3.0' };

export function accountOrPlaceholder(account: string, allowPlaceholder: boolean): string | null {
  if (ACCOUNT_ID.test(account)) return account;
  if (allowPlaceholder && (account === '' || account === PLACEHOLDER_ACCOUNT)) return PLACEHOLDER_ACCOUNT;
  return null;
}

export function proposeOperation(input: {
  feePayer: string;
  allowPlaceholder: boolean;
  expiration: string;
  operation: Operation;
  now?: number;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const payer = accountOrPlaceholder(input.feePayer, input.allowPlaceholder);
  if (!payer) return { ok: false, errors: ['account'] };
  const problem = expirationError(input.expiration, input.now);
  if (problem) return { ok: false, errors: [problem] };
  return { ok: true, operation: proposalCreateOperation(payer, input.expiration, [input.operation]) };
}
