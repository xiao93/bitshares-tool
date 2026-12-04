import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { DecodedBlock } from './DecodePanel.tsx';
import { type AssetBook } from '../lib/decode.ts';
import { errorMessage } from '../lib/errors.ts';
import { useI18n, type Key } from '../i18n.tsx';
import { proposalUpdateOperation, type Operation } from '../lib/ops.ts';
import {
  accountLabel,
  approvalChoice,
  classifyLookup,
  explainProposalOps,
  matchAccountId,
  otherAuthorityPending,
  parseChainTime,
  parseProposal,
  parseProposals,
  proposalAccountIds,
  proposalAssetIds,
  sortProposals,
  type ApprovalChoice,
  type ApprovalSide,
  type ParsedProposal,
} from '../lib/proposalReview.ts';
import { lookupAccount } from '../lib/rows.ts';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';
const BATCH = 80;

type Notice = { key: Key; vars?: Record<string, string | number> } | { text: string };
type Scope = { kind: 'account'; id: string; name: string } | { kind: 'proposal' };
type PreviewState = { proposalId: string; operation: Operation };
type TxResult = { txid: string; broadcasted: boolean; refreshed: boolean; refreshError: string | null };
type ActionError = { proposalId: string; notice: Notice };
type Call = (method: string, params: unknown[]) => Promise<unknown>;

export function ProposalsPanel({ tool }: { tool: BatchTool }) {
  const { t, msg, lang } = useI18n();
  const sep = lang === 'en' ? ', ' : '、';
  const wallet = tool.selectedAccount;
  const [queryDraft, setQueryDraft] = useState<string | null>(null);
  const [approvalDraft, setApprovalDraft] = useState<string | null>(null);
  const [owner, setOwner] = useState(false);
  const [loading, setLoading] = useState(false);
  const [signing, setSigning] = useState(false);
  const [loadError, setLoadError] = useState<Notice | null>(null);
  const [proposals, setProposals] = useState<ParsedProposal[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [book, setBook] = useState<AssetBook>({});
  const [missingAssets, setMissingAssets] = useState<string[]>([]);
  const [nameFailed, setNameFailed] = useState(false);
  const [assetFailed, setAssetFailed] = useState(false);
  const [scope, setScope] = useState<Scope | null>(null);
  const [searched, setSearched] = useState(false);
  const [chainLabel, setChainLabel] = useState<string | null>(null);
  const [sawChainTime, setSawChainTime] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [actionError, setActionError] = useState<ActionError | null>(null);
  const [result, setResult] = useState<TxResult | null>(null);
  const ticketRef = useRef(0);
  const loadedQuery = useRef('');
  const previewEpochRef = useRef(0);
  const query = queryDraft ?? wallet?.name ?? '';
  const approvalText = approvalDraft ?? wallet?.name ?? '';
  const previewKey = `${approvalText}\n${String(owner)}\n${tool.accountId}`;
  const [previewStamp, setPreviewStamp] = useState({ key: '', epoch: 0 });
  if (previewStamp.key !== previewKey) {
    const nextEpoch = previewStamp.epoch + 1;
    setPreviewStamp({ key: previewKey, epoch: nextEpoch });
    if (previewStamp.key !== '') {
      setPreview(null);
      setActionError(null);
    }
  }
  const previewEpoch = previewStamp.key === previewKey ? previewStamp.epoch : previewStamp.epoch + 1;
  useEffect(() => {
    previewEpochRef.current = previewEpoch;
  }, [previewEpoch]);

  const knownNames = useMemo(() => {
    const merged = { ...names };
    for (const account of tool.accounts) merged[account.id] = account.name;
    return merged;
  }, [names, tool.accounts]);

  const matched = matchAccountId(approvalText, knownNames, wallet);
  const show = (notice: Notice) => ('text' in notice ? msg(notice.text) : t(notice.key, notice.vars));

  async function load(options?: { source?: string; keepResult?: boolean }): Promise<{ ok: true } | { ok: false; error: string }> {
    const text = (options?.source ?? query).trim();
    const lookup = classifyLookup(text);
    if (lookup.kind === 'empty' || lookup.kind === 'invalid') {
      if (!options?.keepResult) {
        setLoadError({ key: 'proposalInvalid' });
        setSearched(false);
      }
      return { ok: false, error: 'invalid' };
    }
    if (!tool.nodeReady) {
      const notice = { key: 'proposalNode' } as const;
      if (!options?.keepResult) setLoadError(notice);
      return { ok: false, error: t('proposalNode') };
    }
    const ticket = ticketRef.current + 1;
    ticketRef.current = ticket;
    loadedQuery.current = text;
    setLoading(true);
    if (!options?.keepResult) {
      setLoadError(null);
      setPreview(null);
      setActionError(null);
      setResult(null);
      setProposals([]);
      setSearched(false);
      setScope(null);
    }
    const call = tool.queryNode;
    try {
      const clock = await readChainTime(call);
      if (ticket !== ticketRef.current) return { ok: false, error: '' };
      if (lookup.kind === 'proposal') {
        const object = unwrapObject(await call('get_objects', [[lookup.id]]));
        if (ticket !== ticketRef.current) return { ok: false, error: '' };
        const parsed = parseProposal(object, clock.ms);
        if (!parsed) {
          setProposals([]);
          setSearched(false);
          setScope(null);
          setLoadError({ key: 'proposalNotFound', vars: { id: lookup.id } });
          setChainLabel(clock.label);
          setSawChainTime(clock.fromNode);
          return { ok: true };
        }
        await publish([parsed], { kind: 'proposal' }, clock, call, ticket);
      } else {
        const account = await lookupAccount({ url: tool.nodeUrl, call }, lookup.key);
        if (ticket !== ticketRef.current) return { ok: false, error: '' };
        const list = await call('get_proposed_transactions', [account.id]);
        if (ticket !== ticketRef.current) return { ok: false, error: '' };
        if (!Array.isArray(list)) throw new Error('节点返回的数据无法识别');
        await publish(sortProposals(parseProposals(list, clock.ms)), { kind: 'account', id: account.id, name: account.name }, clock, call, ticket);
      }
      if (ticket !== ticketRef.current) return { ok: false, error: '' };
      setLoadError(null);
      return { ok: true };
    } catch (error) {
      if (ticket !== ticketRef.current) return { ok: false, error: '' };
      const textError = errorMessage(error);
      if (!options?.keepResult) setLoadError({ text: textError });
      return { ok: false, error: textError };
    } finally {
      if (ticket === ticketRef.current) setLoading(false);
    }
  }

  async function publish(
    parsed: ParsedProposal[],
    nextScope: Scope,
    clock: { ms: number; label: string | null; fromNode: boolean },
    call: Call,
    ticket: number,
  ) {
    const accountIds = [...new Set(parsed.flatMap((item) => proposalAccountIds(item)))];
    const assetIds = [...new Set(parsed.flatMap((item) => proposalAssetIds(item)))];
    const inline: Record<string, string> = {};
    for (const item of parsed) Object.assign(inline, item.inlineNames);
    let nextNames = { ...inline };
    let nextNameFailed = false;
    if (accountIds.length > 0) {
      try {
        nextNames = { ...nextNames, ...await loadNames(call, accountIds) };
      } catch {
        nextNameFailed = true;
      }
    }
    let nextBook: AssetBook = {};
    let nextMissing: string[] = [];
    let nextAssetFailed = false;
    if (assetIds.length > 0) {
      try {
        const loaded = await loadBook(call, assetIds);
        nextBook = loaded.book;
        nextMissing = loaded.missing;
      } catch {
        nextAssetFailed = true;
      }
    }
    if (ticket !== ticketRef.current) return;
    setProposals(parsed);
    setNames(nextNames);
    setBook(nextBook);
    setMissingAssets(nextMissing);
    setNameFailed(nextNameFailed);
    setAssetFailed(nextAssetFailed);
    setScope(nextScope);
    setSearched(true);
    setChainLabel(clock.label);
    setSawChainTime(clock.fromNode);
  }

  async function previewUpdate(proposal: ParsedProposal, remove: boolean) {
    if (!tool.accountId || signing) return;
    const epoch = previewEpochRef.current;
    setActionError(null);
    let accountId = matchAccountId(approvalText, knownNames, wallet);
    if (!accountId) {
      try {
        const found = await lookupAccount({ url: tool.nodeUrl, call: tool.queryNode }, approvalText.trim());
        if (epoch !== previewEpochRef.current) return;
        accountId = found.id;
        setNames((current) => ({ ...current, [found.id]: found.name }));
      } catch (error) {
        if (epoch !== previewEpochRef.current) return;
        setActionError({ proposalId: proposal.id, notice: { text: errorMessage(error) } });
        return;
      }
    }
    if (epoch !== previewEpochRef.current) return;
    const side = owner ? proposal.owner : proposal.active;
    const other = owner ? proposal.active : proposal.owner;
    const choice = approvalChoice(accountId, side, proposal.review);
    if (remove ? !choice.remove : !choice.approve) {
      const key = reasonKey(choice, otherAuthorityPending(accountId, side, other)) ?? 'proposalReasonNotRequired';
      setActionError({ proposalId: proposal.id, notice: { key } });
      return;
    }
    try {
      const operation = proposalUpdateOperation({
        feePayingAccount: tool.accountId,
        proposal: proposal.id,
        activeApprovalsToAdd: !owner && !remove ? [accountId] : [],
        activeApprovalsToRemove: !owner && remove ? [accountId] : [],
        ownerApprovalsToAdd: owner && !remove ? [accountId] : [],
        ownerApprovalsToRemove: owner && remove ? [accountId] : [],
      });
      setPreview({ proposalId: proposal.id, operation });
    } catch (error) {
      setActionError({ proposalId: proposal.id, notice: { text: errorMessage(error) } });
    }
  }

  async function sign() {
    if (!preview || !tool.accountId || signing) return;
    if (preview.operation[1].fee_paying_account !== tool.accountId) {
      setPreview(null);
      setActionError({ proposalId: preview.proposalId, notice: { key: 'proposalStale' } });
      return;
    }
    setSigning(true);
    setActionError(null);
    setResult(null);
    try {
      const signed = await tool.signOperations([preview.operation]);
      setPreview(null);
      const loaded = await load({ source: loadedQuery.current, keepResult: true });
      setResult({
        txid: signed.txid,
        broadcasted: signed.broadcasted,
        refreshed: loaded.ok,
        refreshError: loaded.ok ? null : (loaded.error || null),
      });
    } catch (error) {
      setActionError({ proposalId: preview.proposalId, notice: { text: errorMessage(error) } });
    } finally {
      setSigning(false);
    }
  }

  const feeLabel = wallet ? `${wallet.name} (${wallet.id})` : tool.accountId;

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{t('navProposals')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t('proposalsLead')}</p>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('proposalLimitNote')}</p>
      <form className="mt-3" onSubmit={(event: FormEvent) => { event.preventDefault(); if (!loading && !signing) void load(); }}>
        <label className="block text-sm" htmlFor="proposal-query">{t('proposalQuery')}
          <input
            id="proposal-query"
            className={inputClass}
            value={query}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={t('proposalQueryPlaceholder')}
            onChange={(event) => setQueryDraft(event.target.value)}
          />
        </label>
        <Button type="submit" className="mt-3 h-9" disabled={loading || signing}>{loading ? t('proposalLoading') : t('proposalLoad')}</Button>
      </form>
      {loadError ? <p className="mt-3 text-sm" role="alert">{show(loadError)}</p> : null}
      {!tool.accountId ? <p className="mt-3 text-sm text-muted-foreground">{t('proposalReadOnly')}</p> : (
        <div className="mt-4">
          <label className="block text-sm" htmlFor="proposal-approval">{t('proposalApprovalAccount')}
            <input
              id="proposal-approval"
              className={inputClass}
              value={approvalText}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              placeholder={t('proposalQueryPlaceholder')}
              onChange={(event) => setApprovalDraft(event.target.value)}
            />
          </label>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('proposalApprovalHint')}</p>
          {feeLabel ? <p className="mt-1 text-xs text-muted-foreground">{t('proposalFeeAccount', { name: feeLabel })}</p> : null}
          {matched ? <p className="mt-1 text-xs text-muted-foreground">{t('proposalUsing', { name: accountLabel(matched, knownNames) })}</p> : null}
          {!matched && approvalText.trim() && classifyLookup(approvalText).kind !== 'account' ? <p className="mt-1 text-xs">{t('proposalReasonUnknown')}</p> : null}
          <details className="mt-3">
            <summary className="cursor-pointer text-sm">{t('proposalAdvanced')}</summary>
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={owner} onChange={(event) => setOwner(event.target.checked)} />
              {t('proposalOwnerChoice')}
            </label>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('proposalOwnerHint')}</p>
          </details>
          {owner ? <p className="mt-2 text-xs">{t('proposalOwnerOn')}</p> : null}
        </div>
      )}
      {result ? (
        <p className="mt-4 text-sm" role="status">
          <span className="break-all font-mono text-xs">txid {result.txid}</span>
          {' · '}
          {result.broadcasted ? t('broadcasted') : t('notBroadcast')}
          {result.refreshed ? ` · ${t('proposalRefreshed')}` : ''}
          {result.refreshError ? ` · ${t('proposalRefreshFailed', { message: msg(result.refreshError) })}` : ''}
        </p>
      ) : null}
      {scope?.kind === 'account' ? <p className="mt-4 text-sm">{t('proposalScopeAccount', { name: scope.name, id: scope.id })}</p> : null}
      {scope?.kind === 'proposal' ? <p className="mt-4 text-sm">{t('proposalScopeId')}</p> : null}
      {searched ? <p className="mt-1 text-xs text-muted-foreground">{sawChainTime && chainLabel ? t('proposalChainTime', { time: chainLabel }) : t('proposalLocalTime')}</p> : null}
      {searched && nameFailed ? <p className="mt-1 text-xs text-muted-foreground">{t('proposalNamesFailed')}</p> : null}
      {searched && assetFailed ? <p className="mt-1 text-xs text-muted-foreground">{t('proposalAssetsFailed')}</p> : null}
      {searched && missingAssets.length > 0 ? <p className="mt-1 text-xs text-muted-foreground">{t('proposalAssetsMissing', { list: missingAssets.join(sep) })}</p> : null}
      {searched && proposals.length > 0 ? <p className="mt-3 text-sm">{t('proposalCount', { n: proposals.length })}</p> : null}
      {searched && proposals.length === 0 ? <p className="mt-3 text-sm">{t('proposalEmpty')}</p> : null}
      {proposals.map((proposal) => (
        <ProposalCard
          key={proposal.id}
          proposal={proposal}
          names={knownNames}
          book={book}
          lang={lang}
          sep={sep}
          owner={owner}
          accountId={matched}
          allowResolve={Boolean(tool.accountId) && !matched && classifyLookup(approvalText).kind === 'account'}
          walletConnected={Boolean(tool.accountId)}
          signing={signing}
          preview={preview?.proposalId === proposal.id ? preview : null}
          actionError={actionError?.proposalId === proposal.id ? show(actionError.notice) : null}
          onPreview={(remove) => void previewUpdate(proposal, remove)}
          onSign={() => void sign()}
        />
      ))}
    </section>
  );
}

function ProposalCard({
  proposal, names, book, lang, sep, owner, accountId, allowResolve, walletConnected, signing, preview, actionError, onPreview, onSign,
}: {
  proposal: ParsedProposal;
  names: Record<string, string>;
  book: AssetBook;
  lang: 'zh' | 'en';
  sep: string;
  owner: boolean;
  accountId: string | null;
  allowResolve: boolean;
  walletConnected: boolean;
  signing: boolean;
  preview: PreviewState | null;
  actionError: string | null;
  onPreview: (remove: boolean) => void;
  onSign: () => void;
}) {
  const { t } = useI18n();
  const explained = useMemo(() => (
    proposal.operationsReadable && proposal.operations.length > 0
      ? explainProposalOps(proposal.operations, book, names)
      : null
  ), [proposal, book, names]);
  const side = owner ? proposal.owner : proposal.active;
  const other = owner ? proposal.active : proposal.owner;
  const choice = approvalChoice(accountId, side, proposal.review);
  const showRemove = walletConnected && choice.remove;
  const showApprove = walletConnected && proposal.review !== 'expired' && proposal.review !== 'in_review' && (choice.approve || (allowResolve && !accountId));
  const reason = reasonKey(choice, accountId ? otherAuthorityPending(accountId, side, other) : false);
  const proposer = proposal.proposer
    ? accountLabel(proposal.proposer, names)
    : null;

  return (
    <article className="mt-4 border p-3">
      <h3 className="text-sm font-medium">{proposal.id}</h3>
      <p className="mt-2 text-sm">{proposer ? t('proposalProposer', { name: proposer }) : t('proposalNoProposer')}</p>
      <p className="mt-1 text-sm">{t('proposalExpires', { time: showTime(proposal.expirationTime) })}</p>
      <p className="mt-1 text-sm">{proposal.reviewPeriodTime ? t('proposalReviewAt', { time: showTime(proposal.reviewPeriodTime) }) : t('proposalReviewNone')}</p>
      {proposal.review === 'pending' ? <p className="mt-1 text-sm">{t('proposalReviewPending')}</p> : null}
      {proposal.review === 'in_review' ? <p className="mt-1 text-sm">{t('proposalReviewIn')}</p> : null}
      {proposal.review === 'expired' ? <p className="mt-1 text-sm">{t('proposalExpired')}</p> : null}
      <ApprovalLists side={proposal.active} names={names} sep={sep} />
      <ApprovalLists side={proposal.owner} names={names} sep={sep} owner />
      {proposal.keyApprovals.length > 0 ? <p className="mt-3 break-all text-sm">{t('proposalKeys', { list: proposal.keyApprovals.join(', ') })}</p> : null}
      <h4 className="mt-4 text-sm font-medium">{t('proposalOps')}</h4>
      {!proposal.operationsReadable ? <p className="mt-1 text-sm">{t('proposalOpsUnreadable')}</p> : null}
      {proposal.operationsReadable && proposal.operations.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">{t('proposalOpsEmpty')}</p> : null}
      {explained && !explained.ok ? (
        <>
          <p className="mt-1 text-sm">{t('proposalOpsBad')}</p>
          <pre className="mt-2 overflow-x-auto border bg-card p-3 text-xs leading-5">{JSON.stringify(proposal.operations, null, 2)}</pre>
        </>
      ) : null}
      {explained && explained.ok ? (
        <div className="mt-2 flex flex-col gap-3">
          {explained.decoded.map((operation, index) => (
            <DecodedBlock key={`${operation.name}-${index}`} operation={operation} lang={lang} depth={0} />
          ))}
        </div>
      ) : null}
      {walletConnected ? (
        <div className="mt-4">
          <div className="flex flex-wrap gap-2">
            {showApprove ? <Button type="button" className="h-9" disabled={signing} onClick={() => onPreview(false)}>{t('proposalApprove')}</Button> : null}
            {showRemove ? <Button type="button" variant="outline" className="h-9" disabled={signing} onClick={() => onPreview(true)}>{t('proposalRemove')}</Button> : null}
          </div>
          {!showApprove && !showRemove && accountId && reason ? <p className="mt-2 text-sm">{t(reason)}</p> : null}
          {showRemove ? <p className="mt-2 text-xs text-muted-foreground">{t('proposalReasonAlready')}</p> : null}
          {actionError ? <p className="mt-2 text-sm" role="alert">{actionError}</p> : null}
          {preview ? (
            <div className="mt-3">
              <h4 className="text-sm font-medium">{t('opPreview')}</h4>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('proposalPreviewHint')}</p>
              <pre className="mt-2 overflow-x-auto border bg-card p-3 text-xs leading-5">{JSON.stringify(preview.operation, null, 2)}</pre>
              <Button type="button" className="mt-3 h-9" disabled={signing} onClick={onSign}>{signing ? t('connecting') : t('signTransfer')}</Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function ApprovalLists({ side, names, sep, owner = false }: { side: ApprovalSide; names: Record<string, string>; sep: string; owner?: boolean }) {
  const { t } = useI18n();
  const empty = t('proposalNone');
  const list = (ids: readonly string[]) => (ids.length === 0 ? empty : ids.map((id) => accountLabel(id, names)).join(sep));
  return (
    <div className="mt-3">
      <h4 className="text-sm font-medium">{owner ? t('proposalOwner') : t('proposalActive')}</h4>
      <p className="mt-1 text-sm">{t('proposalRequired', { list: list(side.required) })}</p>
      <p className="text-sm">{t('proposalApproved', { list: list(side.available) })}</p>
      {side.required.length > 0 && side.missing.length === 0
        ? <p className="text-sm">{t('proposalSideComplete')}</p>
        : <p className="text-sm">{t('proposalMissing', { list: list(side.missing) })}</p>}
    </div>
  );
}

function reasonKey(choice: ApprovalChoice, other: boolean): Key | null {
  if (choice.reason === 'ok') return null;
  if (choice.reason === 'not_required' && other) return 'proposalOtherSide';
  if (choice.reason === 'already') return 'proposalReasonAlready';
  if (choice.reason === 'not_required') return 'proposalReasonNotRequired';
  if (choice.reason === 'review') return 'proposalReasonReview';
  if (choice.reason === 'expired') return 'proposalReasonExpired';
  return 'proposalReasonUnknown';
}

function showTime(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '—';
  return /(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed) ? trimmed : `${trimmed} UTC`;
}

function unwrapObject(result: unknown): unknown {
  if (Array.isArray(result)) return result[0] ?? null;
  return result ?? null;
}

async function readChainTime(call: Call): Promise<{ ms: number; label: string | null; fromNode: boolean }> {
  try {
    const props = await call('get_dynamic_global_properties', []);
    if (props && typeof props === 'object' && 'time' in props) {
      const raw = (props as { time: unknown }).time;
      const ms = parseChainTime(raw);
      if (ms !== null && typeof raw === 'string') return { ms, label: raw.trim(), fromNode: true };
    }
  } catch {
    /* fall back to the device clock */
  }
  return { ms: Date.now(), label: null, fromNode: false };
}

async function loadNames(call: Call, ids: string[]): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  for (let index = 0; index < ids.length; index += BATCH) {
    const slice = ids.slice(index, index + BATCH);
    const result = await call('get_accounts', [slice, false]);
    if (!Array.isArray(result)) throw new Error('节点返回的数据无法识别');
    for (const item of result) {
      if (!item || typeof item !== 'object') continue;
      const id = (item as { id?: unknown }).id;
      const name = (item as { name?: unknown }).name;
      if (typeof id === 'string' && typeof name === 'string' && name) names[id] = name;
    }
  }
  return names;
}

async function loadBook(call: Call, ids: string[]): Promise<{ book: AssetBook; missing: string[] }> {
  const book: AssetBook = {};
  for (let index = 0; index < ids.length; index += BATCH) {
    const slice = ids.slice(index, index + BATCH);
    const result = await call('get_assets', [slice, false]);
    if (!Array.isArray(result)) throw new Error('节点返回的数据无法识别');
    for (const item of result) {
      if (!item || typeof item !== 'object') continue;
      const id = (item as { id?: unknown }).id;
      const precision = (item as { precision?: unknown }).precision;
      const symbol = (item as { symbol?: unknown }).symbol;
      if (typeof id !== 'string' || typeof precision !== 'number' || !Number.isInteger(precision)) continue;
      book[id] = { precision, symbol: typeof symbol === 'string' ? symbol : undefined };
    }
  }
  return { book, missing: ids.filter((id) => !book[id]) };
}
