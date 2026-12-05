import { useCallback, useEffect, useRef, useState } from 'react';
import { parseCsv, type ParsedRow } from './lib/csv.ts';
import { batchSize, chunkItems, PROPOSAL_BATCH } from './lib/chunk.ts';
import { errorMessage } from './lib/errors.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput, formatExpiration } from './lib/expiration.ts';
import { MAINNET_CHAIN_ID, networkOf } from './lib/networks.ts';
import { NodeClient, type ChainReader } from './lib/node.ts';
import { operationsForChunk, PLACEHOLDER_ACCOUNT, previewNextBatch, type Operation, type SubmitMode } from './lib/ops.ts';
import { pollProposalIds } from './lib/proposal.ts';
import { assignChunks, localPreview, lookupAccount, resolveRows, totalsByAsset, type ResolvedRow } from './lib/rows.ts';
import {
  readProvider,
  requestAccountAccess,
  requestChain,
  requestKnownAccounts,
  signAndBroadcast,
  type BitsharesProvider,
  type ChainInfo,
  type WalletAccount,
} from './lib/wallet.ts';

export type ChunkStatus = 'pending' | 'awaiting' | 'success' | 'failed' | 'skipped';

export type ChunkState = {
  index: number;
  count: number;
  rows: ResolvedRow[];
  payer: string;
  transferFrom: string;
  transferFromName: string;
  proposalCount: number;
  status: ChunkStatus;
  txid?: string;
  broadcasted?: boolean;
  proposalIds?: string[];
  proposalNote?: string;
  error?: string;
  expiration?: string | null;
};

export type ConfirmState = {
  mode: SubmitMode;
  expiration: string | null;
  continuing: boolean;
  batchCount: number;
  remaining: number;
  nextCount: number;
  proposalCount: number;
  feePayerName: string;
  feePayerId: string;
  transferFromName: string;
  transferFromId: string;
};

const PROPOSAL_WAIT = '交易已广播。提案编号要等它进入区块后才能查到，可以稍后重新查询。';

export function useBatchTool() {
  const providerRef = useRef<BitsharesProvider | null>(null);
  const nodeRef = useRef<NodeClient | null>(null);
  const parsedRef = useRef<ParsedRow[]>([]);
  const chainIdRef = useRef(MAINNET_CHAIN_ID);
  const nodeReadyRef = useRef(false);
  const runningRef = useRef(false);
  const batchIdRef = useRef(0);
  const resolveTicket = useRef(0);

  const [providerReady, setProviderReady] = useState(false);
  const [isCubWallet, setIsCubWallet] = useState(false);
  const [chain, setChain] = useState<ChainInfo | null>(null);
  const [accounts, setAccounts] = useState<WalletAccount[]>([]);
  const [accountId, setAccountId] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [nodeSession, setNodeSession] = useState<{ chainId: string; url: string | null; ready: boolean; error: string | null }>({
    chainId: '',
    url: null,
    ready: false,
    error: null,
  });

  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [rows, setRows] = useState<ResolvedRow[]>([]);
  const [resolvedChainId, setResolvedChainId] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [proposalSourceText, setProposalSourceText] = useState('');
  const [proposalSource, setProposalSource] = useState<{ id: string; name: string } | null>(null);
  const [proposalSourceError, setProposalSourceError] = useState<string | null>(null);
  const [proposalSourceChecking, setProposalSourceChecking] = useState(false);
  const [apiPing, setApiPing] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [running, setRunning] = useState(false);
  const [chunks, setChunks] = useState<ChunkState[]>([]);
  const [batchMode, setBatchMode] = useState<SubmitMode | null>(null);
  const [batchNetwork, setBatchNetwork] = useState<string | null>(null);
  const [batchPayer, setBatchPayer] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);

  const fileProtocol = window.location.protocol === 'file:';
  const activeChainId = chain?.chainId ?? MAINNET_CHAIN_ID;
  const knownNetwork = networkOf(activeChainId);
  const networkLabel = knownNetwork?.label ?? (chain ? `未知网络（${chain.network || 'chain id 无法识别'}）` : 'BitShares 主网');
  const assumingMainnet = chain === null;

  const rememberAccounts = useCallback((list: WalletAccount[]) => {
    setAccounts(list);
    setAccountId((current) => (list.some((account) => account.id === current) ? current : (list[0]?.id ?? '')));
  }, []);

  const resolveNow = useCallback(async (reader: ChainReader, nextRows: ParsedRow[], expectedChainId: string) => {
    const ticket = resolveTicket.current + 1;
    resolveTicket.current = ticket;
    const snapshot = nextRows.map((row) => row.id).join('\n');
    setResolving(true);
    setResolveError(null);
    setRows(localPreview(nextRows));
    try {
      const resolved = await resolveRows(reader, nextRows);
      const currentSnapshot = parsedRef.current.map((row) => row.id).join('\n');
      if (ticket !== resolveTicket.current || chainIdRef.current !== expectedChainId || currentSnapshot !== snapshot) return;
      setRows(resolved);
      setResolvedChainId(expectedChainId);
    } catch (error) {
      const currentSnapshot = parsedRef.current.map((row) => row.id).join('\n');
      if (ticket !== resolveTicket.current || chainIdRef.current !== expectedChainId || currentSnapshot !== snapshot) return;
      const message = errorMessage(error);
      setResolveError(message);
      setResolvedChainId(expectedChainId);
      setRows(localPreview(nextRows).map((row) => (
        row.status === 'checking' ? { ...row, status: 'error', message: `核对失败：${message}` } : row
      )));
    } finally {
      if (ticket === resolveTicket.current) setResolving(false);
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    const listeners: Array<[string, (...args: unknown[]) => void]> = [];

    const pullSilent = async (provider: BitsharesProvider) => {
      try {
        const info = await requestChain(provider);
        if (disposed) return;
        setChain(info);
        const list = await requestKnownAccounts(provider);
        if (disposed) return;
        rememberAccounts(list);
        setWalletError(null);
      } catch (error) {
        if (!disposed) setWalletError(errorMessage(error));
      }
    };

    const bind = (provider: BitsharesProvider) => {
      providerRef.current = provider;
      setProviderReady(true);
      setIsCubWallet(provider.isCubWallet === true);
      const onLock = () => {
        setAccounts([]);
        setAccountId('');
        setWalletError('钱包已锁定。解锁后会重新读取已授权账户。');
      };
      const onUnlock = () => {
        setWalletError(null);
        void pullSilent(provider);
      };
      const onChain = () => {
        setAccounts([]);
        setAccountId('');
        void pullSilent(provider);
      };
      const pairs: Array<[string, (...args: unknown[]) => void]> = [
        ['lock', onLock],
        ['unlock', onUnlock],
        ['chainChanged', onChain],
      ];
      for (const [event, handler] of pairs) {
        provider.on?.(event, handler);
        listeners.push([event, handler]);
      }
      void pullSilent(provider);
    };

    const existing = readProvider();
    if (existing) bind(existing);
    const onInit = () => {
      const provider = readProvider();
      if (!disposed && provider && provider !== providerRef.current) bind(provider);
    };
    window.addEventListener('bitshares#initialized', onInit);
    return () => {
      disposed = true;
      window.removeEventListener('bitshares#initialized', onInit);
      const provider = providerRef.current;
      if (provider?.removeListener) {
        for (const [event, handler] of listeners) provider.removeListener(event, handler);
      }
    };
  }, [rememberAccounts]);

  useEffect(() => {
    chainIdRef.current = activeChainId;
    parsedRef.current = parsed;
  }, [activeChainId, parsed]);

  useEffect(() => {
    const network = networkOf(activeChainId);
    if (!network) return;
    const client = new NodeClient(network.urls, activeChainId);
    nodeRef.current = client;
    let cancelled = false;
    nodeReadyRef.current = false;
    client.connect().then(() => {
      if (cancelled) return;
      nodeReadyRef.current = true;
      setNodeSession({ chainId: activeChainId, url: client.url, ready: true, error: null });
      if (parsedRef.current.length > 0) void resolveNow(client, parsedRef.current, activeChainId);
      else setResolving(false);
    }).catch((error: unknown) => {
      if (cancelled) return;
      nodeReadyRef.current = false;
      setResolving(false);
      setNodeSession({ chainId: activeChainId, url: null, ready: false, error: errorMessage(error) });
    });
    return () => {
      cancelled = true;
      resolveTicket.current += 1;
      nodeReadyRef.current = false;
      client.close();
      if (nodeRef.current === client) nodeRef.current = null;
    };
  }, [activeChainId, resolveNow]);

  useEffect(() => {
    const ready = nodeSession.chainId === activeChainId && nodeSession.ready && networkOf(activeChainId) !== null;
    if (!ready) {
      setApiPing(null);
      return;
    }
    let cancelled = false;
    const measure = async () => {
      const client = nodeRef.current;
      if (!client) return;
      try {
        const ms = await client.ping();
        if (!cancelled) setApiPing(ms);
      } catch {
        if (!cancelled) setApiPing(null);
      }
    };
    void measure();
    const timer = window.setInterval(() => void measure(), 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [nodeSession, activeChainId]);

  useEffect(() => {
    const text = proposalSourceText.trim();
    if (!text) return;
    const client = nodeRef.current;
    if (!client || !nodeReadyRef.current) {
      setProposalSource(null);
      setProposalSourceChecking(true);
      setProposalSourceError(null);
      return;
    }
    let cancelled = false;
    setProposalSourceChecking(true);
    const timer = window.setTimeout(() => {
      void lookupAccount(client, text).then((account) => {
        if (cancelled) return;
        setProposalSource(account);
        setProposalSourceError(null);
        setProposalSourceChecking(false);
      }).catch((error: unknown) => {
        if (cancelled) return;
        setProposalSource(null);
        setProposalSourceError(errorMessage(error));
        setProposalSourceChecking(false);
      });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [proposalSourceText, activeChainId, nodeSession]);

  useEffect(() => {
    if (!running) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [running]);

  const selectedAccount = accounts.find((account) => account.id === accountId) ?? null;
  const nodeMatches = nodeSession.chainId === activeChainId && knownNetwork !== null;
  const nodeUrl = nodeMatches ? nodeSession.url : null;
  const nodeReady = nodeMatches && nodeSession.ready;
  const nodeError = knownNetwork === null
    ? '当前网络没有配置公共查询节点，无法把账户名解析成编号。'
    : nodeMatches
      ? nodeSession.error
      : null;
  const shownRows = parsed.length === 0
    ? []
    : resolvedChainId === activeChainId
      ? rows
      : localPreview(parsed);
  const validRows = shownRows.filter((row) => row.status === 'ok');
  const invalidCount = shownRows.filter((row) => row.status === 'error').length;
  const checkingCount = shownRows.filter((row) => row.status === 'checking').length;
  const hasSuccess = chunks.some((chunk) => chunk.status === 'success');
  const totals = totalsByAsset(shownRows);

  function currentExpiration(): { value: string | null; error: string | null } {
    if (expirationChoice === 'custom') {
      if (!customExpiration) return { value: null, error: '请选择提议到期时间' };
      const value = expirationFromLocalInput(customExpiration);
      if (!value) return { value: null, error: '到期时间无效' };
      return { value, error: expirationError(value) };
    }
    const value = expirationFromHours(expirationChoice);
    return { value, error: expirationError(value) };
  }

  const expiration = currentExpiration();
  const expirationPreview = {
    ...expiration,
    ...(expiration.value ? formatExpiration(expiration.value) : { utc: '', local: '' }),
  };

  function blockReason(mode: SubmitMode): string | null {
    if (fileProtocol) return '浏览器不会向 file:// 页面注入钱包。请用 http://127.0.0.1 或 https 打开。';
    if (!providerReady) return '还没有检测到 CubWallet。';
    if (!accountId) return '请先连接钱包，并选择付款账户。';
    if (running) return '正在等待钱包确认，请留在此页。';
    if (parsed.length === 0) return '请先上传 CSV。';
    if (resolving || checkingCount > 0) return '正在向公共节点核对账户和资产。';
    if (invalidCount > 0) return '还有无效行。请删除或改掉后再提交。';
    if (validRows.length === 0) return '没有可以提交的转账。';
    if (!knownNetwork) return '钱包所在网络无法解析账户名，已停止提交。';
    if (hasSuccess && chunks.every((chunk) => chunk.status === 'success')) return '这批名单已经全部提交。';
    if (hasSuccess && batchMode && batchMode !== mode) return '请沿用已经开始的方式，完成剩余批次。';
    if (hasSuccess && batchPayer && accountId !== batchPayer) return '请把付款账户改回开始提交时的那个账户，再继续剩余批次。';
    if (mode === 'proposal' && proposalSourceText.trim()) {
      if (proposalSourceChecking) return '正在核对转出账户';
      if (proposalSourceError) return proposalSourceError;
      if (!proposalSource) return '请先确认转出账户存在';
    }
    if (mode === 'proposal' && hasSuccess) {
      const expectedFrom = chunks.find((chunk) => chunk.transferFrom)?.transferFrom;
      const currentFrom = proposalSource?.id ?? accountId;
      if (expectedFrom && currentFrom !== expectedFrom) return '请把转出账户改回开始提交时的账户，再继续剩余批次。';
    }
    if (mode === 'proposal' && expiration.error) return expiration.error;
    return null;
  }

  async function connect() {
    const provider = providerRef.current ?? readProvider();
    if (!provider) {
      setWalletError('没有检测到 CubWallet。请安装扩展，并用 http://127.0.0.1 或 https 打开本页。');
      return;
    }
    providerRef.current = provider;
    setProviderReady(true);
    setIsCubWallet(provider.isCubWallet === true);
    setConnecting(true);
    setWalletError(null);
    try {
      const list = await requestAccountAccess(provider);
      rememberAccounts(list);
      const info = await requestChain(provider);
      setChain(info);
      if (list.length === 0) setWalletError('钱包没有返回授权账户。请至少选择一个账户。');
    } catch (error) {
      setWalletError(errorMessage(error));
    } finally {
      setConnecting(false);
    }
  }

  function disconnect() {
    setAccounts([]);
    setAccountId('');
    setWalletError('已在本页断开。钱包里的站点授权还在，可以在 CubWallet 的设置里撤销。');
  }

  function resetBatch() {
    batchIdRef.current += 1;
    setChunks([]);
    setBatchMode(null);
    setBatchNetwork(null);
    setBatchPayer(null);
    setLocked(false);
    setConfirm(null);
  }

  function loadText(text: string, name: string) {
    const result = parseCsv(text);
    if (!result.ok) {
      setParseError(result.error);
      return;
    }
    setParseError(null);
    setSubmitError(null);
    setFileName(name);
    setParsed(result.rows);
    parsedRef.current = result.rows;
    resetBatch();
    const client = nodeRef.current;
    if (client && nodeReadyRef.current) void resolveNow(client, result.rows, chainIdRef.current);
    else setRows(localPreview(result.rows));
  }

  function failParse(message: string) {
    setParseError(message);
  }

  function removeRow(id: string) {
    if (running || locked) return;
    setParsed((current) => {
      const next = current.filter((row) => row.id !== id);
      parsedRef.current = next;
      if (next.length === 0) setFileName(null);
      return next;
    });
    setRows((current) => assignChunks(current.filter((row) => row.id !== id)));
  }

  function removeInvalid() {
    if (running || locked) return;
    const bad = new Set(shownRows.filter((row) => row.status === 'error').map((row) => row.id));
    setParsed((current) => {
      const next = current.filter((row) => !bad.has(row.id));
      parsedRef.current = next;
      if (next.length === 0) setFileName(null);
      return next;
    });
    setRows((current) => assignChunks(current.filter((row) => row.status !== 'error')));
  }

  function retryResolve() {
    const client = nodeRef.current;
    if (!client || !nodeReadyRef.current) {
      setResolveError(nodeError ?? '公共节点还没有连上');
      return;
    }
    void resolveNow(client, parsedRef.current, chainIdRef.current);
  }

  function openConfirm(mode: SubmitMode) {
    const reason = blockReason(mode);
    if (reason) {
      setSubmitError(reason);
      return;
    }
    const continuing = hasSuccess;
    const size = batchSize(mode);
    const batchCount = continuing ? chunks.length : Math.ceil(validRows.length / size);
    const remaining = continuing ? chunks.filter((chunk) => chunk.status !== 'success').length : batchCount;
    const nextChunk = continuing ? chunks.find((chunk) => chunk.status !== 'success') : undefined;
    const nextCount = nextChunk ? nextChunk.count : Math.min(size, validRows.length);
    const transferFromId = mode === 'proposal' ? (proposalSource?.id ?? accountId) : accountId;
    const transferFromName = mode === 'proposal'
      ? (proposalSource?.name ?? selectedAccount?.name ?? accountId)
      : (selectedAccount?.name ?? accountId);
    setSubmitError(null);
    setConfirm({
      mode,
      expiration: mode === 'proposal' ? expiration.value : null,
      continuing,
      batchCount,
      remaining,
      nextCount,
      proposalCount: mode === 'proposal' ? Math.ceil(nextCount / PROPOSAL_BATCH) : 0,
      feePayerId: accountId,
      feePayerName: selectedAccount?.name ?? accountId,
      transferFromId,
      transferFromName,
    });
  }

  function closeConfirm() {
    if (runningRef.current) return;
    setConfirm(null);
  }

  async function runConfirmed() {
    const pending = confirm;
    const provider = providerRef.current;
    const payer = accountId;
    if (!pending || !provider || !payer || runningRef.current) return;
    runningRef.current = true;
    setConfirm(null);
    setRunning(true);
    setSubmitError(null);
    setBatchMode(pending.mode);
    setBatchNetwork(networkLabel);
    setBatchPayer(payer);

    let working: ChunkState[];
    if (pending.continuing) {
      working = chunks.map((chunk) => (
        chunk.status === 'success' ? chunk : { ...chunk, status: 'pending', error: undefined }
      ));
    } else {
      batchIdRef.current += 1;
      const transferFrom = pending.transferFromId;
      const transferFromName = pending.transferFromName;
      working = chunkItems(validRows, batchSize(pending.mode)).map((group, index) => ({
        index,
        count: group.length,
        rows: group.map((row) => ({ ...row })),
        payer,
        transferFrom,
        transferFromName,
        proposalCount: pending.mode === 'proposal' ? Math.ceil(group.length / PROPOSAL_BATCH) : 0,
        status: 'pending' as const,
        expiration: pending.expiration,
      }));
    }
    const batchId = batchIdRef.current;
    setChunks(working.map((chunk) => ({ ...chunk })));

    try {
      for (let index = 0; index < working.length; index += 1) {
        if (working[index].status === 'success') continue;
        working[index] = { ...working[index], status: 'awaiting', error: undefined };
        setChunks(working.map((chunk) => ({ ...chunk })));
        try {
          const operations = operationsForChunk(
            pending.mode,
            working[index].payer,
            working[index].transferFrom,
            working[index].rows,
            pending.expiration,
          );
          const result = await signAndBroadcast(provider, operations);
          working[index] = {
            ...working[index],
            status: 'success',
            txid: result.txid,
            broadcasted: result.broadcasted,
            proposalIds: [],
            expiration: pending.expiration,
            error: undefined,
          };
          setChunks(working.map((chunk) => ({ ...chunk })));
          setLocked(true);
          if (pending.mode === 'proposal' && result.broadcasted && pending.expiration) {
            const chunkIndex = working[index].index;
            const snapshot = working[index].rows;
            const reader = nodeRef.current;
            const expirationTime = pending.expiration;
            const transferFrom = working[index].transferFrom;
            const expected = working[index].proposalCount;
            if (reader) {
              void pollProposalIds(reader, transferFrom, expirationTime, transferFrom, chunkItems(snapshot, PROPOSAL_BATCH), {
                cancelled: () => batchIdRef.current !== batchId,
              }).then((ids) => {
                if (batchIdRef.current !== batchId) return;
                setChunks((current) => current.map((chunk) => {
                  if (chunk.index !== chunkIndex) return chunk;
                  return ids.length > 0 && ids.length === expected
                    ? { ...chunk, proposalIds: ids, proposalNote: undefined }
                    : { ...chunk, proposalIds: ids, proposalNote: ids.length > 0 ? `已查到 ${ids.length} / ${expected} 个提案编号。${PROPOSAL_WAIT}` : PROPOSAL_WAIT };
                }));
              });
            }
          }
        } catch (error) {
          working[index] = { ...working[index], status: 'failed', error: errorMessage(error) };
          for (let rest = index + 1; rest < working.length; rest += 1) {
            if (working[rest].status !== 'success') working[rest] = { ...working[rest], status: 'skipped' };
          }
          setChunks(working.map((chunk) => ({ ...chunk })));
          break;
        }
      }
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }

  async function refreshProposal(index: number) {
    const chunk = chunks.find((item) => item.index === index);
    const reader = nodeRef.current;
    if (!chunk?.expiration || !reader) return;
    setChunks((current) => current.map((item) => (
      item.index === index ? { ...item, proposalNote: '正在查询提案编号…' } : item
    )));
    const ids = await pollProposalIds(reader, chunk.transferFrom, chunk.expiration, chunk.transferFrom, chunkItems(chunk.rows, PROPOSAL_BATCH), {
      attempts: 3,
      pause: () => new Promise((resolve) => setTimeout(resolve, 2000)),
    });
    setChunks((current) => current.map((item) => {
      if (item.index !== index) return item;
      const complete = ids.length > 0 && ids.length === item.proposalCount;
      return complete
        ? { ...item, proposalIds: ids, proposalNote: undefined }
        : { ...item, proposalIds: ids, proposalNote: ids.length > 0 ? `已查到 ${ids.length} / ${item.proposalCount} 个提案编号。可以稍后再查。` : '还没有查到提案编号。交易可能尚未进入区块，可以稍后再查。' };
    }));
  }

  function clearResults() {
    resetBatch();
  }

  function previewOperations(mode: SubmitMode): {
    ok: true;
    operations: Operation[];
    feePayer: string;
    transferFrom: string;
    expiration: string | null;
    placeholder: boolean;
    rowCount: number;
    proposalCount: number;
  } | { ok: false; error: string } {
    if (checkingCount > 0) return { ok: false, error: '正在向公共节点核对账户和资产。' };
    if (invalidCount > 0) return { ok: false, error: '还有无效行。请删除或改掉后再提交。' };
    if (hasSuccess && chunks.every((chunk) => chunk.status === 'success')) return { ok: false, error: '这批名单已经全部提交。' };
    if (hasSuccess && batchMode && batchMode !== mode) return { ok: false, error: '请沿用已经开始的方式，完成剩余批次。' };
    const sourceRows = hasSuccess
      ? (chunks.find((chunk) => chunk.status !== 'success')?.rows ?? [])
      : validRows;
    if (sourceRows.length === 0) return { ok: false, error: '没有可以提交的转账。' };
    if (mode === 'proposal' && proposalSourceText.trim()) {
      if (proposalSourceChecking) return { ok: false, error: '正在核对转出账户' };
      if (proposalSourceError) return { ok: false, error: proposalSourceError };
      if (!proposalSource) return { ok: false, error: '请先确认转出账户存在' };
    }
    if (mode === 'proposal' && expiration.error) return { ok: false, error: expiration.error ?? '到期时间无效' };
    const feePayer = accountId || PLACEHOLDER_ACCOUNT;
    const transferFrom = mode === 'proposal' ? (proposalSource?.id ?? feePayer) : feePayer;
    try {
      const operations = previewNextBatch({
        mode,
        validRows: sourceRows,
        feePayer,
        transferFrom,
        expiration: mode === 'proposal' ? expiration.value : null,
      });
      const rowCount = Math.min(sourceRows.length, batchSize(mode));
      return {
        ok: true,
        operations,
        feePayer,
        transferFrom,
        expiration: mode === 'proposal' ? expiration.value : null,
        placeholder: feePayer === PLACEHOLDER_ACCOUNT,
        rowCount,
        proposalCount: mode === 'proposal' ? operations.length : 0,
      };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async function queryNode(method: string, params: unknown[]) {
    return queryApi('database', method, params);
  }

  async function queryApi(api: string, method: string, params: unknown[]) {
    const client = nodeRef.current;
    if (!client || !nodeReadyRef.current) throw new Error('公共节点还没有连上');
    return client.callApi(api, method, params);
  }

  async function signOperations(operations: Operation[]) {
    const provider = providerRef.current;
    if (!provider) throw new Error('还没有检测到 CubWallet。');
    return signAndBroadcast(provider, operations);
  }

  return {
    fileProtocol,
    providerReady,
    isCubWallet,
    chain,
    networkLabel,
    assumingMainnet,
    accounts,
    accountId,
    setAccountId,
    selectedAccount,
    connecting,
    walletError,
    nodeUrl,
    nodeError,
    nodeReady,
    apiPing,
    connect,
    disconnect,
    fileName,
    parseError,
    failParse,
    rows: shownRows,
    resolving,
    resolveError,
    validCount: validRows.length,
    invalidCount,
    checkingCount,
    chunkCount: hasSuccess ? chunks.length : Math.ceil(validRows.length / batchSize('transfer')),
    directBatches: Math.ceil(validRows.length / batchSize('transfer')),
    proposalBatches: Math.ceil(validRows.length / batchSize('proposal')),
    proposalSourceText,
    setProposalSourceText: (value: string) => {
      setProposalSourceText(value);
      if (!value.trim()) {
        setProposalSource(null);
        setProposalSourceError(null);
        setProposalSourceChecking(false);
      }
    },
    proposalSource,
    proposalSourceError,
    proposalSourceChecking,
    totals,
    loadText,
    removeRow,
    removeInvalid,
    retryResolve,
    expirationChoice,
    setExpirationChoice,
    customExpiration,
    setCustomExpiration,
    expirationPreview,
    submitError,
    confirm,
    openConfirm,
    previewOperations,
    closeConfirm,
    runConfirmed,
    queryNode,
    queryApi,
    signOperations,
    running,
    chunks,
    batchMode,
    batchNetwork,
    batchPayer,
    locked,
    hasSuccess,
    refreshProposal,
    clearResults,
    blockReason,
  };
}

export type BatchTool = ReturnType<typeof useBatchTool>;
