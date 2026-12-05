import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ExpirationChoices } from './ExpirationChoices.tsx';
import { formatInteger } from '../lib/amount.ts';
import { DIRECT_BATCH } from '../lib/chunk.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput } from '../lib/expiration.ts';
import {
  ISSUE_ROW_LIMIT,
  applyPrecision,
  applySupplyCap,
  buildIssueOperations,
  buildIssueProposal,
  inspectIssueRow,
  issueText,
  parseIssueList,
  remainingSupply,
  resolveIssueAccounts,
  type IssueRow,
} from '../lib/issue.ts';
import { PLACEHOLDER_ACCOUNT, type Operation } from '../lib/ops.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

type LoadedAsset = {
  id: string;
  symbol: string;
  precision: number;
  issuer: string;
  maxSupply: bigint;
  currentSupply: bigint;
};

function asBig(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return 0n;
}

export function IssuePanel({ tool }: { tool: BatchTool }) {
  const { lang, t, msg } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const text = (code: string) => ISSUE_ROW_CODES(code) ? issueText(lang, code) : msg(code);
  const [assetText, setAssetText] = useState('');
  const [asset, setAsset] = useState<LoadedAsset | null>(null);
  const [paste, setPaste] = useState('');
  const [rows, setRows] = useState<IssueRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [preview, setPreview] = useState('');
  const [operations, setOperations] = useState<Operation[]>([]);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const issuerReady = Boolean(asset && tool.accountId && tool.accountId === asset.issuer);
  const feePayer = tool.accountId || '';
  const valid = rows.filter((row) => row.status === 'ok');
  const remaining = asset ? remainingSupply(asset.maxSupply, asset.currentSupply) : 0n;

  function clearPreview() {
    setPreview('');
    setOperations([]);
    setTxid(null);
  }

  function expirationValue(): { value: string | null; error: string | null } {
    const value = expirationChoice === 'custom' ? expirationFromLocalInput(customExpiration) : expirationFromHours(expirationChoice);
    if (!value) return { value: null, error: '请选择提议到期时间' };
    return { value, error: expirationError(value) };
  }

  async function loadAsset() {
    clearPreview();
    setLoadError(null);
    setAsset(null);
    if (!tool.nodeReady) {
      setLoadError(bi('公共节点还没有连上。', 'The public node is not connected yet.'));
      return;
    }
    const key = /^1\.3\./.test(assetText.trim()) ? assetText.trim() : assetText.trim().toUpperCase();
    if (!key) return;
    try {
      const found = await tool.queryNode('get_assets', [[key], false]) as Array<Record<string, unknown> | null>;
      const object = found[0];
      if (!object?.id || !object.symbol) throw new Error(bi(`资产不存在：${key}`, `Asset not found: ${key}`));
      const dynamicId = String(object.dynamic_asset_data_id ?? '');
      const dynamic = dynamicId ? await tool.queryNode('get_objects', [[dynamicId]]) as Array<Record<string, unknown> | null> : [null];
      const options = (object.options ?? {}) as { max_supply?: unknown };
      setAsset({
        id: String(object.id),
        symbol: String(object.symbol),
        precision: Number(object.precision ?? 0),
        issuer: String(object.issuer ?? ''),
        maxSupply: asBig(options.max_supply),
        currentSupply: asBig(dynamic[0]?.current_supply),
      });
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  }

  async function checkText(source = paste) {
    clearPreview();
    setRowError(null);
    setRows([]);
    if (!asset) {
      setRowError(bi('先载入要发行的资产。', 'Load the asset to issue first.'));
      return;
    }
    const parsed = parseIssueList(source);
    if (!parsed.ok) {
      setRowError(issueText(lang, parsed.error));
      return;
    }
    const inspected = parsed.rows.map((row) => applyPrecision(inspectIssueRow(row), asset.precision));
    if (!tool.nodeReady) {
      setRows(applySupplyCap(inspected, remaining));
      setRowError(bi('公共节点还没有连上，账户还不能核对。', 'The public node is not connected, so accounts are not checked yet.'));
      return;
    }
    try {
      const resolved = await resolveIssueAccounts({ url: tool.nodeUrl, call: tool.queryNode }, inspected);
      setRows(applySupplyCap(resolved, remaining));
    } catch (error) {
      setRowError(error instanceof Error ? error.message : String(error));
    }
  }

  function prepare(kind: 'direct' | 'proposal') {
    clearPreview();
    setActionError(null);
    if (!asset) return;
    const chunk = kind === 'direct' ? valid.slice(0, DIRECT_BATCH) : valid;
    const issuer = feePayer || PLACEHOLDER_ACCOUNT;
    if (kind === 'direct') {
      const built = buildIssueOperations({
        issuer, allowPlaceholder: !feePayer, assetId: asset.id, rows: chunk, limit: DIRECT_BATCH,
      });
      if (!built.ok) {
        setActionError(built.errors.map((code) => text(code)).join(' '));
        return;
      }
      setOperations(built.operations);
      setPreview(JSON.stringify(built.operations, null, 2));
      return;
    }
    const expiration = expirationValue();
    if (!expiration.value || expiration.error) {
      setActionError(expiration.error ? msg(expiration.error) : text('none'));
      return;
    }
    const built = buildIssueProposal({
      feePayer: issuer,
      allowPlaceholder: !feePayer,
      issuer,
      assetId: asset.id,
      rows: chunk,
      expiration: expiration.value,
    });
    if (!built.ok) {
      setActionError(built.errors.map((code) => text(code)).join(' '));
      return;
    }
    setOperations([built.operation]);
    setPreview(JSON.stringify(built.operation, null, 2));
  }

  async function sign() {
    if (!issuerReady || operations.length === 0 || signing) {
      setActionError(bi('请用该资产的发行者账户连接后再签名。', 'Connect the issuer account before signing.'));
      return;
    }
    setSigning(true);
    setActionError(null);
    try {
      const signed = await tool.signOperations(operations);
      setTxid(signed.txid);
      const count = operations[0]?.[0] === 'proposal_create' ? valid.length : operations.length;
      const signedLines = new Set(valid.slice(0, count).map((row) => row.line));
      setRows((current) => current.filter((row) => !signedLines.has(row.line)));
      setPreview('');
      setOperations([]);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setSigning(false);
    }
  }

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{t('navIssue')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          `向已有资产增发。名单是 account,amount,memo，memo 可省略。发行者必须是当前连接的账户。直接发行一笔交易最多 ${DIRECT_BATCH} 笔，超过的留到下一笔。提案把最多 ${DIRECT_BATCH} 笔放进同一个 proposal_create。总量不能超过最大供应减去当前供应。`,
          `Issue more of an existing asset. Rows are account, amount, memo. Memo can be omitted. The connected account must be the issuer. A direct transaction holds at most ${DIRECT_BATCH} issues; the rest wait. A proposal holds at most ${DIRECT_BATCH} issues in one proposal_create. The total cannot exceed max supply minus current supply.`,
        )}
      </p>
      <label className="mt-3 block max-w-md text-sm">{bi('资产', 'Asset')}
        <input className={inputClass} value={assetText} spellCheck={false} placeholder={bi('符号或 1.3.x', 'Symbol or 1.3.x')} onChange={(event) => setAssetText(event.target.value)} />
      </label>
      <Button type="button" variant="outline" className="mt-3 h-9" onClick={() => void loadAsset()}>{bi('载入资产', 'Load asset')}</Button>
      {loadError ? <p className="mt-2 text-sm" role="alert">{loadError}</p> : null}
      {asset ? (
        <p className="mt-3 text-sm">
          {asset.symbol} ({asset.id}) · {bi('发行者', 'Issuer')} {asset.issuer}
          {' · '}
          {bi(`剩余 ${formatInteger(remaining.toString(), asset.precision)}`, `Remaining ${formatInteger(remaining.toString(), asset.precision)}`)}
          {tool.accountId && tool.accountId !== asset.issuer ? bi('。当前账户不是发行者，只能预览。', '. The connected account is not the issuer, so this page can only preview.') : ''}
          {!tool.accountId ? bi('。未连接时预览里的发行者是 1.2.x。', '. Without a wallet the preview issuer is 1.2.x.') : ''}
        </p>
      ) : null}
      <label className="mt-4 block text-sm">{bi('粘贴或输入', 'Paste or type')}
        <textarea className="mt-1.5 min-h-28 w-full border bg-card p-3 font-mono text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring" value={paste} spellCheck={false} placeholder={'account,amount,memo\nalice,1.5,备注'} onChange={(event) => setPaste(event.target.value)} />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" className="h-9" onClick={() => void checkText()}>{bi('核对', 'Check')}</Button>
        <label className="inline-flex h-9 cursor-pointer items-center border px-3 text-sm">
          {bi('选择 CSV', 'Choose CSV')}
          <input className="sr-only" type="file" accept=".csv,text/csv,text/plain" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            if (file.size > 1_000_000) {
              setRowError(bi('文件超过 1MB。', 'The file is larger than 1MB.'));
              return;
            }
            const reader = new FileReader();
            reader.onload = () => {
              const next = String(reader.result ?? '');
              setPaste(next);
              void checkText(next);
            };
            reader.readAsText(file, 'utf-8');
          }} />
        </label>
      </div>
      {rowError ? <p className="mt-2 text-sm" role="alert">{rowError}</p> : null}
      {rows.length > 0 ? (
        <>
          <p className="mt-3 text-sm">{bi(`${rows.length} 行 · 有效 ${valid.length} · 无效 ${rows.length - valid.length}。一次名单最多 ${ISSUE_ROW_LIMIT} 行。`, `${rows.length} rows · ${valid.length} valid · ${rows.length - valid.length} invalid. A list holds at most ${ISSUE_ROW_LIMIT} rows.`)}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {rows.slice(0, 50).map((row) => (
              <li key={`${row.line}-${row.account}`} className="border px-3 py-2 text-sm">
                <span className="font-medium">{row.accountName ?? row.account}</span>
                <span className="text-muted-foreground"> · {row.amount}{asset ? ` ${asset.symbol}` : ''}{row.memo ? ` · ${row.memo}` : ''}</span>
                <span className="mt-1 block text-xs">{row.status === 'ok' ? bi('可提交', 'Ready') : text(row.message)}</span>
              </li>
            ))}
          </ul>
          {rows.length > 50 ? <p className="mt-2 text-xs text-muted-foreground">{bi(`还有 ${rows.length - 50} 行没有展开。`, `${rows.length - 50} more rows are not expanded.`)}</p> : null}
        </>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="h-9" disabled={valid.length === 0} onClick={() => prepare('direct')}>{bi('预览直接发行', 'Preview issue')}</Button>
        <Button type="button" variant="outline" className="h-9" disabled={valid.length === 0} onClick={() => prepare('proposal')}>{bi('预览提案', 'Preview proposal')}</Button>
      </div>
      <ExpirationChoices choice={expirationChoice} custom={customExpiration} onChoice={setExpirationChoice} onCustom={setCustomExpiration} />
      {preview ? (
        <div className="mt-4">
          <h3 className="text-sm font-medium">{t('opPreview')}</h3>
          <pre className="mt-2 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre>
          <Button type="button" className="mt-3 h-9" disabled={!issuerReady || signing} onClick={() => void sign()}>{signing ? t('connecting') : t('signTransfer')}</Button>
          {!tool.accountId ? <p className="mt-2 text-xs text-muted-foreground">{t('opPlaceholder')}</p> : null}
        </div>
      ) : null}
      {actionError ? <p className="mt-2 text-sm" role="alert">{actionError}</p> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs" role="status">txid {txid}</p> : null}
    </section>
  );
}

function ISSUE_ROW_CODES(code: string): boolean {
  return code in {
    empty: 1, delimiter: 1, quotes: 1, header_only: 1, columns: 1, too_many: 1, account_missing: 1,
    account_format: 1, account_unknown: 1, memo: 1, amount: 1, supply: 1, asset: 1, issuer: 1, batch: 1,
    proposal_batch: 1, none: 1,
  };
}
