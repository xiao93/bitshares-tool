export const MAINNET_CHAIN_ID =
  '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8';

export const TESTNET_CHAIN_ID =
  '39f5e2ede1f8bc1a3a54a7914414e3779e33193f1f5693510e73cb7a87617447';

export type KnownNetwork = {
  name: 'mainnet' | 'testnet';
  label: string;
  urls: string[];
};

/** Same public read nodes as CubWallet's dApp example. Chain id is checked after connect. */
export const NETWORKS: Record<string, KnownNetwork> = {
  [MAINNET_CHAIN_ID]: {
    name: 'mainnet',
    label: 'BitShares 主网',
    urls: [
      'wss://api.bitshares.dev',
      'wss://api.bts.mobi/ws',
      'wss://dex.iobanker.com/ws',
      'wss://api.dex.trading/',
      'wss://node.xbts.io/ws',
    ],
  },
  [TESTNET_CHAIN_ID]: {
    name: 'testnet',
    label: 'BitShares 测试网',
    urls: ['wss://testnet.dex.trading/', 'wss://testnet.xbts.io/ws'],
  },
};

export function networkOf(chainId: string | null | undefined): KnownNetwork | null {
  if (!chainId) return null;
  return NETWORKS[chainId] ?? null;
}
