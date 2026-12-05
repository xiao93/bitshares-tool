import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ExpirationChoices } from './ExpirationChoices.tsx';
import { formatInteger } from '../lib/amount.ts';
import {
  applyDeltas,
  buildCallOrderUpdate,
  collateralRatio,
  debtText,
  feedPrice,
  liquidationPrice,
  positionError,
  signedUnits,
} from '../lib/debt.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput } from '../lib/expiration.ts';
import { PLACEHOLDER_ACCOUNT, type Operation } from '../lib/ops.ts';
import { proposeOperation } from '../lib/propose.ts';
import { readFullAccount } from '../lib/explore.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

type Position = {
  id: string;
  collateral: bigint;
  collateralAsset: string;
  collateralPrecision: number;
  collateralSymbol: string;
  debt: bigint;
  debtAsset: string;
  debtPrecision: number;
  debtSymbol: string;
  feedBase: bigint;
  feedQuote: bigint;
  maintenanceRatio: number | null;
  squeezeRatio: number | null;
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

export function DebtPanel({ tool }: { tool: BatchTool }) {
  const { lang, t, msg } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const show = (code: string) => debtText(lang, code) === code ? msg(code) : debtText(lang, code);
  const [accountText, setAccountText] = useState('');
  const [accountId, setAccountId] = useState('');
  const [positions, setPositions] = useState<Position[]>([]);
  const [selected, setSelected] = useState(0);
  const [deltaCollateral, setDeltaCollateral] = useState('0');
  const [deltaDebt, setDeltaDebt] = useState('0');
  const [target, setTarget] = useState('');
  const [asProposal, setAsProposal] = useState(false);
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [preview, setPreview] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [resultNote, setResultNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);
  const position = positions[selected] ?? null;

  async function load(source = accountText || tool.selectedAccount?.name || tool.accountId) {
    setError(null);
    setPreview('');
    setOperation(null);
    if (!tool.nodeReady) {
      setError(bi('公共节点还没有连上。', 'The public node is not connected yet.'));
      return;
    }
    const key = source.trim();
    if (!key) return;
    try {
      const found = await tool.queryNode('get_accounts', [[/^1\.2\./.test(key) ? key : key.toLowerCase()], false]) as Array<{ id?: string } | null>;
      const account = found[0];
      if (!account?.id) throw new Error(bi(`账户不存在：${key}`, `Account not found: ${key}`));
      const full = readFullAccount(await tool.queryNode('get_full_accounts', [[account.id], false]), account.id);
      const orders = Array.isArray(full?.call_orders) ? full.call_orders as Array<Record<string, unknown>> : [];
      const next: Position[] = [];
      for (const order of orders) {
        const parsed = await readPosition(order);
        if (parsed) next.push(parsed);
      }
      setAccountId(account.id);
      setPositions(next);
      setSelected(0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function readPosition(order: Record<string, unknown>): Promise<Position | null> {
    const price = order.call_price as { base?: { asset_id?: string }; quote?: { asset_id?: string } } | undefined;
    const collateralAsset = String(price?.base?.asset_id ?? '');
    const debtAsset = String(price?.quote?.asset_id ?? '');
    if (!collateralAsset || !debtAsset) return null;
    const assets = await tool.queryNode('get_assets', [[collateralAsset, debtAsset], false]) as Array<Record<string, unknown> | null>;
    const collateralInfo = assets[0];
    const debtInfo = assets[1];
    const bitassetId = String(debtInfo?.bitasset_data_id ?? '');
    const bitasset = bitassetId ? (await tool.queryNode('get_objects', [[bitassetId]]) as Array<Record<string, unknown> | null>)[0] : null;
    const feed = (bitasset?.current_feed ?? {}) as Record<string, unknown>;
    const settlement = feed.settlement_price as { base?: { amount?: unknown }; quote?: { amount?: unknown } } | undefined;
    return {
      id: String(order.id ?? debtAsset),
      collateral: asBig(order.collateral),
      collateralAsset,
      collateralPrecision: Number(collateralInfo?.precision ?? 5),
      collateralSymbol: String(collateralInfo?.symbol ?? collateralAsset),
      debt: asBig(order.debt),
      debtAsset,
      debtPrecision: Number(debtInfo?.precision ?? 4),
      debtSymbol: String(debtInfo?.symbol ?? debtAsset),
      feedBase: asBig(settlement?.base?.amount),
      feedQuote: asBig(settlement?.quote?.amount),
      maintenanceRatio: Number.isInteger(Number(feed.maintenance_collateral_ratio)) ? Number(feed.maintenance_collateral_ratio) : null,
      squeezeRatio: Number.isInteger(Number(feed.maximum_short_squeeze_ratio)) ? Number(feed.maximum_short_squeeze_ratio) : null,
    };
  }

  function previewUpdate() {
    setError(null);
    setPreview('');
    setOperation(null);
    setResultNote('');
    if (!position) return;
    const deltaCollateralUnits = signedUnits(deltaCollateral, position.collateralPrecision);
    const deltaDebtUnits = signedUnits(deltaDebt, position.debtPrecision);
    if (deltaCollateralUnits === null || deltaDebtUnits === null) {
      setError(show('amount'));
      return;
    }
    const applied = applyDeltas(position.collateral, position.debt, BigInt(deltaCollateralUnits), BigInt(deltaDebtUnits));
    if (!applied.ok) {
      setError(show(applied.error));
      return;
    }
    const problem = positionError({
      collateral: applied.collateral,
      debt: applied.debt,
      feedBase: position.feedBase,
      feedQuote: position.feedQuote,
      maintenanceRatio: position.maintenanceRatio,
    });
    if (problem) {
      setError(show(problem));
      return;
    }
    const ratio = collateralRatio(applied.collateral, applied.debt, position.feedBase, position.feedQuote);
    const call = position.maintenanceRatio
      ? liquidationPrice(applied.collateral, position.collateralPrecision, applied.debt, position.debtPrecision, position.maintenanceRatio)
      : null;
    const targetRatio = target.trim() === '' ? null : Number(target);
    const built = buildCallOrderUpdate({
      account: tool.accountId || '',
      allowPlaceholder: !tool.accountId,
      collateralAsset: position.collateralAsset,
      debtAsset: position.debtAsset,
      deltaCollateral: deltaCollateralUnits,
      deltaDebt: deltaDebtUnits,
      targetCollateralRatio: targetRatio,
      maintenanceRatio: position.maintenanceRatio,
    });
    if (!built.ok) {
      setError(built.errors.map(show).join(' '));
      return;
    }
    let operation = built.operation;
    if (asProposal) {
      const value = expirationChoice === 'custom' ? expirationFromLocalInput(customExpiration) : expirationFromHours(expirationChoice);
      const expirationProblem = !value ? '请选择提议到期时间' : expirationError(value);
      if (!value || expirationProblem) {
        setError(expirationProblem ? msg(expirationProblem) : show('empty'));
        return;
      }
      const proposed = proposeOperation({ feePayer: tool.accountId || '', allowPlaceholder: !tool.accountId, expiration: value, operation });
      if (!proposed.ok) {
        setError(proposed.errors.map(show).join(' '));
        return;
      }
      operation = proposed.operation;
    }
    setResultNote(bi(
      `调整后抵押 ${human(applied.collateral, position.collateralPrecision)} ${position.collateralSymbol}，债务 ${human(applied.debt, position.debtPrecision)} ${position.debtSymbol}。抵押率 ${ratio === null ? '—' : ratio.toString()}，清算价 ${call ?? '—'}。`,
      `After the update: collateral ${human(applied.collateral, position.collateralPrecision)} ${position.collateralSymbol}, debt ${human(applied.debt, position.debtPrecision)} ${position.debtSymbol}. Ratio ${ratio === null ? '—' : ratio.toString()}, call price ${call ?? '—'}.`,
    ));
    setOperation(operation);
    setPreview(JSON.stringify(operation, null, 2));
  }

  const feed = position ? feedPrice(position.feedBase, position.collateralPrecision, position.feedQuote, position.debtPrecision) : null;
  const currentRatio = position ? collateralRatio(position.collateral, position.debt, position.feedBase, position.feedQuote) : null;
  const currentCall = position && position.maintenanceRatio
    ? liquidationPrice(position.collateral, position.collateralPrecision, position.debt, position.debtPrecision, position.maintenanceRatio)
    : null;

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{t('navDebt')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '查看账户的抵押债仓：喂价、维持抵押率、强平抵押率、当前抵押率和清算价。用 call_order_update 增加或减少抵押、借入或偿还债务，或把两边都减到 0 来平仓。签名前会算出调整后的抵押率和清算价。结果低于维持抵押率时不会生成操作。可以放进提案。未连接时账户写成 1.2.x。',
          'See an account’s call orders: feed, maintenance ratio, squeeze ratio, current collateral ratio, and call price. call_order_update adds or removes collateral, borrows or repays debt, or closes by taking both to zero. The resulting ratio and call price are shown before signing. A result below the maintenance ratio is not built. A proposal is available. Without a wallet the account is 1.2.x.',
        )}
      </p>
      <label className="mt-3 block max-w-md text-sm">{bi('账户', 'Account')}
        <input className={inputClass} value={accountText} spellCheck={false} placeholder={tool.selectedAccount?.name || bi('账户名或 1.2.x', 'Name or 1.2.x')} onChange={(event) => setAccountText(event.target.value)} />
      </label>
      <Button type="button" variant="outline" className="mt-3 h-9" onClick={() => void load()}>{bi('载入债仓', 'Load debt')}</Button>
      {accountId && positions.length === 0 ? <p className="mt-3 text-sm">{bi('这个账户没有抵押债仓。', 'This account has no call orders.')}</p> : null}
      {positions.length > 1 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {positions.map((item, index) => (
            <Button key={item.id} type="button" variant={index === selected ? 'default' : 'outline'} className="h-8" onClick={() => setSelected(index)}>{item.debtSymbol}</Button>
          ))}
        </div>
      ) : null}
      {position ? (
        <div className="mt-4 text-sm leading-6">
          <p>{position.debtSymbol} ({position.debtAsset}) · {position.id}</p>
          <p>{bi('抵押', 'Collateral')} {human(position.collateral, position.collateralPrecision)} {position.collateralSymbol}</p>
          <p>{bi('债务', 'Debt')} {human(position.debt, position.debtPrecision)} {position.debtSymbol}</p>
          <p>{bi('喂价', 'Feed')} {feed ?? '—'} {position.collateralSymbol}/{position.debtSymbol}</p>
          <p>MCR {position.maintenanceRatio ?? '—'} · MSSR {position.squeezeRatio ?? '—'}</p>
          <p>{bi('当前抵押率', 'Current ratio')} {currentRatio?.toString() ?? '—'} · {bi('清算价', 'Call price')} {currentCall ?? '—'}</p>
          <label className="mt-3 block">{bi('抵押变化，减少用负号', 'Collateral change, minus to remove')}
            <input className={inputClass} value={deltaCollateral} onChange={(event) => setDeltaCollateral(event.target.value)} />
          </label>
          <label className="mt-3 block">{bi('债务变化，偿还用负号', 'Debt change, minus to repay')}
            <input className={inputClass} value={deltaDebt} onChange={(event) => setDeltaDebt(event.target.value)} />
          </label>
          <label className="mt-3 block">{bi('目标抵押率，可留空', 'Target ratio, optional')}
            <input className={inputClass} value={target} onChange={(event) => setTarget(event.target.value)} />
          </label>
          <label className="mt-3 flex items-center gap-2">
            <input type="checkbox" checked={asProposal} onChange={(event) => setAsProposal(event.target.checked)} />
            {bi('放进提案', 'Put this in a proposal')}
          </label>
          {asProposal ? <ExpirationChoices choice={expirationChoice} custom={customExpiration} onChoice={setExpirationChoice} onCustom={setCustomExpiration} /> : null}
          <Button type="button" className="mt-3 h-9" onClick={previewUpdate}>{bi('预览', 'Preview')}</Button>
        </div>
      ) : null}
      {resultNote ? <p className="mt-3 text-sm">{resultNote}</p> : null}
      {preview ? (
        <div className="mt-3">
          <h3 className="text-sm font-medium">{t('opPreview')}</h3>
          <pre className="mt-2 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre>
          <Button type="button" className="mt-3 h-9" disabled={!tool.accountId || tool.accountId !== accountId || signing || !operation} onClick={() => void (async () => {
            if (!operation || !tool.accountId) return;
            setSigning(true);
            try {
              const signed = await tool.signOperations([operation]);
              setTxid(signed.txid);
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : String(caught));
            } finally {
              setSigning(false);
            }
          })()}>{signing ? t('connecting') : t('signTransfer')}</Button>
          {!tool.accountId ? <p className="mt-2 text-xs text-muted-foreground">{bi(`未连接时账户写成 ${PLACEHOLDER_ACCOUNT}。`, `Without a wallet the account is ${PLACEHOLDER_ACCOUNT}.`)}</p> : null}
        </div>
      ) : null}
      {error ? <p className="mt-2 text-sm" role="alert">{error}</p> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs" role="status">txid {txid}</p> : null}
    </section>
  );
}
