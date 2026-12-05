import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ExpirationChoices } from './ExpirationChoices.tsx';
import { formatInteger, toInteger } from '../lib/amount.ts';
import {
  ASSET_BITS,
  resolveAccountIds,
  splitList,
} from '../lib/asset.ts';
import {
  assetAdminText,
  buildAssetClaimFees,
  buildAssetReserve,
  buildAssetUpdate,
  buildAssetUpdateIssuer,
  buildOverrideTransfer,
  humanToInteger,
  overrideEnabled,
  parseAssetOptions,
  takerFee,
  type AssetOptionDraft,
  type AssetOptions,
  type OptionChange,
} from '../lib/assetAdmin.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput } from '../lib/expiration.ts';
import { PLACEHOLDER_ACCOUNT, type Operation } from '../lib/ops.ts';
import { proposeOperation } from '../lib/propose.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

type Loaded = {
  id: string;
  symbol: string;
  precision: number;
  issuer: string;
  options: AssetOptions;
  accumulatedFees: bigint;
  balance: bigint;
};

function asBig(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return 0n;
}

export function AssetAdminPanel({ tool }: { tool: BatchTool }) {
  const { lang, t, msg } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const show = (code: string) => assetAdminText(lang, code) === code ? msg(code) : assetAdminText(lang, code);
  const [assetText, setAssetText] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [description, setDescription] = useState('');
  const [marketFee, setMarketFee] = useState('0');
  const [maxFee, setMaxFee] = useState('');
  const [taker, setTaker] = useState('');
  const [flags, setFlags] = useState(0);
  const [whiteAuth, setWhiteAuth] = useState('');
  const [blackAuth, setBlackAuth] = useState('');
  const [whiteMarkets, setWhiteMarkets] = useState('');
  const [blackMarkets, setBlackMarkets] = useState('');
  const [burn, setBurn] = useState('');
  const [fromText, setFromText] = useState('');
  const [toText, setToText] = useState('');
  const [overrideAmount, setOverrideAmount] = useState('');
  const [overrideMemo, setOverrideMemo] = useState('');
  const [newIssuer, setNewIssuer] = useState('');
  const [confirmOwner, setConfirmOwner] = useState(false);
  const [claim, setClaim] = useState('');
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [asProposal, setAsProposal] = useState(false);
  const [changes, setChanges] = useState<OptionChange[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const [preview, setPreview] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);

  const payer = tool.accountId || '';
  const canSign = Boolean(loaded && tool.accountId && tool.accountId === loaded.issuer);

  function clearPreview() {
    setPreview('');
    setOperation(null);
    setChanges([]);
    setWarning(null);
    setTxid(null);
  }

  function expirationValue(): { value: string | null; error: string | null } {
    const value = expirationChoice === 'custom' ? expirationFromLocalInput(customExpiration) : expirationFromHours(expirationChoice);
    if (!value) return { value: null, error: '请选择提议到期时间' };
    return { value, error: expirationError(value) };
  }

  async function loadAsset() {
    clearPreview();
    setError(null);
    setLoaded(null);
    if (!tool.nodeReady) {
      setError(bi('公共节点还没有连上。', 'The public node is not connected yet.'));
      return;
    }
    const key = /^1\.3\./.test(assetText.trim()) ? assetText.trim() : assetText.trim().toUpperCase();
    try {
      const found = await tool.queryNode('get_assets', [[key], false]) as Array<Record<string, unknown> | null>;
      const object = found[0];
      const options = parseAssetOptions(object?.options);
      if (!object?.id || !object.symbol || !options) throw new Error(bi(`资产不存在：${key}`, `Asset not found: ${key}`));
      const dynamicId = String(object.dynamic_asset_data_id ?? '');
      const dynamic = dynamicId ? await tool.queryNode('get_objects', [[dynamicId]]) as Array<Record<string, unknown> | null> : [null];
      let balance = 0n;
      if (tool.accountId) {
        const balances = await tool.queryNode('get_account_balances', [tool.accountId, [object.id]]) as Array<{ amount?: unknown }>;
        balance = asBig(balances[0]?.amount);
      }
      const next: Loaded = {
        id: String(object.id),
        symbol: String(object.symbol),
        precision: Number(object.precision ?? 0),
        issuer: String(object.issuer ?? ''),
        options,
        accumulatedFees: asBig(dynamic[0]?.accumulated_fees),
        balance,
      };
      setLoaded(next);
      setDescription(options.description);
      setMarketFee(String(options.marketFeePercent));
      setMaxFee(formatInteger(options.maxMarketFee, next.precision));
      setTaker(takerFee(options)?.toString() ?? '');
      setFlags(options.flags);
      setWhiteAuth(options.whitelistAuthorities.join(', '));
      setBlackAuth(options.blacklistAuthorities.join(', '));
      setWhiteMarkets(options.whitelistMarkets.join(', '));
      setBlackMarkets(options.blacklistMarkets.join(', '));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function resolveIds(kind: 'account' | 'asset', text: string): Promise<string[]> {
    const parts = splitList(text);
    if (parts.length === 0 || !tool.nodeReady) return parts;
    if (kind === 'account') return resolveAccountIds({ url: tool.nodeUrl, call: tool.queryNode }, parts);
    const keys = parts.map((part) => /^1\.3\./.test(part) ? part : part.toUpperCase());
    const found = await tool.queryNode('get_assets', [keys, false]) as Array<{ id?: string } | null>;
    return keys.map((key, index) => {
      if (!found[index]?.id) throw new Error(bi(`资产不存在：${key}`, `Asset not found: ${key}`));
      return String(found[index]?.id);
    });
  }

  async function finish(built: { ok: true; operation: Operation } | { ok: false; errors: string[] }, nextChanges: OptionChange[] = [], nextWarning: string | null = null) {
    if (!built.ok) {
      setError(built.errors.map(show).join(' '));
      return;
    }
    let operation = built.operation;
    if (asProposal) {
      const expiration = expirationValue();
      if (!expiration.value || expiration.error) {
        setError(expiration.error ? msg(expiration.error) : show('unchanged'));
        return;
      }
      const proposed = proposeOperation({
        feePayer: payer,
        allowPlaceholder: !payer,
        expiration: expiration.value,
        operation,
      });
      if (!proposed.ok) {
        setError(proposed.errors.map(show).join(' '));
        return;
      }
      operation = proposed.operation;
    }
    setChanges(nextChanges);
    setWarning(nextWarning);
    setOperation(operation);
    setPreview(JSON.stringify(operation, null, 2));
  }

  function draftFrom(lists: Pick<AssetOptionDraft, 'whitelistAuthorities' | 'blacklistAuthorities' | 'whitelistMarkets' | 'blacklistMarkets'>): AssetOptionDraft | null {
    if (!loaded) return null;
    const marketFeePercent = Number(marketFee);
    const maxMarketFee = humanToInteger(maxFee, loaded.precision);
    if (!maxMarketFee) return null;
    return {
      description,
      marketFeePercent,
      maxMarketFee,
      takerFeePercent: taker.trim() === '' ? null : Number(taker),
      flags,
      ...lists,
    };
  }

  async function previewUpdate() {
    clearPreview();
    setError(null);
    if (!loaded) return;
    try {
      const lists = {
        whitelistAuthorities: await resolveIds('account', whiteAuth),
        blacklistAuthorities: await resolveIds('account', blackAuth),
        whitelistMarkets: await resolveIds('asset', whiteMarkets),
        blacklistMarkets: await resolveIds('asset', blackMarkets),
      };
      const draft = draftFrom(lists);
      if (!draft) {
        setError(show('max_market_fee'));
        return;
      }
      const built = buildAssetUpdate({
        issuer: payer,
        allowPlaceholder: !payer,
        assetId: loaded.id,
        current: loaded.options,
        draft,
      });
      await finish(built, built.ok ? built.changes : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  function integerAmount(human: string): string | null {
    if (!loaded) return null;
    try {
      return toInteger(human, loaded.precision);
    } catch {
      return null;
    }
  }

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{t('navAssetAdmin')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '管理已有资产。修改选项、销毁自己的余额、在开关打开时强制转账、提取累积的市场手续费，或更换发行者。这些操作都由发行者签名。未连接时预览账户写成 1.2.x。可以放进 proposal_create。核心兑换率、最大供应和发行权限保持原样。',
          'Manage an existing asset. Update options, burn your own balance, force a transfer when that flag is on, claim accumulated market fees, or change the issuer. The issuer signs these. Without a wallet the preview account is 1.2.x. Each action can go into proposal_create. Core exchange rate, max supply, and issuer permissions stay as they are.',
        )}
      </p>
      <label className="mt-3 block max-w-md text-sm">{bi('资产', 'Asset')}
        <input className={inputClass} value={assetText} spellCheck={false} placeholder={bi('符号或 1.3.x', 'Symbol or 1.3.x')} onChange={(event) => setAssetText(event.target.value)} />
      </label>
      <Button type="button" variant="outline" className="mt-3 h-9" onClick={() => void loadAsset()}>{bi('载入资产', 'Load asset')}</Button>
      {loaded ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm">{loaded.symbol} ({loaded.id}) · {bi('发行者', 'Issuer')} {loaded.issuer} · {bi(`余额 ${formatInteger(loaded.balance.toString(), loaded.precision)}`, `Balance ${formatInteger(loaded.balance.toString(), loaded.precision)}`)} · {bi(`累积市场费 ${formatInteger(loaded.accumulatedFees.toString(), loaded.precision)}`, `Accumulated fees ${formatInteger(loaded.accumulatedFees.toString(), loaded.precision)}`)}{canSign ? '' : bi('。当前账户不是发行者，只能预览。', '. The connected account is not the issuer, so signing stays disabled.')}</p>
          <label className="text-sm">{bi('描述', 'Description')}
            <textarea className="mt-1.5 min-h-20 w-full border bg-card p-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring" value={description} onChange={(event) => setDescription(event.target.value)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm">{bi('挂单费', 'Maker fee')}
              <input className={inputClass} value={marketFee} onChange={(event) => setMarketFee(event.target.value)} />
            </label>
            <label className="text-sm">{bi('市场费上限', 'Max market fee')}
              <input className={inputClass} value={maxFee} onChange={(event) => setMaxFee(event.target.value)} />
            </label>
            <label className="text-sm">{bi('吃单费，留空表示不设', 'Taker fee, blank clears it')}
              <input className={inputClass} value={taker} onChange={(event) => setTaker(event.target.value)} />
            </label>
          </div>
          <div className="flex flex-col gap-2">
            {ASSET_BITS.filter((bit) => !bit.permissionOnly && (loaded.options.permissions & bit.mask) !== 0).map((bit) => (
              <label key={bit.key} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={(flags & bit.mask) !== 0} onChange={(event) => setFlags((current) => event.target.checked ? current | bit.mask : current & ~bit.mask)} />
                {bit.key}
              </label>
            ))}
          </div>
          <label className="text-sm">{bi('白名单机构', 'Whitelist authorities')}
            <input className={inputClass} value={whiteAuth} onChange={(event) => setWhiteAuth(event.target.value)} />
          </label>
          <label className="text-sm">{bi('黑名单机构', 'Blacklist authorities')}
            <input className={inputClass} value={blackAuth} onChange={(event) => setBlackAuth(event.target.value)} />
          </label>
          <label className="text-sm">{bi('允许的市场', 'Whitelist markets')}
            <input className={inputClass} value={whiteMarkets} onChange={(event) => setWhiteMarkets(event.target.value)} />
          </label>
          <label className="text-sm">{bi('禁止的市场', 'Blacklist markets')}
            <input className={inputClass} value={blackMarkets} onChange={(event) => setBlackMarkets(event.target.value)} />
          </label>
          <Button type="button" variant="outline" className="h-9 w-fit" onClick={() => void previewUpdate()}>{bi('预览选项修改', 'Preview option update')}</Button>
          <label className="text-sm">{bi('销毁数量', 'Amount to burn')}
            <input className={inputClass} value={burn} onChange={(event) => setBurn(event.target.value)} />
          </label>
          <Button type="button" variant="outline" className="h-9 w-fit" onClick={() => {
            clearPreview();
            const amount = integerAmount(burn);
            if (!amount || !loaded) {
              setError(show('amount'));
              return;
            }
            void finish(buildAssetReserve({ payer, allowPlaceholder: !payer, assetId: loaded.id, amount, balance: loaded.balance }));
          }}>{bi('预览销毁', 'Preview burn')}</Button>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">{bi('强制转出', 'Override from')}
              <input className={inputClass} value={fromText} onChange={(event) => setFromText(event.target.value)} />
            </label>
            <label className="text-sm">{bi('强制转入', 'Override to')}
              <input className={inputClass} value={toText} onChange={(event) => setToText(event.target.value)} />
            </label>
          </div>
          <label className="text-sm">{bi('强制转账数量', 'Override amount')}
            <input className={inputClass} value={overrideAmount} onChange={(event) => setOverrideAmount(event.target.value)} />
          </label>
          <label className="text-sm">{bi('备注', 'Memo')}
            <input className={inputClass} value={overrideMemo} onChange={(event) => setOverrideMemo(event.target.value)} />
          </label>
          <Button type="button" variant="outline" className="h-9 w-fit" disabled={loaded ? !overrideEnabled(loaded.options.flags) : true} onClick={() => void (async () => {
            clearPreview();
            if (!loaded) return;
            try {
              const [from, to] = await Promise.all([resolveIds('account', fromText), resolveIds('account', toText)]);
              const amount = integerAmount(overrideAmount);
              if (!amount || !from[0] || !to[0]) {
                setError(show('amount'));
                return;
              }
              await finish(buildOverrideTransfer({
                issuer: payer, allowPlaceholder: !payer, from: from[0], to: to[0], assetId: loaded.id, amount, memo: overrideMemo, overrideEnabled: overrideEnabled(loaded.options.flags),
              }));
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : String(caught));
            }
          })()}>{bi('预览强制转账', 'Preview override')}</Button>
          {!overrideEnabled(loaded.options.flags) ? <p className="text-xs text-muted-foreground">{assetAdminText(lang, 'override')}</p> : null}
          <label className="text-sm">{bi('新发行者', 'New issuer')}
            <input className={inputClass} value={newIssuer} onChange={(event) => setNewIssuer(event.target.value)} />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={confirmOwner} onChange={(event) => setConfirmOwner(event.target.checked)} />
            {assetAdminText(lang, 'owner_key')}
          </label>
          <Button type="button" variant="outline" className="h-9 w-fit" disabled={!confirmOwner} onClick={() => void (async () => {
            clearPreview();
            if (!loaded) return;
            try {
              const [next] = await resolveIds('account', newIssuer);
              if (!next) return;
              const built = buildAssetUpdateIssuer({ issuer: payer, allowPlaceholder: !payer, assetId: loaded.id, newIssuer: next });
              await finish(built, [], built.ok ? assetAdminText(lang, built.warning) : null);
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : String(caught));
            }
          })()}>{bi('预览更换发行者', 'Preview issuer change')}</Button>
          <label className="text-sm">{bi('提取市场费', 'Claim market fees')}
            <input className={inputClass} value={claim} onChange={(event) => setClaim(event.target.value)} />
          </label>
          <Button type="button" variant="outline" className="h-9 w-fit" onClick={() => {
            clearPreview();
            const amount = integerAmount(claim);
            if (!amount || !loaded) {
              setError(show('amount'));
              return;
            }
            void finish(buildAssetClaimFees({ issuer: payer, allowPlaceholder: !payer, assetId: loaded.id, amount, available: loaded.accumulatedFees }));
          }}>{bi('预览提取', 'Preview claim')}</Button>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={asProposal} onChange={(event) => { setAsProposal(event.target.checked); clearPreview(); }} />
            {bi('放进提案', 'Put this in a proposal')}
          </label>
          {asProposal ? <ExpirationChoices choice={expirationChoice} custom={customExpiration} onChoice={setExpirationChoice} onCustom={setCustomExpiration} /> : null}
        </div>
      ) : null}
      {changes.length > 0 ? (
        <ul className="mt-3 text-sm">
          {changes.map((change) => <li key={change.field}>{change.field}: {change.from || '—'} → {change.to || '—'}</li>)}
        </ul>
      ) : null}
      {warning ? <p className="mt-2 text-sm">{warning}</p> : null}
      {preview ? (
        <div className="mt-4">
          <h3 className="text-sm font-medium">{t('opPreview')}</h3>
          <pre className="mt-2 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre>
          <Button type="button" className="mt-3 h-9" disabled={!canSign || signing || !operation} onClick={() => void (async () => {
            if (!operation || !canSign) return;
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
          {!payer ? <p className="mt-2 text-xs text-muted-foreground">{bi(`未连接时账户写成 ${PLACEHOLDER_ACCOUNT}。`, `Without a wallet the account is ${PLACEHOLDER_ACCOUNT}.`)}</p> : null}
        </div>
      ) : null}
      {error ? <p className="mt-2 text-sm" role="alert">{error}</p> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs" role="status">txid {txid}</p> : null}
    </section>
  );
}
