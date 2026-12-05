import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { DecodedBlock } from './DecodePanel.tsx';
import { formatInteger } from '../lib/amount.ts';
import type { MarketFeeSpec, PoolState } from '../lib/amm.ts';
import type { AssetBook } from '../lib/decode.ts';
import {
  CORE_ASSET_ID,
  HISTORY_PAGE,
  balancesCsv,
  estimateDirectBts,
  explainHistoryOp,
  historyCsv,
  historyParams,
  nextHistoryCursor,
  readFullAccount,
  readHistoryPage,
  type HistoryItem,
} from '../lib/explore.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

type BalanceRow = { id: string; symbol: string; precision: number; amount: bigint; bts: bigint | null; poolId: string | null };
type OrderRow = { id: string; summary: string };
type HistoryRow = HistoryItem & { summary: string };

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

function feeOf(asset: Record<string, unknown> | null): MarketFeeSpec {
  const options = (asset?.options ?? {}) as { flags?: number; market_fee_percent?: number; max_market_fee?: unknown; extensions?: { taker_fee_percent?: number } };
  const maker = Number(options.market_fee_percent ?? 0);
  return {
    enabled: (Number(options.flags ?? 0) & 1) !== 0,
    makerPercent: maker,
    takerPercent: options.extensions?.taker_fee_percent ?? maker,
    maxFee: asBig(options.max_market_fee),
  };
}

function download(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function ExplorePanel({ tool }: { tool: BatchTool }) {
  const { lang, t } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const [accountText, setAccountText] = useState('');
  const [accountId, setAccountId] = useState('');
  const [accountName, setAccountName] = useState('');
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [calls, setCalls] = useState<OrderRow[]>([]);
  const [vesting, setVesting] = useState<OrderRow[]>([]);
  const [pools, setPools] = useState<OrderRow[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [cursor, setCursor] = useState<string | null>('1.11.0');
  const [book, setBook] = useState<AssetBook>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load(source = accountText || tool.selectedAccount?.name || tool.accountId) {
    setError(null);
    if (!tool.nodeReady) {
      setError(bi('公共节点还没有连上。', 'The public node is not connected yet.'));
      return;
    }
    const key = source.trim();
    if (!key) return;
    setLoading(true);
    try {
      const found = await tool.queryNode('get_accounts', [[/^1\.2\./.test(key) ? key : key.toLowerCase()], false]) as Array<{ id?: string; name?: string } | null>;
      const account = found[0];
      if (!account?.id) throw new Error(bi(`账户不存在：${key}`, `Account not found: ${key}`));
      const full = readFullAccount(await tool.queryNode('get_full_accounts', [[account.id], false]), account.id);
      const rawBalances = Array.isArray(full?.balances) ? full.balances as Array<Record<string, unknown>> : [];
      const assetIds = [...new Set(rawBalances.map((item) => String(item.asset_type ?? item.asset_id ?? '')).filter(Boolean))];
      if (!assetIds.includes(CORE_ASSET_ID)) assetIds.unshift(CORE_ASSET_ID);
      const assets = assetIds.length ? await tool.queryNode('get_assets', [assetIds, false]) as Array<Record<string, unknown> | null> : [];
      const byId = new Map(assets.filter((asset) => asset?.id).map((asset) => [String(asset!.id), asset!]));
      const coreFee = feeOf(byId.get(CORE_ASSET_ID) ?? null);
      const nextBook: AssetBook = {};
      for (const asset of byId.values()) {
        if (typeof asset.precision === 'number') nextBook[String(asset.id)] = { precision: asset.precision, symbol: String(asset.symbol ?? '') };
      }
      const rows: BalanceRow[] = [];
      const shareRows: OrderRow[] = [];
      for (const item of rawBalances) {
        const id = String(item.asset_type ?? item.asset_id ?? '');
        const amount = asBig(item.balance ?? item.amount);
        const asset = byId.get(id);
        if (!id || !asset) continue;
        const precision = Number(asset.precision ?? 0);
        let bts: bigint | null = null;
        if (id !== CORE_ASSET_ID && amount > 0n) {
          const poolsFound = await tool.queryNode('get_liquidity_pools_by_both_assets', [id, CORE_ASSET_ID]) as Array<Record<string, unknown>>;
          const pool = poolsFound.map(readPool).find((entry) => entry !== null);
          if (pool) bts = estimateDirectBts({ pool: pool.state, sellAsset: id, sellAmount: amount, sellFee: feeOf(asset), btsFee: coreFee });
          try {
            const share = await tool.queryNode('get_liquidity_pool_by_share_asset', [id]) as Record<string, unknown> | null;
            if (share && typeof share.id === 'string') shareRows.push({ id: share.id, summary: `${String(asset.symbol)} ${human(amount, precision)}` });
          } catch {
            /* this node may not expose share-asset lookup; the balance still shows above */
          }
        }
        rows.push({ id, symbol: String(asset.symbol ?? id), precision, amount, bts, poolId: null });
      }
      setAccountId(account.id);
      setAccountName(account.name ?? account.id);
      setBalances(rows);
      setPools(shareRows);
      setBook(nextBook);
      setOrders(readOrders(full?.limit_orders, bi('限价单', 'Limit order')));
      setCalls(readOrders(full?.call_orders, bi('债仓', 'Call order')));
      setVesting(readOrders(full?.vesting_balances, bi('锁仓', 'Vesting')));
      setHistory([]);
      setCursor('1.11.0');
      await loadHistory(account.id, '1.11.0', nextBook, true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }

  async function loadHistory(id: string, start: string, assetBook: AssetBook, replace: boolean) {
    const page = readHistoryPage(await tool.queryApi('history', 'get_account_history', historyParams(id, start)));
    const fresh = start === '1.11.0' ? page : page.filter((item) => item.id !== start);
    const rows = fresh.map((item) => {
      const explained = explainHistoryOp(item.op, assetBook);
      const summary = explained?.lines[0]?.[lang === 'en' ? 1 : 0] ?? explained?.name ?? bi('无法解码', 'Could not decode');
      return { ...item, summary };
    });
    setHistory((current) => replace ? rows : [...current, ...rows]);
    setCursor(nextHistoryCursor(fresh));
  }

  async function loadHistoryMore() {
    if (!accountId || !cursor) return;
    setLoading(true);
    try {
      await loadHistory(accountId, cursor, book, false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{t('navExplore')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '只读查询任意账户。余额按资产精度显示。能找到和 BTS 的直接流动池时，用现有的兑换估算给出大约能换到的 BTS。同时列出未成交限价单、抵押债仓、流动池份额、锁仓，以及最近的操作历史。历史用 history API 的 get_account_history 翻页，并用操作解码说明每一笔。余额和历史可以导出 CSV。这里不签名。',
          'Read any account. Balances use asset precision. When a direct pool with BTS exists, the existing swap quote estimates the BTS value. Open limit orders, call orders, liquidity-pool shares, vesting balances, and recent history are listed. History pages through get_account_history and each operation is explained by the decoder. Balances and history can be exported as CSV. This page does not sign.',
        )}
      </p>
      <label className="mt-3 block max-w-md text-sm">{bi('账户', 'Account')}
        <input className={inputClass} value={accountText} spellCheck={false} placeholder={tool.selectedAccount?.name || bi('账户名或 1.2.x', 'Name or 1.2.x')} onChange={(event) => setAccountText(event.target.value)} />
      </label>
      <Button type="button" className="mt-3 h-9" disabled={loading} onClick={() => void load()}>{loading ? bi('查询中', 'Loading') : bi('查询', 'Look up')}</Button>
      {error ? <p className="mt-2 text-sm" role="alert">{error}</p> : null}
      {accountId ? <p className="mt-3 text-sm">{accountName} ({accountId})</p> : null}
      <Section title={bi('余额', 'Balances')} action={balances.length ? () => download(`${accountName || accountId}-balances.csv`, balancesCsv(balances.map((row) => ({
        symbol: row.symbol, id: row.id, amount: human(row.amount, row.precision), bts: row.bts === null ? '' : human(row.bts, 5),
      })))) : undefined} actionLabel={bi('导出 CSV', 'Export CSV')}>
        {balances.map((row) => (
          <li key={row.id} className="text-sm">{row.symbol} · {human(row.amount, row.precision)} · {row.id}{row.bts !== null ? ` · ≈ ${human(row.bts, 5)} BTS` : ''}</li>
        ))}
      </Section>
      <Section title={bi('限价单', 'Limit orders')}>{orders.map((row) => <li key={row.id} className="text-sm">{row.id} · {row.summary}</li>)}</Section>
      <Section title={bi('抵押债仓', 'Call orders')}>{calls.map((row) => <li key={row.id} className="text-sm">{row.id} · {row.summary}</li>)}</Section>
      <Section title={bi('流动池份额', 'Pool shares')}>{pools.map((row) => <li key={row.id} className="text-sm">{row.id} · {row.summary}</li>)}</Section>
      <Section title={bi('锁仓', 'Vesting')}>{vesting.map((row) => <li key={row.id} className="text-sm">{row.id} · {row.summary}</li>)}</Section>
      <Section title={bi('最近操作', 'Recent operations')} action={history.length ? () => download(`${accountName || accountId}-history.csv`, historyCsv(history.map((row) => ({ id: row.id, summary: row.summary })))) : undefined} actionLabel={bi('导出 CSV', 'Export CSV')}>
        {history.map((row) => {
          const explained = explainHistoryOp(row.op, book);
          return (
            <li key={row.id} className="text-sm">
              <p className="font-mono text-xs">{row.id}</p>
              {explained ? <DecodedBlock operation={explained} lang={lang} depth={0} /> : <p>{row.summary}</p>}
            </li>
          );
        })}
      </Section>
      {accountId && cursor ? <Button type="button" variant="outline" className="mt-3 h-9" disabled={loading} onClick={() => void loadHistoryMore()}>{bi(`再看 ${HISTORY_PAGE} 笔`, `Load ${HISTORY_PAGE} more`)}</Button> : null}
    </section>
  );
}

function Section({ title, children, action, actionLabel }: { title: string; children: ReactNode; action?: () => void; actionLabel?: string }) {
  const list = Array.isArray(children) ? children : [children];
  const empty = list.length === 0;
  return (
    <div className="mt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        {action && actionLabel ? <Button type="button" variant="outline" className="h-8" onClick={action}>{actionLabel}</Button> : null}
      </div>
      {empty ? null : <ul className="mt-2 flex flex-col gap-2">{children}</ul>}
    </div>
  );
}

function readOrders(value: unknown, label: string): OrderRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id : `${label}-${index}`;
    return { id, summary: label };
  });
}

function readPool(raw: Record<string, unknown>): { state: PoolState } | null {
  if (typeof raw.id !== 'string') return null;
  return {
    state: {
      assetA: String(raw.asset_a ?? ''),
      assetB: String(raw.asset_b ?? ''),
      balanceA: asBig(raw.balance_a),
      balanceB: asBig(raw.balance_b),
      takerFeePercent: Number(raw.taker_fee_percent ?? 0),
      withdrawalFeePercent: Number(raw.withdrawal_fee_percent ?? 0),
      virtualValue: asBig(raw.virtual_value),
      shareSupply: 1n,
    },
  };
}
