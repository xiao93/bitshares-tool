import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatInteger, toInteger } from '../lib/amount.ts';
import type { MarketFeeSpec, PoolState } from '../lib/amm.ts';
import {
  CORE_ASSET_ID,
  DUST_PACK,
  choosePoolPlan,
  liquidityPoolExchangeFee,
  packDustPlans,
  routeCoreFee,
  sortDustByBtsValue,
  wrapDustProposal,
  type DustPlan,
  type HopCandidate,
  type QuotedPool,
} from '../lib/dust.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput, formatExpiration } from '../lib/expiration.ts';
import { PLACEHOLDER_ACCOUNT, type Operation } from '../lib/ops.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

const EXPIRATION_PRESETS = [
  { hours: 1, key: 'hour1' },
  { hours: 6, key: 'hour6' },
  { hours: 24, key: 'hour24' },
  { hours: 72, key: 'day3' },
  { hours: 168, key: 'day7' },
] as const;

function localDateTimeValue(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

const REASONS: Record<string, [string, string]> = {
  no_pool: ['没有只经过流动池就能换成 BTS 的路径。不会改走订单簿。', 'No liquidity-pool path to BTS. The order book is not used.'],
  zero_out: ['按这个数量和滑点，最少收到会是 0，链上会拒绝。', 'With this amount and slippage the minimum received would be 0, which the chain rejects.'],
  amount: ['数量要大于 0，并且不能超过余额。', 'The amount must be greater than 0 and no more than the balance.'],
  slippage: ['滑点必须是 0 到 10000 的整数，100 表示 1%。', 'Slippage must be an integer from 0 to 10000, where 100 means 1%.'],
  none: ['先勾选要换的币。', 'Select at least one coin.'],
  account: ['请连接钱包后再签名。直接兑换必须是持有这些币的账户；提案的手续费可以由当前连接的账户支付。', 'Connect a wallet before signing. A direct swap must be signed by the account that holds the coins. A proposal fee can be paid by the connected account.'],
  pack: [`一次最多包进 ${DUST_PACK} 笔流动池兑换。`, `One pack can hold at most ${DUST_PACK} pool swaps.`],
  not_pool: ['提案里只能有流动池兑换。', 'A proposal here can only contain pool swaps.'],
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
  const { lang, t, msg } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const reasonText = (code: string) => REASONS[code]?.[lang === 'en' ? 1 : 0] ?? code;
  const [accountText, setAccountText] = useState('');
  const [sellerId, setSellerId] = useState('');
  const [sellerName, setSellerName] = useState('');
  const [coins, setCoins] = useState<Coin[]>([]);
  const [corePrecision, setCorePrecision] = useState(5);
  const [btsFee, setBtsFee] = useState<MarketFeeSpec>({ enabled: false, makerPercent: 0, takerPercent: 0, maxFee: 0n });
  const [exchangeFee, setExchangeFee] = useState<bigint | null>(null);
  const [slippage, setSlippage] = useState('100');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState('');
  const [previewKind, setPreviewKind] = useState<'direct' | 'proposal' | null>(null);
  const [operations, setOperations] = useState<Operation[]>([]);
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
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
    setPreviewKind(null);
    setOperations([]);
    setNotice(null);
    setTxid(null);
  }

  function chosenExpiration(): { value: string | null; error: string | null } {
    if (expirationChoice === 'custom') {
      if (!customExpiration) return { value: null, error: '请选择提议到期时间' };
      const value = expirationFromLocalInput(customExpiration);
      if (!value) return { value: null, error: '到期时间无效' };
      return { value, error: expirationError(value) };
    }
    const value = expirationFromHours(expirationChoice);
    return { value, error: expirationError(value) };
  }

  function worthSwapping(coin: Coin): boolean {
    const plan = planOf(coin);
    if (!plan.ok || exchangeFee === null) return plan.ok;
    return plan.expectedBts >= routeCoreFee(plan.legs.length, exchangeFee);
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
      const globals = await tool.queryNode('get_global_properties', []);
      setExchangeFee(liquidityPoolExchangeFee(globals));
      const rows = (await mapLimit(positive, 4, async (balance) => {
        const id = String(balance.asset_id);
        const asset = byId.get(id);
        if (!asset?.symbol) return null;
        const directRaw = await tool.queryNode('get_liquidity_pools_by_both_assets', [id, CORE_ASSET_ID]) as Array<Record<string, unknown>>;
        const directPools = directRaw.map(parsePool).filter((pool): pool is QuotedPool => pool !== null);
        const hops: HopCandidate[] = [];
        const nearby = await tool.queryNode('get_liquidity_pools_by_one_asset', [id, 50]) as Array<Record<string, unknown>>;
        const nearbyPools = nearby.map(parsePool).filter((pool): pool is QuotedPool => pool !== null);
        const mids = [...new Set(nearbyPools.flatMap((pool) => [pool.state.assetA, pool.state.assetB]))]
          .filter((assetId) => assetId && assetId !== id && assetId !== CORE_ASSET_ID)
          .slice(0, 12);
        const midAssets = mids.length ? await tool.queryNode('get_assets', [mids, false]) as Array<RawAsset | null> : [];
        const midById = new Map(midAssets.filter((item) => item?.id).map((item) => [String(item!.id), item!]));
        for (const midAsset of mids) {
          const firstPools = nearbyPools.filter((pool) => pool.state.assetA === midAsset || pool.state.assetB === midAsset);
          const secondRaw = await tool.queryNode('get_liquidity_pools_by_both_assets', [midAsset, CORE_ASSET_ID]) as Array<Record<string, unknown>>;
          const secondPools = secondRaw.map(parsePool).filter((pool): pool is QuotedPool => pool !== null);
          const mid = midById.get(midAsset);
          if (firstPools.length === 0 || secondPools.length === 0 || !mid) continue;
          hops.push({ midAsset, midFee: feeOf(mid), firstPools, secondPools });
        }
        const amount = asBig(balance.amount);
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
    setPreviewKind('direct');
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
      `这一笔打包 ${packed.operations.length} 个流动池兑换，来自 ${packed.packed} 种币，估计大约 ${human(bts, corePrecision)} BTS。只使用 liquidity_pool_exchange。${packed.remaining > 0 ? `这一页一次最多 ${DUST_PACK} 笔，还有 ${packed.remaining} 种留到下一次。` : ''}`,
      `This transaction packs ${packed.operations.length} pool swap(s) from ${packed.packed} coin(s), about ${human(bts, corePrecision)} BTS. Only liquidity_pool_exchange is used. ${packed.remaining > 0 ? `This page packs at most ${DUST_PACK} operations, so ${packed.remaining} coin(s) wait for the next confirmation.` : ''}`,
    ]);
  }

  function selectedPlans(): { ok: true; packed: Extract<ReturnType<typeof packDustPlans>, { ok: true }> } | { ok: false; error: string } {
    const selected = coins.filter((coin) => coin.selected).map((coin) => ({ coin, plan: planOf(coin) }));
    if (selected.length === 0) return { ok: false, error: 'none' };
    const blocked = selected.find((item) => !item.plan.ok);
    if (blocked && !blocked.plan.ok) return { ok: false, error: blocked.plan.reason };
    const packed = packDustPlans({ account: sellerId, plans: selected.map((item) => item.plan) });
    if (!packed.ok) return { ok: false, error: packed.errors[0] ?? 'none' };
    if (packed.operations.length === 0) return { ok: false, error: 'none' };
    return { ok: true, packed };
  }

  function prepareProposal() {
    clearPreview();
    setErrors([]);
    const expiration = chosenExpiration();
    if (!expiration.value || expiration.error) {
      setErrors([expiration.error ?? '到期时间无效']);
      return null;
    }
    const ready = selectedPlans();
    if (!ready.ok) {
      setErrors([ready.error]);
      return null;
    }
    const proposal = wrapDustProposal({
      feePayer: tool.accountId ?? '',
      allowPlaceholder: !tool.accountId,
      expiration: expiration.value,
      operations: ready.packed.operations,
    });
    if (!proposal.ok) {
      setErrors(proposal.errors);
      return null;
    }
    setPreviewKind('proposal');
    setOperations([proposal.operation]);
    setPreview(JSON.stringify(proposal.operation, null, 2));
    const payer = String((proposal.operation[1] as { fee_paying_account?: string }).fee_paying_account ?? '');
    setNotice([
      `提案手续费由 ${payer} 支付，到期 ${expiration.value} UTC。里面 ${ready.packed.operations.length} 笔兑换仍从 ${sellerName || sellerId} 卖出。${payer !== sellerId ? '持有这些币的账户批准后才会执行。' : ''}${ready.packed.remaining > 0 ? `还有 ${ready.packed.remaining} 种留到下一次提案。` : ''}`,
      `Proposal fee payer ${payer}, expires ${expiration.value} UTC. The ${ready.packed.operations.length} swap(s) still sell from ${sellerName || sellerId}. ${payer !== sellerId ? 'They run only after the holder approves. ' : ''}${ready.packed.remaining > 0 ? `${ready.packed.remaining} coin(s) wait for the next proposal.` : ''}`,
    ]);
    return proposal.operation;
  }

  const swappable = coins.filter((coin) => planOf(coin).ok).length;
  const expirationNow = chosenExpiration();
  const expirationLocal = expirationNow.value ? formatExpiration(expirationNow.value).local : '';
  const minExpiration = localDateTimeValue(new Date(Date.now() + 30 * 60 * 1000));
  const maxExpiration = localDateTimeValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{bi('可以换的币', 'Coins you can swap')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '连接钱包后列出账户里不是 BTS 的余额，按估计能换到的 BTS 从多到少排。没有路径或估不出来的排在后面。只走流动池，最多两跳，每一跳比较全部池子，选到手最多的。直接换成 BTS 时，滑点只打在最少收到上。两跳把滑点拆成两段，最坏情况仍不超过你设的滑点；第二跳只卖出第一跳保证能拿到的中间币。第一跳如果高于这个最少数量，多出来的中间币会留在账户里。估计到手低于这笔兑换的链上手续费时标成不划算，默认不选。',
          'After you connect, this lists every non-BTS balance, largest estimated BTS value first. Coins with no route follow. Swaps use liquidity pools only, at most two hops, and every pool on a hop is compared so the route with the most BTS is kept. A direct swap applies slippage once, to the minimum received. A two-hop route splits that slippage across both legs so the worst case still stays within the slippage you set, and the second hop sells only the intermediate amount the first hop guarantees. If the first hop fills above that minimum, the extra intermediate asset stays in the account. A coin whose estimate is below the chain fee is marked not worth swapping and stays unchecked.',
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
          <button type="button" className="text-primary underline" onClick={() => { clearPreview(); setCoins((current) => current.map((coin) => ({ ...coin, selected: worthSwapping(coin) }))); }}>{bi('全选划算的', 'Select worthwhile')}</button>
          <button type="button" className="underline" onClick={() => { clearPreview(); setCoins((current) => current.map((coin) => ({ ...coin, selected: false }))); }}>{bi('全不选', 'Clear')}</button>
        </div>
      ) : null}
      <ul className="mt-3 flex flex-col gap-2">
        {sortDustByBtsValue(coins.map((coin) => {
          const plan = planOf(coin);
          return { coin, plan, id: coin.id, symbol: coin.symbol, expectedBts: plan.ok ? plan.expectedBts : null };
        })).map(({ coin, plan }) => {
          const fee = plan.ok && exchangeFee !== null ? routeCoreFee(plan.legs.length, exchangeFee) : null;
          const uneconomic = Boolean(plan.ok && fee !== null && plan.expectedBts < fee);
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
                      {plan.kind === 'hop' ? bi(` · 保底 ${human(plan.minBts, corePrecision)} BTS。第一跳如果高于最少收到，中间币可能留下一点。`, ` · guaranteed ${human(plan.minBts, corePrecision)} BTS. If the first hop fills above its minimum, a little of the intermediate asset can remain.`) : ''}
                      {fee !== null ? bi(` · 手续费 ${human(fee, corePrecision)} BTS · 净 ${human(plan.expectedBts - fee, corePrecision)} BTS`, ` · fee ${human(fee, corePrecision)} BTS · net ${human(plan.expectedBts - fee, corePrecision)} BTS`) : ''}
                      {uneconomic ? bi(' · 不划算', ' · not worth the fee') : ''}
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
        <Button type="button" className="h-9" disabled={previewKind !== 'direct' || operations.length === 0 || !tool.accountId || tool.accountId !== sellerId || signing} onClick={() => void (async () => {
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
      <div className="mt-6">
        <h3 className="text-sm font-medium">{t('proposal')}</h3>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {bi(
            `把这一包流动池兑换放进 proposal_create。到期至少 30 分钟、最长 30 天。提案手续费由当前连接的钱包支付；没连接时预览写成 1.2.x。里面的兑换账户仍是持有这些币的账户。直接签名必须由持有人自己完成。提案可以由另一个账户发起，持有人批准后才会兑换。两跳的两笔操作留在同一个提案里。直接签名和提案都最多 ${DUST_PACK} 笔。`,
            `Wrap this pack of pool swaps in proposal_create. Expiration is at least 30 minutes and at most 30 days ahead. The connected wallet pays the proposal fee; without a wallet the preview uses 1.2.x. The swaps inside still belong to the account that holds the coins. Direct signing must be done by that holder. A different account may create the proposal, and the swaps run only after the holder approves. A two-pool hop stays in the same proposal. Direct signing and proposals both hold at most ${DUST_PACK} swaps.`,
          )}
        </p>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('duration')}>
          {EXPIRATION_PRESETS.map((preset) => (
            <Button key={preset.hours} type="button" variant={expirationChoice === preset.hours ? 'default' : 'outline'} className="h-8" aria-pressed={expirationChoice === preset.hours} onClick={() => setExpirationChoice(preset.hours)}>
              {t(preset.key)}
            </Button>
          ))}
          <Button type="button" variant={expirationChoice === 'custom' ? 'default' : 'outline'} className="h-8" aria-pressed={expirationChoice === 'custom'} onClick={() => setExpirationChoice('custom')}>{t('custom')}</Button>
        </div>
        {expirationChoice === 'custom' ? (
          <input type="datetime-local" className="mt-2 h-9 max-w-xs border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" min={minExpiration} max={maxExpiration} value={customExpiration} onChange={(event) => setCustomExpiration(event.target.value)} />
        ) : null}
        {expirationNow.error ? <p className="mt-1 text-xs">{msg(expirationNow.error)}</p> : (
          expirationLocal ? <p className="mt-1 text-xs text-muted-foreground">{t('expires', { time: expirationLocal })}</p> : null
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="h-9" disabled={coins.length === 0} onClick={prepareProposal}>{bi('生成预览', 'Build preview')}</Button>
          <Button type="button" variant="secondary" className="h-9" disabled={signing || previewKind !== 'proposal' || !preview || !tool.accountId} onClick={() => void (async () => {
            if (!tool.accountId) {
              setErrors(['account']);
              return;
            }
            const operation = prepareProposal();
            if (!operation) return;
            const payer = (operation[1] as { fee_paying_account?: string }).fee_paying_account;
            if (payer === PLACEHOLDER_ACCOUNT) {
              setErrors(['account']);
              return;
            }
            setSigning(true);
            try {
              const result = await tool.signOperations([operation]);
              setTxid(result.txid);
            } catch (error) {
              setErrors([error instanceof Error ? error.message : String(error)]);
            } finally {
              setSigning(false);
            }
          })()}>{signing ? t('connecting') : t('signProposal')}</Button>
        </div>
      </div>
      {sellerId && tool.accountId !== sellerId ? <p className="mt-2 text-xs text-muted-foreground">{bi('直接签名要求连接的钱包就是持有这些币的账户。提案可以由当前连接的账户发起，持有人批准后才会兑换。', 'Direct signing requires the connected wallet to be the holder. A proposal can be created by the connected account, and the swaps run only after the holder approves.')}</p> : null}
      {notice ? <p className="mt-2 text-sm">{notice[lang === 'en' ? 1 : 0]}</p> : null}
      {errors.length > 0 ? <ul className="mt-2 list-disc pl-5 text-sm">{errors.map((error) => <li key={error}>{REASONS[error] ? reasonText(error) : msg(error)}</li>)}</ul> : null}
      {preview ? <pre className="mt-3 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs">txid {txid}</p> : null}
    </section>
  );
}
