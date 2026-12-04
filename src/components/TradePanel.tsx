import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatInteger } from '../lib/amount.ts';
import { expirationFromHours, expirationFromLocalInput } from '../lib/expiration.ts';
import { PLACEHOLDER_ACCOUNT, type Operation } from '../lib/ops.ts';
import {
  TRADE_ERROR_TEXT,
  buildLimitOrderCancel,
  buildLimitOrderCreate,
  buildLimitOrderUpdate,
  humanPrice,
  minReceiveForPrice,
  orderExpirationError,
  parseOrderAmount,
} from '../lib/trade.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

const PRESETS = [
  { hours: 1, zh: '1 小时', en: '1 hour' },
  { hours: 24, zh: '24 小时', en: '24 hours' },
  { hours: 24 * 7, zh: '7 天', en: '7 days' },
  { hours: 24 * 30, zh: '30 天', en: '30 days' },
] as const;

type AssetInfo = { id: string; symbol: string; precision: number };
type BookLevel = { price: string; base: string; quote: string; id: string; owner: string };
type OpenOrder = {
  id: string;
  forSale: bigint;
  sellAsset: string;
  receiveAsset: string;
  priceBase: bigint;
  priceQuote: bigint;
  expiration: string;
};
type Notice =
  | { kind: 'create'; sell: string; receive: string; minimum: string; expiration: string; fillOrKill: boolean }
  | { kind: 'cancel'; order: string }
  | { kind: 'update'; order: string; detail: string };

function asBig(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return 0n;
}

function localDateTimeValue(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

export function TradePanel({ tool }: { tool: BatchTool }) {
  const { lang, t } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const showError = (code: string) => TRADE_ERROR_TEXT[code]?.[lang === 'en' ? 1 : 0] ?? code;
  const [baseText, setBaseText] = useState('BTS');
  const [quoteText, setQuoteText] = useState('CNY');
  const [base, setBase] = useState<AssetInfo | null>(null);
  const [quote, setQuote] = useState<AssetInfo | null>(null);
  const [bids, setBids] = useState<BookLevel[]>([]);
  const [asks, setAsks] = useState<BookLevel[]>([]);
  const [bookError, setBookError] = useState<string | null>(null);
  const [sellBase, setSellBase] = useState(true);
  const [amount, setAmount] = useState('1');
  const [price, setPrice] = useState('0.07');
  const [fillOrKill, setFillOrKill] = useState(false);
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [orders, setOrders] = useState<OpenOrder[]>([]);
  const [assetNames, setAssetNames] = useState<Record<string, AssetInfo>>({});
  const [orderError, setOrderError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [updatePrice, setUpdatePrice] = useState('');
  const [updateDelta, setUpdateDelta] = useState('');
  const [updateExpiration, setUpdateExpiration] = useState<'keep' | number | 'custom'>('keep');
  const [updateCustom, setUpdateCustom] = useState('');
  const [preview, setPreview] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);

  function clearPreview() {
    setPreview('');
    setOperation(null);
    setNotice(null);
    setTxid(null);
  }

  function expirationValue(choice: number | 'custom' | 'keep', custom: string): { value: string | null; error: string | null } {
    if (choice === 'keep') return { value: null, error: null };
    const value = choice === 'custom' ? expirationFromLocalInput(custom) : expirationFromHours(choice);
    if (!value) return { value: null, error: 'expiration' };
    return { value, error: orderExpirationError(value) };
  }

  async function resolveAsset(text: string): Promise<AssetInfo> {
    const key = /^1\.3\./.test(text.trim()) ? text.trim() : text.trim().toUpperCase();
    const found = await tool.queryNode('get_assets', [[key], false]) as Array<{ id?: string; symbol?: string; precision?: number } | null>;
    const asset = found[0];
    if (!asset?.id || !asset.symbol) throw new Error(bi(`资产不存在：${text.trim() || '空'}`, `Asset not found: ${text.trim() || 'empty'}`));
    return { id: asset.id, symbol: asset.symbol, precision: Number(asset.precision ?? 0) };
  }

  async function loadBook() {
    setBookError(null);
    clearPreview();
    if (!tool.nodeReady) {
      setBookError(showError('node'));
      return;
    }
    try {
      const [nextBase, nextQuote] = await Promise.all([resolveAsset(baseText), resolveAsset(quoteText)]);
      if (nextBase.id === nextQuote.id) {
        setBookError(showError('same_asset'));
        return;
      }
      const book = await tool.queryNode('get_order_book', [nextBase.symbol, nextQuote.symbol, 20]) as {
        bids?: Array<Record<string, unknown>>;
        asks?: Array<Record<string, unknown>>;
      };
      const level = (row: Record<string, unknown>): BookLevel => ({
        price: String(row.price ?? ''),
        base: String(row.base ?? ''),
        quote: String(row.quote ?? ''),
        id: String(row.id ?? ''),
        owner: String(row.owner_name ?? row.owner_id ?? ''),
      });
      setBase(nextBase);
      setQuote(nextQuote);
      setAssetNames((current) => ({ ...current, [nextBase.id]: nextBase, [nextQuote.id]: nextQuote }));
      setBids((book.bids ?? []).map(level));
      setAsks((book.asks ?? []).map(level));
    } catch (error) {
      setBookError(error instanceof Error ? error.message : String(error));
    }
  }

  async function loadOrders() {
    setOrderError(null);
    if (!tool.accountId) {
      setOrders([]);
      setOrderError(bi('连接钱包后可以查看、撤销或修改自己的限价单。', 'Connect a wallet to see, cancel, or update your limit orders.'));
      return;
    }
    if (!tool.nodeReady) {
      setOrderError(showError('node'));
      return;
    }
    try {
      const result = await tool.queryNode('get_full_accounts', [[tool.accountId], false]);
      const body = accountBody(result, tool.accountId);
      const raw = Array.isArray(body?.limit_orders) ? body.limit_orders as Array<Record<string, unknown>> : [];
      const parsed = raw.map(readOrder).filter((order): order is OpenOrder => order !== null);
      const ids = [...new Set(parsed.flatMap((order) => [order.sellAsset, order.receiveAsset]))];
      if (ids.length > 0) {
        const found = await tool.queryNode('get_assets', [ids, false]) as Array<{ id?: string; symbol?: string; precision?: number } | null>;
        const next: Record<string, AssetInfo> = {};
        found.forEach((asset) => {
          if (!asset?.id || !asset.symbol) return;
          next[asset.id] = { id: asset.id, symbol: asset.symbol, precision: Number(asset.precision ?? 0) };
        });
        setAssetNames((current) => ({ ...current, ...next }));
      }
      setOrders(parsed);
      if (selectedId && !parsed.some((order) => order.id === selectedId)) setSelectedId(null);
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : String(error));
    }
  }

  function finish(built: { ok: true; operation: Operation } | { ok: false; errors: string[] }, next: Notice) {
    if (!built.ok) {
      setErrors(built.errors);
      clearPreview();
      return;
    }
    setErrors([]);
    setNotice(next);
    setPreview(JSON.stringify(built.operation, null, 2));
    setOperation(built.operation);
  }

  function prepareCreate() {
    clearPreview();
    setErrors([]);
    if (!base || !quote) {
      setErrors(['market']);
      return null;
    }
    const sell = sellBase ? base : quote;
    const receive = sellBase ? quote : base;
    const sold = parseOrderAmount(amount, sell.precision);
    if (!sold) {
      setErrors(['amount']);
      return null;
    }
    const expiration = expirationValue(expirationChoice, customExpiration);
    if (!expiration.value || expiration.error) {
      setErrors([expiration.error ?? 'expiration']);
      return null;
    }
    let minimum: bigint;
    try {
      minimum = minReceiveForPrice(BigInt(sold), sell.precision, price, receive.precision);
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'price']);
      return null;
    }
    const built = buildLimitOrderCreate({
      seller: tool.accountId ?? '',
      allowPlaceholder: !tool.accountId,
      sellAsset: sell.id,
      sellAmount: sold,
      receiveAsset: receive.id,
      minReceive: minimum.toString(),
      expiration: expiration.value,
      fillOrKill,
    });
    finish(built, {
      kind: 'create',
      sell: `${formatInteger(sold, sell.precision)} ${sell.symbol}`,
      receive: receive.symbol,
      minimum: `${formatInteger(minimum.toString(), receive.precision)} ${receive.symbol}`,
      expiration: expiration.value,
      fillOrKill,
    });
    return built.ok ? built.operation : null;
  }

  function prepareCancel(order: OpenOrder) {
    clearPreview();
    setErrors([]);
    const built = buildLimitOrderCancel({
      account: tool.accountId ?? '',
      allowPlaceholder: !tool.accountId,
      order: order.id,
    });
    finish(built, { kind: 'cancel', order: order.id });
    return built.ok ? built.operation : null;
  }

  function prepareUpdate(order: OpenOrder) {
    clearPreview();
    setErrors([]);
    const sell = assetNames[order.sellAsset];
    const receive = assetNames[order.receiveAsset];
    if (!sell || !receive) {
      setErrors(['asset']);
      return null;
    }
    const delta = updateDelta.trim() ? signedAmount(updateDelta, sell.precision) : null;
    if (updateDelta.trim() && delta === null) {
      setErrors(['delta']);
      return null;
    }
    const nextForSale = order.forSale + (delta === null ? 0n : BigInt(delta));
    let newPrice: { sellAmount: string; receiveAmount: string } | null = null;
    if (updatePrice.trim()) {
      try {
        const minimum = minReceiveForPrice(nextForSale, sell.precision, updatePrice, receive.precision);
        newPrice = { sellAmount: nextForSale.toString(), receiveAmount: minimum.toString() };
      } catch (error) {
        setErrors([error instanceof Error ? error.message : 'price']);
        return null;
      }
    } else if (delta !== null && order.priceBase > 0n) {
      const implied = nextForSale * order.priceQuote / order.priceBase;
      if (implied <= 0n) {
        setErrors(['min_receive_positive']);
        return null;
      }
    }
    const expiration = expirationValue(updateExpiration, updateCustom);
    if (expiration.error) {
      setErrors([expiration.error]);
      return null;
    }
    const built = buildLimitOrderUpdate({
      seller: tool.accountId ?? '',
      allowPlaceholder: !tool.accountId,
      order: order.id,
      sellAsset: order.sellAsset,
      receiveAsset: order.receiveAsset,
      currentForSale: order.forSale,
      newPrice,
      deltaAmount: delta,
      expiration: expiration.value,
    });
    const detail = [
      newPrice ? bi(`新价格 ${updatePrice.trim()}`, `new price ${updatePrice.trim()}`) : null,
      delta ? bi(`数量变化 ${updateDelta.trim()}`, `amount change ${updateDelta.trim()}`) : null,
      expiration.value ? bi(`到期 ${expiration.value} UTC`, `expires ${expiration.value} UTC`) : null,
    ].filter((item): item is string => item !== null).join(bi('，', ', '));
    finish(built, { kind: 'update', order: order.id, detail });
    return built.ok ? built.operation : null;
  }

  const selected = orders.find((order) => order.id === selectedId) ?? null;
  const noticeText = !notice ? '' : notice.kind === 'create'
    ? bi(
      `卖出 ${notice.sell}，最少收到 ${notice.minimum}。价格按四舍五入换算成整数。到期 ${notice.expiration} UTC。${notice.fillOrKill ? '不能立刻全部成交就会失败。' : '未成交的部分留在订单簿上，直到到期。'}`,
      `Sell ${notice.sell}, minimum receive ${notice.minimum}. The price is rounded to the nearest integer amount. Expires ${notice.expiration} UTC. ${notice.fillOrKill ? 'The order fails unless it fills completely right away.' : 'Any remainder stays on the book until expiration.'}`,
    )
    : notice.kind === 'cancel'
      ? bi(`撤销 ${notice.order}。手续费账户必须是这张单的卖家。`, `Cancel ${notice.order}. The fee payer must be the seller of this order.`)
      : bi(`修改 ${notice.order}：${notice.detail || '没有变化'}。价格的 base 是卖出资产，quote 是收到的资产。`, `Update ${notice.order}: ${notice.detail || 'no change'}. The price base is the sold asset and the quote is the received asset.`);

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{bi('可以自定义的项目', 'What you can customize')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '选择基准资产和报价资产查看订单簿。限价单可填卖出哪一边、数量、价格、到期时间和是否全部成交否则撤销。价格是每卖出 1 个最少收到多少另一个资产，链上记成 min_to_receive / amount_to_sell。到期时间不能早于当前区块。连接后可以撤销自己的单，或修改价格、数量和到期时间。预览不需要钱包。',
          'Pick a base and quote asset to see the book. A limit order sets which side you sell, the amount, the price, the expiration, and fill-or-kill. Price means how much of the other asset you require for each 1 you sell; the chain stores it as min_to_receive / amount_to_sell. Expiration cannot be earlier than the current block. After connecting you can cancel your own orders, or change the price, amount, and expiration. Preview does not need a wallet.',
        )}
      </p>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <label className="text-sm">{bi('基准资产', 'Base asset')}
          <input className={inputClass} value={baseText} onChange={(event) => setBaseText(event.target.value)} />
        </label>
        <label className="text-sm">{bi('报价资产', 'Quote asset')}
          <input className={inputClass} value={quoteText} onChange={(event) => setQuoteText(event.target.value)} />
        </label>
      </div>
      <Button type="button" variant="outline" className="mt-2 h-9" onClick={() => void loadBook()}>{bi('查看订单簿', 'Show order book')}</Button>
      {bookError ? <p className="mt-2 text-sm">{bookError}</p> : null}
      {base && quote ? (
        <>
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            {bi(
              `买盘（bids）正在卖出 ${base.symbol}、想换 ${quote.symbol}。卖盘（asks）正在卖出 ${quote.symbol}、想换 ${base.symbol}。价格是基准数量除以报价数量，这里显示到 8 位小数；两边数量是节点返回的精确值。`,
              `Bids are selling ${base.symbol} for ${quote.symbol}. Asks are selling ${quote.symbol} for ${base.symbol}. Price is the base amount divided by the quote amount, shown to 8 decimal places. The two amounts are the exact values from the node.`,
            )}
          </p>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <BookSide title={bi(`买盘 · 卖出 ${base.symbol}`, `Bids · sell ${base.symbol}`)} rows={bids} empty={bi('这一边没有挂单。', 'No orders on this side.')} />
            <BookSide title={bi(`卖盘 · 卖出 ${quote.symbol}`, `Asks · sell ${quote.symbol}`)} rows={asks} empty={bi('这一边没有挂单。', 'No orders on this side.')} />
          </div>
        </>
      ) : null}

      <div className="mt-6 border-t pt-4">
        <h3 className="text-sm font-medium">{bi('下限价单', 'Place a limit order')}</h3>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {bi(
            '卖出数量和价格会按两种资产的精度四舍五入成最少收到的整数。全部成交否则撤销勾选后，不能立刻吃满整笔时链上会拒绝，不会留下残单。手续费由钱包补上，成交时资产还可能另收市场费。',
            'The amount and price are rounded to an integer minimum receive, using both precisions. If fill-or-kill is on, the chain rejects the order unless it fills completely at once. The wallet adds the fee. A fill can also pay the assets’ market fees.',
          )}
        </p>
        <div className="mt-2 flex gap-4 text-sm">
          <label><input type="radio" checked={sellBase} onChange={() => setSellBase(true)} /> {bi('卖出', 'Sell')} {base?.symbol ?? bi('基准', 'base')}</label>
          <label><input type="radio" checked={!sellBase} onChange={() => setSellBase(false)} /> {bi('卖出', 'Sell')} {quote?.symbol ?? bi('报价', 'quote')}</label>
        </div>
        <label className="mt-2 block text-sm">{bi('卖出数量', 'Amount to sell')}
          <input className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} />
        </label>
        <label className="mt-2 block text-sm">{bi('价格：每 1 个卖出资产最少收到', 'Price: minimum received for each 1 sold')}
          <input className={inputClass} value={price} onChange={(event) => setPrice(event.target.value)} />
        </label>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={fillOrKill} onChange={(event) => setFillOrKill(event.target.checked)} />
          {bi('全部成交否则撤销 fill_or_kill', 'Fill or kill')}
        </label>
        <ExpirationChoices
          label={bi('到期时间', 'Expiration')}
          choice={expirationChoice}
          custom={customExpiration}
          onChoice={(choice) => { if (choice !== 'keep') setExpirationChoice(choice); }}
          onCustom={setCustomExpiration}
          bi={bi}
        />
        <Button type="button" variant="outline" className="mt-3 h-9" onClick={prepareCreate}>{bi('生成预览', 'Build preview')}</Button>
      </div>

      <div className="mt-6 border-t pt-4">
        <h3 className="text-sm font-medium">{bi('我的限价单', 'My limit orders')}</h3>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {bi('撤单的手续费账户必须是卖家。修改时，空白的价格或数量表示不改；到期选“不改”就不会写入。减少数量不能减到 0，想全部撤下请撤单。', 'Cancel’s fee payer must be the seller. On update, a blank price or amount is left unchanged, and “keep” omits the expiration. Reducing the amount cannot reach 0; cancel the order to remove it.')}
        </p>
        <Button type="button" variant="outline" className="mt-2 h-9" onClick={() => void loadOrders()}>{bi('刷新我的挂单', 'Refresh my orders')}</Button>
        {orderError ? <p className="mt-2 text-sm">{orderError}</p> : null}
        {orders.length === 0 && tool.accountId && !orderError ? <p className="mt-2 text-sm text-muted-foreground">{bi('没有未成交的限价单。', 'No open limit orders.')}</p> : null}
        <ul className="mt-3 flex flex-col gap-2">
          {orders.map((order) => {
            const sell = assetNames[order.sellAsset];
            const receive = assetNames[order.receiveAsset];
            const label = `${order.id} · ${bi('卖出', 'sell')} ${formatInteger(order.forSale.toString(), sell?.precision ?? 0)} ${sell?.symbol ?? order.sellAsset} · ${bi('价格', 'price')} ${humanPrice(order.priceBase, sell?.precision ?? 0, order.priceQuote, receive?.precision ?? 0)} ${receive?.symbol ?? order.receiveAsset}`;
            return (
              <li key={order.id}>
                <button type="button" className={`w-full border px-3 py-2 text-left text-sm ${selectedId === order.id ? 'border-primary' : ''}`} onClick={() => { setSelectedId(order.id); clearPreview(); setErrors([]); }}>
                  {label}
                  <span className="mt-1 block text-xs text-muted-foreground">{order.expiration} UTC</span>
                </button>
              </li>
            );
          })}
        </ul>
        {selected ? (
          <div className="mt-3">
            <Button type="button" variant="outline" className="h-9" onClick={() => prepareCancel(selected)}>{bi('预览撤单', 'Preview cancel')}</Button>
            <label className="mt-3 block text-sm">{bi('新价格，留空不改', 'New price, blank keeps it')}
              <input className={inputClass} value={updatePrice} onChange={(event) => setUpdatePrice(event.target.value)} />
            </label>
            <label className="mt-2 block text-sm">{bi('数量变化，留空不改，减少加负号', 'Amount change, blank keeps it, minus to reduce')}
              <input className={inputClass} value={updateDelta} onChange={(event) => setUpdateDelta(event.target.value)} />
            </label>
            <ExpirationChoices
              label={bi('新的到期时间', 'New expiration')}
              choice={updateExpiration}
              custom={updateCustom}
              allowKeep
              onChoice={setUpdateExpiration}
              onCustom={setUpdateCustom}
              bi={bi}
            />
            <Button type="button" variant="outline" className="mt-3 h-9" onClick={() => prepareUpdate(selected)}>{bi('预览修改', 'Preview update')}</Button>
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" className="h-9" disabled={!operation || !tool.accountId || signing} onClick={() => void (async () => {
          if (!tool.accountId) return;
          const seller = operation && (operation[1] as { seller?: string; fee_paying_account?: string });
          const payer = seller?.seller ?? seller?.fee_paying_account;
          if (payer === PLACEHOLDER_ACCOUNT) {
            setErrors(['account']);
            return;
          }
          if (!operation) return;
          setSigning(true);
          try {
            const result = await tool.signOperations([operation]);
            setTxid(result.txid);
            await loadOrders();
          } catch (error) {
            setErrors([error instanceof Error ? error.message : String(error)]);
          } finally {
            setSigning(false);
          }
        })()}>{signing ? t('connecting') : bi('签名并广播', 'Sign and broadcast')}</Button>
      </div>
      {!tool.accountId ? <p className="mt-2 text-xs text-muted-foreground">{bi('未连接时预览里的账户是 1.2.x。签名会使用连接后的账户，请重新生成预览。', 'Without a wallet the preview account is 1.2.x. Signing uses the connected account, so build the preview again after connecting.')}</p> : null}
      {noticeText ? <p className="mt-2 text-sm">{noticeText}</p> : null}
      {errors.length > 0 ? <ul className="mt-2 list-disc pl-5 text-sm">{errors.map((error) => <li key={error}>{showError(error)}</li>)}</ul> : null}
      {preview ? <pre className="mt-3 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs">txid {txid}</p> : null}
    </section>
  );
}

function shortPrice(price: string): string {
  if (!/^\d+(\.\d+)?$/.test(price)) return price;
  const [whole, fraction = ''] = price.split('.');
  const trimmed = fraction.slice(0, 8).replace(/0+$/, '');
  return trimmed ? `${whole}.${trimmed}` : whole;
}

function BookSide({ title, rows, empty }: { title: string; rows: BookLevel[]; empty: string }) {
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      {rows.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{empty}</p> : (
        <ul className="mt-2 flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.id || `${row.price}-${row.base}`} className="border px-3 py-2 text-sm">
              <span className="font-medium tabular-nums">{shortPrice(row.price)}</span>
              <span className="mt-1 block text-xs text-muted-foreground tabular-nums">{row.base} / {row.quote}{row.owner ? ` · ${row.owner}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ExpirationChoices({
  label, choice, custom, allowKeep, onChoice, onCustom, bi,
}: {
  label: string;
  choice: number | 'custom' | 'keep';
  custom: string;
  allowKeep?: boolean;
  onChoice: (choice: number | 'custom' | 'keep') => void;
  onCustom: (value: string) => void;
  bi: (zh: string, en: string) => string;
}) {
  const min = localDateTimeValue(new Date(Date.now() + 60_000));
  return (
    <div className="mt-3">
      <p className="text-sm">{label}</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {allowKeep ? (
          <Button type="button" variant={choice === 'keep' ? 'default' : 'outline'} className="h-8" aria-pressed={choice === 'keep'} onClick={() => onChoice('keep')}>{bi('不改', 'Keep')}</Button>
        ) : null}
        {PRESETS.map((preset) => (
          <Button key={preset.hours} type="button" variant={choice === preset.hours ? 'default' : 'outline'} className="h-8" aria-pressed={choice === preset.hours} onClick={() => onChoice(preset.hours)}>
            {bi(preset.zh, preset.en)}
          </Button>
        ))}
        <Button type="button" variant={choice === 'custom' ? 'default' : 'outline'} className="h-8" aria-pressed={choice === 'custom'} onClick={() => onChoice('custom')}>{bi('自定义', 'Custom')}</Button>
      </div>
      {choice === 'custom' ? (
        <input type="datetime-local" className="mt-2 h-9 max-w-xs border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" min={min} value={custom} onChange={(event) => onCustom(event.target.value)} />
      ) : null}
    </div>
  );
}

function signedAmount(human: string, precision: number): string | null {
  const trimmed = human.trim();
  const negative = trimmed.startsWith('-');
  const body = negative ? trimmed.slice(1) : trimmed;
  const amount = parseOrderAmount(body, precision);
  if (!amount) return null;
  return negative ? `-${amount}` : amount;
}

function readOrder(raw: Record<string, unknown>): OpenOrder | null {
  const price = raw.sell_price as { base?: { amount?: unknown; asset_id?: string }; quote?: { amount?: unknown; asset_id?: string } } | undefined;
  if (typeof raw.id !== 'string' || !price?.base?.asset_id || !price.quote?.asset_id) return null;
  return {
    id: raw.id,
    forSale: asBig(raw.for_sale),
    sellAsset: price.base.asset_id,
    receiveAsset: price.quote.asset_id,
    priceBase: asBig(price.base.amount),
    priceQuote: asBig(price.quote.amount),
    expiration: String(raw.expiration ?? ''),
  };
}

function accountBody(result: unknown, id: string): { limit_orders?: unknown } | null {
  if (Array.isArray(result)) {
    for (const entry of result) {
      if (!Array.isArray(entry)) continue;
      const body = entry[1] as { account?: { id?: string }; limit_orders?: unknown } | undefined;
      if (body && (body.account?.id === id || entry[0] === id)) return body;
    }
  }
  if (result && typeof result === 'object' && id in result) return (result as Record<string, { limit_orders?: unknown }>)[id];
  return null;
}
