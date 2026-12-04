import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatInteger, toInteger } from '../lib/amount.ts';
import type { MarketFeeSpec, PoolState } from '../lib/amm.ts';
import {
  CORE_ASSET_ID,
  DUST_PACK,
  choosePoolPlan,
  packDustPlans,
  type DustPlan,
  type HopCandidate,
  type QuotedPool,
} from '../lib/dust.ts';
import { PLACEHOLDER_ACCOUNT, type Operation } from '../lib/ops.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

const REASONS: Record<string, [string, string]> = {
  no_pool: ['没有只经过流动池就能换成 BTS 的路径。不会改走订单簿。', 'No liquidity-pool path to BTS. The order book is not used.'],
  zero_out: ['按这个数量和滑点，最少收到会是 0，链上会拒绝。', 'With this amount and slippage the minimum received would be 0, which the chain rejects.'],
  amount: ['数量要大于 0，并且不能超过余额。', 'The amount must be greater than 0 and no more than the balance.'],
  slippage: ['滑点必须是 0 到 10000 的整数，100 表示 1%。', 'Slippage must be an integer from 0 to 10000, where 100 means 1%.'],
  none: ['先勾选要换的币。', 'Select at least one coin.'],
  account: ['请连接持有这些币的钱包后再签名。', 'Connect the wallet that holds these coins before signing.'],
};

type RawAsset = {
  id?: string;
  symbol?: string;
  precision?: number;
  options?: {
    flags?: number;
    market_fee_percent?: number;
    max_market_fee?: unknown;
    extensions?: { taker_fee_percent?: number };
  };
};

type Coin = {
  id: string;
  symbol: string;
  precision: number;
  balance: bigint;
  amountText: string;
  selected: boolean;
  fee: MarketFeeSpec;
  directPools: QuotedPool[];
  hops: HopCandidate[];
};

function asBig(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return 0n;
}

function human(amount: bigint, precision: number): string {
  const text = formatInteger(amount.toString(), precision);
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

function feeOf(asset: RawAsset | null): MarketFeeSpec {
  const options = asset?.options ?? {};
  const maker = Number(options.market_fee_percent ?? 0);
  const taker = options.extensions?.taker_fee_percent;
  return {
    enabled: (Number(options.flags ?? 0) & 1) !== 0,
    makerPercent: maker,
    takerPercent: taker == null ? maker : Number(taker),
    maxFee: asBig(options.max_market_fee),
  };
}

async function mapLimit<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

function parsePool(raw: Record<string, unknown>): QuotedPool | null {
  if (typeof raw.id !== 'string') return null;
  const state: PoolState = {
    assetA: String(raw.asset_a ?? ''),
    assetB: String(raw.asset_b ?? ''),
    balanceA: asBig(raw.balance_a),
    balanceB: asBig(raw.balance_b),
    takerFeePercent: Number(raw.taker_fee_percent ?? 0),
    withdrawalFeePercent: Number(raw.withdrawal_fee_percent ?? 0),
    virtualValue: asBig(raw.virtual_value),
    shareSupply: 1n,
  };
  return { id: raw.id, state };
}

export function DustPanel({ tool }: { tool: BatchTool }) {
  const { lang, t } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const reasonText = (code: string) => REASONS[code]?.[lang === 'en' ? 1 : 0] ?? code;
  const [accountText, setAccountText] = useState('');
  const [sellerId, setSellerId] = useState('');
  const [sellerName, setSellerName] = useState('');
  const [coins, setCoins] = useState<Coin[]>([]);
  const [corePrecision, setCorePrecision] = useState(5);
  const [btsFee, setBtsFee] = useState<MarketFeeSpec>({ enabled: false, makerPercent: 0, takerPercent: 0, maxFee: 0n });
  const [slippage, setSlippage] = useState('100');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState('');
  const [operations, setOperations] = useState<Operation[]>([]);
  const [notice, setNotice] = useState<[string, string] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);

  useEffect(() => {
    if (!tool.accountId) return;
    setAccountText(tool.selectedAccount?.name ?? tool.accountId);
  }, [tool.accountId, tool.selectedAccount]);

  function clearPreview() {
    setPreview('');
    setOperations([]);
    setNotice(null);
    setTxid(null);
  }

  function planOf(coin: Coin): DustPlan {
    let amount: string;
    try {
      amount = toInteger(coin.amountText, coin.precision);
    } catch {
      return { ok: false, reason: 'amount' };
    }
    if (BigInt(amount) > coin.balance) return { ok: false, reason: 'amount' };
    const slip = Number(slippage);
    return choosePoolPlan({
      sellAsset: coin.id,
      sellAmount: BigInt(amount),
      sellFee: coin.fee,
      btsFee,
      directPools: coin.directPools,
      hops: coin.hops,
      slippage: slip,
    });
  }

  async function loadBalances(source = accountText) {
    clearPreview();
    setErrors([]);
    setLoadError(null);
    if (!tool.nodeReady) {
      setLoadError(bi('公共节点还没有连上。', 'The public node is not connected yet.'));
      return;
    }
    const query = (tool.accountId ? (tool.selectedAccount?.name ?? tool.accountId) : source).trim();
    if (!query) {
      setLoadError(bi('先连接钱包，或填写要查看的账户。', 'Connect a wallet, or enter an account to preview.'));
      return;
    }
    setLoading(true);
    try {
      const found = await tool.queryNode('get_accounts', [[query], false]) as Array<{ id?: string; name?: string } | null>;
      const account = found[0];
      if (!account?.id) throw new Error(bi(`账户不存在：${query}`, `Account not found: ${query}`));
      const balances = await tool.queryNode('get_account_balances', [account.id, []]) as Array<{ amount?: unknown; asset_id?: string }>;
      const positive = balances.filter((item) => item.asset_id && item.asset_id !== CORE_ASSET_ID && asBig(item.amount) > 0n);
      const ids = [CORE_ASSET_ID, ...positive.map((item) => String(item.asset_id))];
      const assets = await tool.queryNode('get_assets', [ids, false]) as Array<RawAsset | null>;
      const byId = new Map(assets.filter((asset) => asset?.id).map((asset) => [String(asset!.id), asset!]));
      const core = byId.get(CORE_ASSET_ID);
      setCorePrecision(Number(core?.precision ?? 5));
      setBtsFee(feeOf(core ?? null));
      const coreFee = feeOf(core ?? null);
      const rows = (await mapLimit(positive, 6, async (balance) => {
        const id = String(balance.asset_id);
        const asset = byId.get(id);
        if (!asset?.symbol) return null;
        const directRaw = await tool.queryNode('get_liquidity_pools_by_both_assets', [id, CORE_ASSET_ID]) as Array<Record<string, unknown>>;
        const directPools = directRaw.map(parsePool).filter((pool): pool is QuotedPool => pool !== null);
        const hops: HopCandidate[] = [];
        const amount = asBig(balance.amount);
        const directWorks = choosePoolPlan({
          sellAsset: id, sellAmount: amount, sellFee: feeOf(asset), btsFee: coreFee,
          directPools, hops: [], slippage: 100,
        }).ok;
        if (!directWorks) {
          const nearby = await tool.queryNode('get_liquidity_pools_by_one_asset', [id, 8]) as Array<Record<string, unknown>>;
          const mids = [...new Set(nearby.flatMap((pool) => [String(pool.asset_a ?? ''), String(pool.asset_b ?? '')]))]
            .filter((assetId) => assetId && assetId !== id && assetId !== CORE_ASSET_ID)
            .slice(0, 4);
          const midAssets = mids.length ? await tool.queryNode('get_assets', [mids, false]) as Array<RawAsset | null> : [];
          const midById = new Map(midAssets.filter((item) => item?.id).map((item) => [String(item!.id), item!]));
          for (const midAsset of mids) {
            const first = nearby.map(parsePool).find((pool) => pool && (pool.state.assetA === midAsset || pool.state.assetB === midAsset));
            const secondRaw = await tool.queryNode('get_liquidity_pools_by_both_assets', [midAsset, CORE_ASSET_ID]) as Array<Record<string, unknown>>;
            const second = secondRaw.map(parsePool).find((pool): pool is QuotedPool => pool !== null);
            const mid = midById.get(midAsset);
            if (!first || !second || !mid) continue;
            hops.push({ midAsset, midFee: feeOf(mid), first, second });
          }
        }
        const precision = Number(asset.precision ?? 0);
        const row: Coin = {
          id, symbol: asset.symbol, precision, balance: amount, amountText: human(amount, precision),
          selected: false, fee: feeOf(asset), directPools, hops,
        };
        return row;
      })).filter((coin): coin is Coin => coin !== null);
      setSellerId(account.id);
      setSellerName(account.name ?? account.id);
      setCoins(rows);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }

  function updateCoin(id: string, patch: Partial<Coin>) {
    clearPreview();
    setCoins((current) => current.map((coin) => coin.id === id ? { ...coin, ...patch } : coin));
  }

  function prepare() {
    clearPreview();
    setErrors([]);
    const selected = coins.filter((coin) => coin.selected).map((coin) => ({ coin, plan: planOf(coin) }));
    if (selected.length === 0) {
      setErrors(['none']);
      return;
    }
    const blocked = selected.filter((item) => !item.plan.ok);
    if (blocked.length > 0) {
      setErrors(blocked.map((item) => item.plan.ok ? '' : item.plan.reason));
      return;
    }
    const packed = packDustPlans({ account: sellerId, plans: selected.map((item) => item.plan) });
    if (!packed.ok) {
      setErrors(packed.errors);
      return;
    }
    if (packed.operations.length === 0) {
      setErrors(['none']);
      return;
    }
    setOperations(packed.operations);
    setPreview(JSON.stringify(packed.operations, null, 2));
    let bts = 0n;
    let counted = 0;
    for (const item of selected) {
      if (!item.plan.ok) continue;
      if (counted >= packed.packed) break;
      bts += item.plan.expectedBts;
      counted += 1;
    }
    setNotice([
      `这一笔打包 ${packed.operations.length} 个流动池兑换，来自 ${packed.packed} 种币，估计大约 ${human(bts, corePrecision)} BTS。只使用 liquidity_pool_exchange。${packed.remaining > 0 ? `钱包一次最多 ${DUST_PACK} 个操作，还有 ${packed.remaining} 种留到下一次。` : ''}`,
      `This transaction packs ${packed.operations.length} pool swap(s) from ${packed.packed} coin(s), about ${human(bts, corePrecision)} BTS. Only liquidity_pool_exchange is used. ${packed.remaining > 0 ? `The wallet accepts at most ${DUST_PACK} operations at once, so ${packed.remaining} coin(s) wait for the next confirmation.` : ''}`,
    ]);
  }

  const swappable = coins.filter((coin) => planOf(coin).ok).length;

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{bi('可以换的币', 'Coins you can swap')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '连接钱包后列出账户里不是 BTS 的余额。勾选要换的币，没勾的不会动。只走流动池：优先这个币和 BTS 的直接池；没有的话再找一条两跳的流动池路径。找不到就标成不能换，不会改用订单簿。默认数量是全部可用余额。滑点 100 表示 1%。最少收到按估计值减去滑点，而且不会是 0。',
          'After you connect, this lists every non-BTS balance. Only checked coins are swapped. Swaps use liquidity pools only: a direct pool with BTS first, otherwise one two-pool path. If neither exists, the coin cannot be swapped, and the order book is not used. The amount defaults to the full balance. Slippage 100 means 1%. The minimum received is the estimate minus slippage, and it is never 0.',
        )}
      </p>
      {!tool.accountId ? (
        <label className="mt-3 block max-w-md text-sm">{bi('预览账户', 'Account to preview')}
          <input className={inputClass} value={accountText} placeholder={bi('账户名或 1.2.x', 'Name or 1.2.x')} onChange={(event) => setAccountText(event.target.value)} />
        </label>
      ) : <p className="mt-3 text-sm">{bi(`当前账户 ${tool.selectedAccount?.name ?? tool.accountId}`, `Connected account ${tool.selectedAccount?.name ?? tool.accountId}`)}</p>}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <Button type="button" variant="outline" className="h-9" disabled={loading} onClick={() => void loadBalances()}>{loading ? bi('正在查找流动池', 'Looking up pools') : bi('读取余额', 'Load balances')}</Button>
        <label className="text-sm">{bi('滑点', 'Slippage')}
          <input className={`${inputClass} w-28`} value={slippage} onChange={(event) => { setSlippage(event.target.value); clearPreview(); }} />
        </label>
      </div>
      {loadError ? <p className="mt-2 text-sm">{loadError}</p> : null}
      {sellerId ? <p className="mt-3 text-sm">{bi(`${sellerName} 有 ${coins.length} 种非 BTS 余额，其中 ${swappable} 种目前可以走池子。`, `${sellerName} has ${coins.length} non-BTS balance(s), ${swappable} of which can use a pool right now.`)}</p> : null}
      {coins.length > 0 ? (
        <div className="mt-2 flex gap-3 text-sm">
          <button type="button" className="text-primary underline" onClick={() => { clearPreview(); setCoins((current) => current.map((coin) => ({ ...coin, selected: planOf(coin).ok }))); }}>{bi('全选可换', 'Select swappable')}</button>
          <button type="button" className="underline" onClick={() => { clearPreview(); setCoins((current) => current.map((coin) => ({ ...coin, selected: false }))); }}>{bi('全不选', 'Clear')}</button>
        </div>
      ) : null}
      <ul className="mt-3 flex flex-col gap-2">
        {coins.map((coin) => {
          const plan = planOf(coin);
          const path = plan.ok ? plan.legs.map((leg) => leg.poolId).join(' → ') : '';
          return (
            <li key={coin.id} className="border px-3 py-2 text-sm">
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={coin.selected} disabled={!plan.ok} onChange={(event) => updateCoin(coin.id, { selected: event.target.checked })} />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{coin.symbol}</span>
                  <span className="text-muted-foreground"> · {human(coin.balance, coin.precision)} · {coin.id}</span>
                  {plan.ok ? (
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {plan.kind === 'direct' ? bi('直接池 ', 'Direct pool ') : bi('两跳 ', 'Two pools ')}
                      {path}
                      {bi(` · 估计 ${human(plan.expectedBts, corePrecision)} BTS`, ` · about ${human(plan.expectedBts, corePrecision)} BTS`)}
                    </span>
                  ) : <span className="mt-1 block text-xs">{reasonText(plan.reason)}</span>}
                </span>
              </label>
              {plan.ok || coin.selected ? (
                <label className="mt-2 block text-xs">{bi('换出数量', 'Amount to swap')}
                  <input className={inputClass} value={coin.amountText} onChange={(event) => updateCoin(coin.id, { amountText: event.target.value })} />
                </label>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="h-9" disabled={coins.length === 0} onClick={prepare}>{bi('生成预览', 'Build preview')}</Button>
        <Button type="button" className="h-9" disabled={operations.length === 0 || !tool.accountId || tool.accountId !== sellerId || signing} onClick={() => void (async () => {
          if (!tool.accountId || tool.accountId !== sellerId || operations.length === 0) {
            setErrors(['account']);
            return;
          }
          if (operations.some((op) => (op[1] as { account?: string }).account === PLACEHOLDER_ACCOUNT)) {
            setErrors(['account']);
            return;
          }
          setSigning(true);
          try {
            const result = await tool.signOperations(operations);
            setTxid(result.txid);
            await loadBalances();
          } catch (error) {
            setErrors([error instanceof Error ? error.message : String(error)]);
          } finally {
            setSigning(false);
          }
        })()}>{signing ? t('connecting') : bi('签名并广播', 'Sign and broadcast')}</Button>
      </div>
      {sellerId && tool.accountId !== sellerId ? <p className="mt-2 text-xs text-muted-foreground">{bi('签名要求连接的钱包就是这个账户。现在只生成预览。', 'Signing requires the connected wallet to be this account. This is only a preview.')}</p> : null}
      {notice ? <p className="mt-2 text-sm">{notice[lang === 'en' ? 1 : 0]}</p> : null}
      {errors.length > 0 ? <ul className="mt-2 list-disc pl-5 text-sm">{errors.map((error) => <li key={error}>{reasonText(error)}</li>)}</ul> : null}
      {preview ? <pre className="mt-3 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs">txid {txid}</p> : null}
    </section>
  );
}
