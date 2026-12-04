import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatInteger } from '../lib/amount.ts';
import {
  AMM_ERROR_TEXT,
  buildPoolCreate,
  buildPoolDelete,
  buildPoolDeposit,
  buildPoolExchange,
  buildPoolUpdate,
  buildPoolWithdraw,
  matchingDeposit,
  minAfterSlippage,
  parseHuman,
  quoteDeposit,
  quoteSwap,
  quoteWithdraw,
  type MarketFeeSpec,
  type PoolState,
} from '../lib/amm.ts';
import { useI18n } from '../i18n.tsx';
import type { Operation } from '../lib/ops.ts';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

type AssetInfo = {
  id: string;
  symbol: string;
  precision: number;
  issuer: string;
  fee: MarketFeeSpec;
  supply: bigint;
};

type ListedPool = PoolState & {
  id: string;
  shareAsset: string;
  symbols: string;
};

function asBig(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return 0n;
}

function feeOf(asset: { options?: { flags?: number; market_fee_percent?: number; max_market_fee?: unknown; extensions?: { taker_fee_percent?: number } } }): MarketFeeSpec {
  const options = asset.options ?? {};
  const maker = Number(options.market_fee_percent ?? 0);
  const taker = options.extensions?.taker_fee_percent;
  return {
    enabled: (Number(options.flags ?? 0) & 1) !== 0,
    makerPercent: maker,
    takerPercent: taker == null ? maker : Number(taker),
    maxFee: asBig(options.max_market_fee),
  };
}

function showAmount(amount: bigint, precision: number): string {
  return formatInteger(amount.toString(), precision);
}

type Estimate =
  | { kind: 'swap'; received: string; symbol: string; minimum: string }
  | { kind: 'deposit'; usedA: string; usedB: string; shares: string }
  | { kind: 'depositEmpty' }
  | { kind: 'withdraw'; amountA: string; symbolA: string; amountB: string; symbolB: string }
  | { kind: 'create'; swapped: { symbolA: string; symbolB: string } | null }
  | { kind: 'update' }
  | { kind: 'delete' };

export function AmmPanel({ tool }: { tool: BatchTool }) {
  const { lang, t } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const showError = (code: string) => AMM_ERROR_TEXT[code]?.[lang === 'en' ? 1 : 0] ?? code;
  const estimateText = (note: Estimate) => {
    if (note.kind === 'swap') return bi(`估计收到 ${note.received} ${note.symbol}，最少接受 ${note.minimum}。已计入池子吃单费和两边资产的市场费。`, `Estimated receive ${note.received} ${note.symbol}, minimum ${note.minimum}. Includes the pool taker fee and both assets' market fees.`);
    if (note.kind === 'deposit') return bi(`按当前比例，实际大约放入 ${note.usedA} 和 ${note.usedB}，得到约 ${note.shares} 份额。多出来的一边会留在池子里。`, `At the current ratio the pool takes about ${note.usedA} and ${note.usedB}, minting about ${note.shares} shares. Any extra stays in the pool.`);
    if (note.kind === 'depositEmpty') return bi('池子还是空的。第一笔添加只能由份额资产的发行者完成，份额数量取两边里较大的那个。', 'The pool is empty. Only the share-asset issuer can make the first deposit, and shares equal the larger amount.');
    if (note.kind === 'withdraw') return bi(`估计取回 ${note.amountA} ${note.symbolA} 和 ${note.amountB} ${note.symbolB}。已扣除撤出费。`, `Estimated return ${note.amountA} ${note.symbolA} and ${note.amountB} ${note.symbolB}, after the withdrawal fee.`);
    if (note.kind === 'create') {
      const base = bi('份额资产必须已经存在、供应为 0，而且发行者是当前账户。100 表示 1%，最大 10000。', 'The share asset must already exist with zero supply, and its issuer must be this account. 100 means 1%, maximum 10000.');
      if (!note.swapped) return base;
      return bi(
        `已按编号从小到大排序：${note.swapped.symbolA} 成为资产 A，${note.swapped.symbolB} 成为资产 B。${base}`,
        `Sorted by id: ${note.swapped.symbolA} is now asset A and ${note.swapped.symbolB} is now asset B. ${base}`,
      );
    }
    if (note.kind === 'update') return bi('只有份额资产的发行者能改。撤出费只能改成 0。如果池子现在的撤出费不是 0，改吃单费时必须同时把撤出费改成 0。', 'Only the share-asset issuer can update fees. The withdrawal fee can only be changed to 0. If it is not already 0, a taker-fee change must set the withdrawal fee to 0 in the same operation.');
    return bi('这是次要操作。链上只允许删除两边余额都是 0 的池子，而且账户必须是份额资产的发行者。', 'This is secondary. The chain only deletes a pool when both balances are zero, and the account must be the share-asset issuer.');
  };
  const [action, setAction] = useState<'swap' | 'deposit' | 'withdraw' | 'create' | 'update' | 'delete'>('swap');
  const [query, setQuery] = useState('1.19.2');
  const [assetQuery, setAssetQuery] = useState('BTS');
  const [pairQuery, setPairQuery] = useState('CNY');
  const [pools, setPools] = useState<ListedPool[]>([]);
  const [assets, setAssets] = useState<Record<string, AssetInfo>>({});
  const [selected, setSelected] = useState<ListedPool | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [sellSide, setSellSide] = useState<'a' | 'b'>('a');
  const [amount, setAmount] = useState('1');
  const [otherAmount, setOtherAmount] = useState('1');
  const [slippage, setSlippage] = useState('50');
  const [assetA, setAssetA] = useState('BTS');
  const [assetB, setAssetB] = useState('CNY');
  const [shareAsset, setShareAsset] = useState('');
  const [takerFee, setTakerFee] = useState('10');
  const [withdrawFee, setWithdrawFee] = useState('0');
  const [updateTakerFee, setUpdateTakerFee] = useState('');
  const [updateWithdrawFee, setUpdateWithdrawFee] = useState('');
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [preview, setPreview] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);

  async function loadAssetMap(ids: string[]): Promise<Record<string, AssetInfo>> {
    const unique = [...new Set(ids)];
    const raw = await tool.queryNode('get_assets', [unique, false]) as Array<{ id?: string; symbol?: string; precision?: number; issuer?: string; dynamic_asset_data_id?: string; options?: AssetInfo['fee'] extends MarketFeeSpec ? never : never } | null>;
    const dynamics = raw.filter((item) => item?.dynamic_asset_data_id).map((item) => item!.dynamic_asset_data_id as string);
    const objects = dynamics.length ? await tool.queryNode('get_objects', [dynamics]) as Array<{ id?: string; current_supply?: unknown } | null> : [];
    const supplyById = new Map(objects.filter(Boolean).map((item) => [String(item!.id), asBig(item!.current_supply)]));
    const next: Record<string, AssetInfo> = {};
    raw.forEach((item) => {
      if (!item?.id || !item.symbol) return;
      next[item.id] = {
        id: item.id,
        symbol: item.symbol,
        precision: Number(item.precision ?? 0),
        issuer: String(item.issuer ?? ''),
        fee: feeOf(item as never),
        supply: supplyById.get(String(item.dynamic_asset_data_id)) ?? 0n,
      };
    });
    setAssets((current) => ({ ...current, ...next }));
    return next;
  }

  function toListed(raw: Record<string, unknown>, known: Record<string, AssetInfo>): ListedPool | null {
    if (typeof raw.id !== 'string') return null;
    const assetA = String(raw.asset_a);
    const assetB = String(raw.asset_b);
    const share = String(raw.share_asset);
    return {
      id: raw.id,
      assetA,
      assetB,
      balanceA: asBig(raw.balance_a),
      balanceB: asBig(raw.balance_b),
      takerFeePercent: Number(raw.taker_fee_percent ?? 0),
      withdrawalFeePercent: Number(raw.withdrawal_fee_percent ?? 0),
      virtualValue: asBig(raw.virtual_value),
      shareSupply: known[share]?.supply ?? 0n,
      shareAsset: share,
      symbols: `${known[assetA]?.symbol ?? assetA} / ${known[assetB]?.symbol ?? assetB}`,
    };
  }

  async function showPools(rows: unknown[]) {
    const ids = rows.flatMap((row) => {
      const item = row as Record<string, unknown>;
      return [String(item.asset_a ?? ''), String(item.asset_b ?? ''), String(item.share_asset ?? '')];
    }).filter(Boolean);
    const known = await loadAssetMap(ids);
    setPools(rows.map((row) => toListed(row as Record<string, unknown>, known)).filter((item): item is ListedPool => item !== null));
  }

  async function search(kind: 'list' | 'id' | 'one' | 'pair') {
    setListError(null);
    try {
      let rows: unknown[] = [];
      if (kind === 'list') rows = await tool.queryNode('list_liquidity_pools', [20]) as unknown[];
      if (kind === 'id') rows = await tool.queryNode('get_liquidity_pools', [[query.trim()]]) as unknown[];
      if (kind === 'one' || kind === 'pair') {
        const names = kind === 'one' ? [assetQuery] : [assetQuery, pairQuery];
        const found = await tool.queryNode('get_assets', [names.map((name) => name.trim().toUpperCase()), false]) as Array<{ id?: string } | null>;
        if (found.some((item) => !item?.id)) throw new Error(bi('有资产不存在。', 'An asset was not found.'));
        const ids = found.map((item) => String(item!.id));
        rows = kind === 'one'
          ? await tool.queryNode('get_liquidity_pools_by_one_asset', [ids[0], 20]) as unknown[]
          : await tool.queryNode('get_liquidity_pools_by_both_assets', [ids[0], ids[1]]) as unknown[];
      }
      await showPools(rows.filter(Boolean));
    } catch (error) {
      setListError(error instanceof Error ? error.message : String(error));
    }
  }

  function poolState(pool: ListedPool): PoolState {
    return { ...pool, shareSupply: assets[pool.shareAsset]?.supply ?? pool.shareSupply };
  }

  function clearResult() {
    setPreview('');
    setOperation(null);
    setTxid(null);
    setErrors([]);
    setEstimate(null);
  }

  function finish(built: { ok: true; operation: Operation } | { ok: false; errors: string[] }, note: Estimate) {
    if (!built.ok) {
      setErrors(built.errors);
      setPreview('');
      setOperation(null);
      return;
    }
    setErrors([]);
    setEstimate(note);
    setPreview(JSON.stringify(built.operation, null, 2));
    setOperation(built.operation);
  }

  function prepare() {
    clearResult();
    const account = tool.accountId;
    const allow = !account;
    if (!selected && action !== 'create') {
      setErrors(['pool']);
      return;
    }
    const pool = selected;
    if (action === 'swap' && pool) {
      const state = poolState(pool);
      const sell = sellSide === 'a' ? pool.assetA : pool.assetB;
      const receive = sellSide === 'a' ? pool.assetB : pool.assetA;
      const sellInfo = assets[sell];
      const receiveInfo = assets[receive];
      const sold = parseHuman(amount, sellInfo?.precision ?? 0);
      if (!sold) { setErrors(['amount']); return; }
      try {
        const quoted = quoteSwap(state, sell, BigInt(sold), sellInfo?.fee ?? { enabled: false, makerPercent: 0, takerPercent: 0, maxFee: 0n }, receiveInfo?.fee ?? { enabled: false, makerPercent: 0, takerPercent: 0, maxFee: 0n });
        const slip = Number(slippage);
        const min = minAfterSlippage(quoted, slip);
        const built = buildPoolExchange({ account, allowPlaceholder: allow, pool: pool.id, sellAsset: sell, sellAmount: sold, receiveAsset: receive, minReceive: min.toString() });
        finish(built, {
          kind: 'swap',
          received: showAmount(quoted, receiveInfo?.precision ?? 0),
          symbol: receiveInfo?.symbol ?? receive,
          minimum: showAmount(min, receiveInfo?.precision ?? 0),
        });
      } catch (error) {
        setErrors([error instanceof Error ? error.message : 'amount']);
      }
    }
    if (action === 'deposit' && pool) {
      const infoA = assets[pool.assetA];
      const infoB = assets[pool.assetB];
      const a = parseHuman(amount, infoA?.precision ?? 0);
      const b = parseHuman(otherAmount, infoB?.precision ?? 0);
      if (!a || !b) { setErrors(['amount']); return; }
      const state = poolState(pool);
      let note: Estimate = { kind: 'depositEmpty' };
      try {
        const quoted = quoteDeposit(state, BigInt(a), BigInt(b));
        note = {
          kind: 'deposit',
          usedA: showAmount(quoted.usedA, infoA?.precision ?? 0),
          usedB: showAmount(quoted.usedB, infoB?.precision ?? 0),
          shares: showAmount(quoted.shares, assets[pool.shareAsset]?.precision ?? 0),
        };
      } catch {
        note = { kind: 'depositEmpty' };
      }
      finish(buildPoolDeposit({ account, allowPlaceholder: allow, pool: pool.id, assetA: pool.assetA, assetB: pool.assetB, amountA: a, amountB: b }), note);
    }
    if (action === 'withdraw' && pool) {
      const share = assets[pool.shareAsset];
      const shares = parseHuman(amount, share?.precision ?? 0);
      if (!shares) { setErrors(['amount']); return; }
      try {
        const quoted = quoteWithdraw(poolState(pool), BigInt(shares));
        finish(buildPoolWithdraw({ account, allowPlaceholder: allow, pool: pool.id, shareAsset: pool.shareAsset, shareAmount: shares }), {
          kind: 'withdraw',
          amountA: showAmount(quoted.amountA, assets[pool.assetA]?.precision ?? 0),
          symbolA: assets[pool.assetA]?.symbol ?? '',
          amountB: showAmount(quoted.amountB, assets[pool.assetB]?.precision ?? 0),
          symbolB: assets[pool.assetB]?.symbol ?? '',
        });
      } catch (error) {
        setErrors([error instanceof Error ? error.message : 'shares']);
      }
    }
    if (action === 'create') {
      void (async () => {
        try {
          const found = await tool.queryNode('get_assets', [[assetA.trim().toUpperCase(), assetB.trim().toUpperCase(), shareAsset.trim().toUpperCase()], false]) as Array<{ id?: string; symbol?: string } | null>;
          if (found.some((item) => !item?.id)) { setErrors(['asset']); return; }
          const [idA, idB, idShare] = found.map((item) => String(item!.id));
          const symbolOf = new Map(found.filter((item) => item?.id).map((item) => [String(item!.id), item!.symbol ?? String(item!.id)]));
          const built = buildPoolCreate({
            account, allowPlaceholder: allow, assetA: idA, assetB: idB, shareAsset: idShare,
            takerFeePercent: Number(takerFee), withdrawalFeePercent: Number(withdrawFee),
          });
          const ordered = built.ok ? built.operation[1] as { asset_a: string; asset_b: string } : null;
          finish(built, {
            kind: 'create',
            swapped: built.ok && built.swapped && ordered
              ? { symbolA: symbolOf.get(ordered.asset_a) ?? ordered.asset_a, symbolB: symbolOf.get(ordered.asset_b) ?? ordered.asset_b }
              : null,
          });
        } catch (error) {
          setErrors([error instanceof Error ? error.message : 'asset']);
        }
      })();
    }
    if (action === 'update' && pool) {
      const taker = updateTakerFee.trim() === '' ? null : Number(updateTakerFee);
      const withdrawal = updateWithdrawFee.trim() === '' ? null : Number(updateWithdrawFee);
      finish(buildPoolUpdate({
        account, allowPlaceholder: allow, pool: pool.id,
        takerFeePercent: taker, withdrawalFeePercent: withdrawal,
        currentWithdrawalFeePercent: pool.withdrawalFeePercent,
      }), { kind: 'update' });
    }
    if (action === 'delete' && pool) {
      finish(buildPoolDelete({ account, allowPlaceholder: allow, pool: pool.id, empty: pool.balanceA === 0n && pool.balanceB === 0n }), { kind: 'delete' });
    }
  }

  function fillOther(from: 'a' | 'b') {
    if (!selected || selected.balanceA <= 0n || selected.balanceB <= 0n) return;
    const info = assets[from === 'a' ? selected.assetA : selected.assetB];
    const other = assets[from === 'a' ? selected.assetB : selected.assetA];
    const parsed = parseHuman(from === 'a' ? amount : otherAmount, info?.precision ?? 0);
    if (!parsed) return;
    const matched = matchingDeposit(BigInt(parsed), from === 'a' ? selected.balanceA : selected.balanceB, from === 'a' ? selected.balanceB : selected.balanceA);
    const text = showAmount(matched, other?.precision ?? 0);
    if (from === 'a') setOtherAmount(text);
    else setAmount(text);
  }

  const actions = [
    ['swap', bi('兑换', 'Swap')],
    ['deposit', bi('添加', 'Add')],
    ['withdraw', bi('撤出', 'Remove')],
    ['create', bi('创建', 'Create')],
    ['update', bi('改费率', 'Update fee')],
    ['delete', bi('删除', 'Delete')],
  ] as const;

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{bi('可以自定义的项目', 'What you can customize')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '可以查找池子、兑换、按比例添加或撤出流动性、创建池子，以及由份额资产发行者修改费率或删除空池。吃单费和撤出费的单位都是百分之一的百分之一，100 表示 1%，最大 10000。预览不需要钱包；签名使用当前连接的账户。',
          'Find a pool, swap, add or remove liquidity, create a pool, or let the share-asset issuer update fees or delete an empty pool. Taker and withdrawal fees are hundredths of a percent: 100 means 1%, maximum 10000. Preview does not need a wallet; signing uses the connected account.',
        )}
      </p>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <label className="text-sm">{bi('池子编号', 'Pool id')}
          <input className={inputClass} value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <div className="flex items-end gap-2">
          <Button type="button" variant="outline" className="h-9" onClick={() => void search('id')}>{bi('按编号', 'By id')}</Button>
          <Button type="button" variant="outline" className="h-9" onClick={() => void search('list')}>{bi('列出池子', 'List pools')}</Button>
        </div>
        <label className="text-sm">{bi('资产', 'Asset')}
          <input className={inputClass} value={assetQuery} onChange={(event) => setAssetQuery(event.target.value)} />
        </label>
        <label className="text-sm">{bi('另一边，可留空', 'Other side, optional')}
          <input className={inputClass} value={pairQuery} onChange={(event) => setPairQuery(event.target.value)} />
        </label>
      </div>
      <div className="mt-2 flex gap-2">
        <Button type="button" variant="outline" className="h-9" onClick={() => void search('one')}>{bi('按一个资产', 'By one asset')}</Button>
        <Button type="button" variant="outline" className="h-9" onClick={() => void search('pair')}>{bi('按交易对', 'By pair')}</Button>
      </div>
      {listError ? <p className="mt-2 text-sm">{listError}</p> : null}
      <ul className="mt-3 flex flex-col gap-2">
        {pools.map((pool) => (
          <li key={pool.id}>
            <button type="button" className={`w-full border px-3 py-2 text-left text-sm ${selected?.id === pool.id ? 'border-primary' : ''}`} onClick={() => { setSelected(pool); clearResult(); }}>
              <span className="font-medium">{pool.id}</span> {pool.symbols}
              <span className="mt-1 block text-xs text-muted-foreground">
                {bi('份额', 'Share')} {assets[pool.shareAsset]?.symbol ?? pool.shareAsset}
                {' · '}{bi('余额', 'Balances')} {showAmount(pool.balanceA, assets[pool.assetA]?.precision ?? 0)} / {showAmount(pool.balanceB, assets[pool.assetB]?.precision ?? 0)}
                {' · '}{bi('吃单费', 'Taker')} {pool.takerFeePercent} · {bi('撤出费', 'Withdrawal')} {pool.withdrawalFeePercent}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        {actions.map(([key, label]) => (
          <button key={key} type="button" className={action === key ? 'font-medium text-primary underline' : ''} aria-pressed={action === key} onClick={() => { setAction(key); clearResult(); }}>{label}</button>
        ))}
      </div>

      {action === 'swap' ? (
        <div className="mt-3">
          <p className="text-xs text-muted-foreground">{bi('选择卖出池子的哪一边，并设置滑点。100 表示允许少收 1%。最少收到会按估计值减去滑点。', 'Choose which side to sell and set slippage. 100 means you accept 1% less. The minimum received is the estimate minus slippage.')}</p>
          <div className="mt-2 flex gap-3 text-sm">
            <label><input type="radio" checked={sellSide === 'a'} onChange={() => setSellSide('a')} /> {selected ? (assets[selected.assetA]?.symbol ?? 'A') : 'A'}</label>
            <label><input type="radio" checked={sellSide === 'b'} onChange={() => setSellSide('b')} /> {selected ? (assets[selected.assetB]?.symbol ?? 'B') : 'B'}</label>
          </div>
          <label className="mt-2 block text-sm">{bi('卖出数量', 'Amount to sell')}<input className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
          <label className="mt-2 block text-sm">{bi('滑点', 'Slippage')}<input className={inputClass} value={slippage} onChange={(event) => setSlippage(event.target.value)} /></label>
        </div>
      ) : null}
      {action === 'deposit' ? (
        <div className="mt-3">
          <p className="text-xs text-muted-foreground">{bi('池子已有余额时，可以按当前比例填另一边。两边不平衡时，较少的一边决定得到多少份额。', 'If the pool already has balances, fill the other side from the current ratio. If the amounts are unbalanced, the smaller side decides the shares.')}</p>
          <label className="mt-2 block text-sm">{selected ? (assets[selected.assetA]?.symbol ?? 'A') : 'A'}<input className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
          <Button type="button" variant="ghost" className="mt-1 h-8" onClick={() => fillOther('a')}>{bi('按比例填另一边', 'Fill the other side')}</Button>
          <label className="mt-2 block text-sm">{selected ? (assets[selected.assetB]?.symbol ?? 'B') : 'B'}<input className={inputClass} value={otherAmount} onChange={(event) => setOtherAmount(event.target.value)} /></label>
        </div>
      ) : null}
      {action === 'withdraw' ? (
        <label className="mt-3 block text-sm">{bi('份额数量', 'Share amount')}
          <span className="mt-0.5 block text-xs text-muted-foreground">{bi('撤出费从两边按比例扣除。一次撤出全部份额时不收撤出费。', 'The withdrawal fee is taken from both sides. Withdrawing the entire supply pays no withdrawal fee.')}</span>
          <input className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} />
        </label>
      ) : null}
      {action === 'create' ? (
        <div className="mt-3 grid gap-2">
          <p className="text-xs text-muted-foreground">{bi('资产 A、资产 B 和份额资产都可以自定义。份额资产必须已经存在，当前供应必须是 0，签名账户必须是它的发行者，它不能是市场发行资产，也不能已经绑定到另一个池子。两个费率都是 100 = 1%，最大 10000。链上要求资产 A 的编号小于资产 B；填反时预览会按编号排序并说明。', 'Asset A, asset B, and the share asset are customizable. The share asset must already exist, its current supply must be 0, the signing account must be its issuer, it cannot be a market-issued asset, and it cannot already be bound to another pool. Both fees use 100 = 1%, maximum 10000. The chain requires asset A’s id to be lower than asset B’s; if they are reversed, the preview sorts them and says so.')}</p>
          <label className="text-sm">{bi('资产 A', 'Asset A')}<input className={inputClass} value={assetA} onChange={(event) => setAssetA(event.target.value)} /></label>
          <label className="text-sm">{bi('资产 B', 'Asset B')}<input className={inputClass} value={assetB} onChange={(event) => setAssetB(event.target.value)} /></label>
          <label className="text-sm">{bi('份额资产', 'Share asset')}<input className={inputClass} value={shareAsset} onChange={(event) => setShareAsset(event.target.value)} /></label>
          <label className="text-sm">{bi('吃单费', 'Taker fee')}<input className={inputClass} value={takerFee} onChange={(event) => setTakerFee(event.target.value)} /></label>
          <label className="text-sm">{bi('撤出费', 'Withdrawal fee')}<input className={inputClass} value={withdrawFee} onChange={(event) => setWithdrawFee(event.target.value)} /></label>
        </div>
      ) : null}
      {action === 'update' ? (
        <div className="mt-3 grid gap-2">
          <p className="text-xs text-muted-foreground">{bi('留空表示不改那一项，空白不会写进操作。撤出费只能改成 0。只有当前撤出费已经是 0，或者这次同时把撤出费设为 0 时，才能修改吃单费。', 'Leave a field blank to leave it unchanged; a blank field is omitted. The withdrawal fee can only be set to 0. The taker fee can be changed only when the current withdrawal fee is 0, or when this update also sets the withdrawal fee to 0.')}</p>
          <label className="text-sm">{bi('新的吃单费', 'New taker fee')}<input className={inputClass} value={updateTakerFee} onChange={(event) => setUpdateTakerFee(event.target.value)} placeholder={bi('留空则不改', 'Blank leaves it unchanged')} /></label>
          <label className="text-sm">{bi('撤出费，只能填 0', 'Withdrawal fee, only 0')}<input className={inputClass} value={updateWithdrawFee} onChange={(event) => setUpdateWithdrawFee(event.target.value)} placeholder={bi('留空则不改', 'Blank leaves it unchanged')} /></label>
        </div>
      ) : null}
      {action === 'delete' ? <p className="mt-3 text-xs text-muted-foreground">{bi('删除是次要操作，只适用于空池，并且要由份额资产发行者签名。', 'Delete is secondary. It applies only to an empty pool and must be signed by the share-asset issuer.')}</p> : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="h-9" onClick={prepare}>{bi('生成预览', 'Build preview')}</Button>
        <Button type="button" className="h-9" disabled={!operation || !tool.accountId || signing} onClick={() => void (async () => {
          if (!operation || !tool.accountId) return;
          const body = operation[1] as { account?: string };
          if (!tool.accountId || body.account === '1.2.x') {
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
        })()}>{signing ? t('connecting') : bi('签名并广播', 'Sign and broadcast')}</Button>
      </div>
      {!tool.accountId ? <p className="mt-2 text-xs text-muted-foreground">{bi('未连接时预览里的账户是 1.2.x。签名会使用连接后的账户，请重新生成预览。', 'Without a wallet the preview account is 1.2.x. Signing uses the connected account, so build the preview again after connecting.')}</p> : null}
      {estimate ? <p className="mt-2 text-sm">{estimateText(estimate)}</p> : null}
      {errors.length > 0 ? <ul className="mt-2 list-disc pl-5 text-sm">{errors.map((error) => <li key={error}>{showError(error)}</li>)}</ul> : null}
      {preview ? <pre className="mt-3 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs">txid {txid}</p> : null}
    </section>
  );
}
