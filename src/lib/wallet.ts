import type { Operation } from './ops.ts';

export type WalletAccount = { id: string; name: string };

export type ChainInfo = { chainId: string; network: string };

export type SignResult = {
  txid: string;
  broadcasted: boolean;
};

export type BitsharesProvider = {
  isCubWallet?: boolean;
  isBtsWallet?: boolean;
  request: (args: { method: string; params?: { operations: Operation[] } }) => Promise<unknown>;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
};

declare global {
  interface Window {
    bitshares?: BitsharesProvider;
  }
}

export function readProvider(): BitsharesProvider | null {
  if (typeof window === 'undefined') return null;
  return window.bitshares ?? null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object') return null;
  return value as Record<string, unknown>;
}

export async function requestChain(provider: BitsharesProvider): Promise<ChainInfo> {
  const result = asRecord(await provider.request({ method: 'bts_chainId' }));
  if (!result || typeof result.chainId !== 'string') throw new Error('钱包没有返回网络信息');
  return { chainId: result.chainId, network: typeof result.network === 'string' ? result.network : '' };
}

export function readAccounts(value: unknown): WalletAccount[] {
  if (!Array.isArray(value)) throw new Error('钱包没有返回账户列表');
  const accounts: WalletAccount[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (!record || typeof record.id !== 'string' || typeof record.name !== 'string') continue;
    accounts.push({ id: record.id, name: record.name });
  }
  return accounts;
}

export async function requestKnownAccounts(provider: BitsharesProvider): Promise<WalletAccount[]> {
  return readAccounts(await provider.request({ method: 'bts_accounts' }));
}

export async function requestAccountAccess(provider: BitsharesProvider): Promise<WalletAccount[]> {
  return readAccounts(await provider.request({ method: 'bts_requestAccounts' }));
}

export async function signAndBroadcast(provider: BitsharesProvider, operations: Operation[]): Promise<SignResult> {
  const result = asRecord(
    await provider.request({
      method: 'bts_signAndBroadcast',
      params: { operations },
    }),
  );
  if (!result || typeof result.txid !== 'string' || result.txid === '') {
    throw new Error('钱包返回的结果缺少 txid');
  }
  return { txid: result.txid, broadcasted: result.broadcasted === true };
}
