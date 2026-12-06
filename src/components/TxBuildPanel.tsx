import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ExpirationChoices } from './ExpirationChoices.tsx';
import { toInteger } from '../lib/amount.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput } from '../lib/expiration.ts';
import { proposalCreateOperation, type Operation } from '../lib/ops.ts';
import { accountOrPlaceholder } from '../lib/propose.ts';
import {
  MAX_TX_BYTES,
  MAX_TX_OPS,
  TX_TEMPLATES,
  blankOperationBody,
  operationNames,
  optionalFieldDefaults,
  transactionByteSize,
  validateOperation,
} from '../lib/txbuild.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'h-8 min-w-0 flex-1 border bg-card px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring';
const ACCOUNT_FIELDS = new Set(['from', 'to', 'account', 'issuer', 'seller', 'owner', 'payer', 'registrar', 'referrer', 'bidder', 'publisher', 'redeemer', 'borrower', 'fee_paying_account', 'funding_account', 'issue_to_account', 'new_issuer', 'witness_account', 'committee_member_account', 'authorizing_account', 'account_to_upgrade', 'deposit_to_account']);

type Item = { key: string; name: string; body: unknown };

let nextKey = 1;
function makeKey(): string {
  nextKey += 1;
  return `op-${nextKey}`;
}

function isAssetAmount(value: unknown): value is { amount: unknown; asset_id: unknown } {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && 'amount' in value && 'asset_id' in value && Object.keys(value).length <= 3);
}

function setAt(value: unknown, path: (string | number)[], next: unknown): unknown {
  if (path.length === 0) return next;
  const [head, ...rest] = path;
  if (Array.isArray(value)) {
    const copy = value.slice();
    copy[Number(head)] = setAt(value[Number(head)], rest, next);
    return copy;
  }
  const record = value && typeof value === 'object' ? { ...(value as Record<string, unknown>) } : {};
  record[String(head)] = setAt(record[String(head)], rest, next);
  return record;
}

function removeAt(value: unknown, path: (string | number)[]): unknown {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  if (rest.length === 0) {
    if (Array.isArray(value)) return value.filter((_, index) => index !== Number(head));
    const record = { ...(value as Record<string, unknown>) };
    delete record[String(head)];
    return record;
  }
  return setAt(value, [head], removeAt(Array.isArray(value) ? value[Number(head)] : (value as Record<string, unknown>)[String(head)], rest));
}

export function TxBuildPanel({ tool }: { tool: BatchTool }) {
  const { lang, t, msg } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const names = useMemo(() => operationNames(), []);
  const [choice, setChoice] = useState(names[0] ?? 'transfer');
  const [items, setItems] = useState<Item[]>([]);
  const [jsonText, setJsonText] = useState('[]');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [asProposal, setAsProposal] = useState(false);
  const [reviewSeconds, setReviewSeconds] = useState('');
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [preview, setPreview] = useState('');
  const [operations, setOperations] = useState<Operation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);

  function writeItems(next: Item[]) {
    setItems(next);
    setJsonText(JSON.stringify(next.map((item) => [item.name, item.body]), null, 2));
    setJsonError(null);
  }

  function onJson(text: string) {
    setJsonText(text);
    try {
      const value = JSON.parse(text);
      if (!Array.isArray(value)) throw new Error(bi('需要一个操作数组。', 'An operation array is required.'));
      const next = value.map((entry, index) => {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[1] || typeof entry[1] !== 'object' || Array.isArray(entry[1])) {
          throw new Error(bi(`第 ${index + 1} 个操作格式不对。`, `Operation ${index + 1} is not [name, body].`));
        }
        return { key: makeKey(), name: entry[0], body: entry[1] };
      });
      setItems(next);
      setJsonError(null);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setJsonError(message.startsWith('需要') || message.startsWith('第') || message.startsWith('An ') || message.startsWith('Operation ')
        ? message
        : bi(`JSON 不合法：${message}`, `Invalid JSON: ${message}`));
    }
  }

  function updateBody(key: string, body: unknown) {
    writeItems(items.map((item) => item.key === key ? { ...item, body } : item));
  }

  const size = items.length > 0 && !jsonError
    ? transactionByteSize(items.map((item) => [item.name, item.body as Record<string, unknown>]))
    : null;

  async function resolveAccount(key: string, path: (string | number)[], current: string) {
    if (!tool.nodeReady) return;
    const query = /^1\.2\./.test(current.trim()) ? current.trim() : current.trim().toLowerCase();
    const found = await tool.queryNode('get_accounts', [[query], false]) as Array<{ id?: string } | null>;
    if (!found[0]?.id) {
      setError(bi(`账户不存在：${current}`, `Account not found: ${current}`));
      return;
    }
    const item = items.find((entry) => entry.key === key);
    if (!item) return;
    updateBody(key, setAt(item.body, path, String(found[0].id)));
  }

  async function applyHumanAmount(key: string, path: (string | number)[], human: string, symbol: string) {
    if (!tool.nodeReady) return;
    const assetKey = /^1\.3\./.test(symbol.trim()) ? symbol.trim() : symbol.trim().toUpperCase();
    const found = await tool.queryNode('get_assets', [[assetKey], false]) as Array<{ id?: string; precision?: number } | null>;
    const asset = found[0];
    if (!asset?.id || !Number.isInteger(asset.precision)) {
      setError(bi(`资产不存在：${symbol}`, `Asset not found: ${symbol}`));
      return;
    }
    let amount: string;
    try {
      amount = toInteger(human, Number(asset.precision));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      return;
    }
    const item = items.find((entry) => entry.key === key);
    if (!item) return;
    updateBody(key, setAt(item.body, path, { amount, asset_id: String(asset.id) }));
  }

  function prepare() {
    setError(null);
    setPreview('');
    setOperations([]);
    if (jsonError) {
      setError(jsonError);
      return;
    }
    if (items.length === 0) {
      setError(bi('先添加操作。', 'Add an operation first.'));
      return;
    }
    if (items.length > MAX_TX_OPS) {
      setError(bi(`一次最多 ${MAX_TX_OPS} 个操作。`, `At most ${MAX_TX_OPS} operations.`));
      return;
    }
    for (const item of items) {
      const problem = validateOperation(item.name, item.body);
      if (problem) {
        setError(`${item.name}: ${problem}`);
        return;
      }
    }
    const ops = items.map((item) => [item.name, item.body as Record<string, unknown>] as Operation);
    const sized = transactionByteSize(ops);
    if (!sized.ok) {
      setError(sized.error);
      return;
    }
    if (sized.bytes > MAX_TX_BYTES) {
      setError(bi(`序列化后 ${sized.bytes} 字节，超过 ${MAX_TX_BYTES}。`, `Serialized size ${sized.bytes} exceeds ${MAX_TX_BYTES}.`));
      return;
    }
    let finalOps = ops;
    if (asProposal) {
      const expiration = expirationChoice === 'custom' ? expirationFromLocalInput(customExpiration) : expirationFromHours(expirationChoice);
      const problem = !expiration ? '请选择提议到期时间' : expirationError(expiration);
      if (!expiration || problem) {
        setError(problem ? msg(problem) : '');
        return;
      }
      const payer = accountOrPlaceholder(tool.accountId || '', !tool.accountId);
      if (!payer) return;
      const proposal = proposalCreateOperation(payer, expiration, ops);
      if (reviewSeconds.trim()) {
        const seconds = Number(reviewSeconds);
        if (!Number.isInteger(seconds) || seconds <= 0) {
          setError(bi('审核期秒数必须是正整数。', 'Review period seconds must be a positive integer.'));
          return;
        }
        (proposal[1] as { review_period_seconds?: number }).review_period_seconds = seconds;
      }
      finalOps = [proposal];
    }
    setOperations(finalOps);
    setPreview(JSON.stringify(finalOps.length === 1 ? finalOps[0] : finalOps, null, 2));
  }

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{t('navTx')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          `从协议里的操作类型拼一笔交易。账户可以填名字或 1.2.x，金额可以填可读数量和符号，再解析成链上整数。表单和 JSON 会互相更新。用 bitsharesjs 做序列化检查。一次最多 ${MAX_TX_OPS} 个操作，序列化后不能超过 ${MAX_TX_BYTES} 字节。可以包进 proposal_create。未连接时提案手续费账户写成 1.2.x。`,
          `Build one transaction from the protocol operation list. Accounts accept a name or 1.2.x, and amounts accept a human number plus a symbol. The form and the JSON stay in sync. Serialization is checked with bitsharesjs. A transaction holds at most ${MAX_TX_OPS} operations and ${MAX_TX_BYTES} serialized bytes. It can be wrapped in proposal_create. Without a wallet the proposal fee payer is 1.2.x.`,
        )}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <select className="h-9 max-w-full border bg-card px-2 text-sm" value={choice} onChange={(event) => setChoice(event.target.value)}>
          {names.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <Button type="button" className="h-9" onClick={() => writeItems([...items, { key: makeKey(), name: choice, body: blankOperationBody(choice) }])}>{bi('添加', 'Add')}</Button>
        {Object.keys(TX_TEMPLATES).map((name) => (
          <Button key={name} type="button" variant="outline" className="h-9" onClick={() => writeItems([...items, { key: makeKey(), name, body: structuredClone(TX_TEMPLATES[name]) }])}>{name}</Button>
        ))}
      </div>
      <div className="mt-4 flex flex-col gap-3">
        {items.map((item, index) => {
          const problem = validateOperation(item.name, item.body);
          return (
            <article key={item.key} className="border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-medium">{index + 1}. {item.name}</h3>
                <Button type="button" variant="outline" className="h-8" disabled={index === 0} onClick={() => {
                  const next = items.slice();
                  [next[index - 1], next[index]] = [next[index], next[index - 1]];
                  writeItems(next);
                }}>{bi('上移', 'Up')}</Button>
                <Button type="button" variant="outline" className="h-8" disabled={index === items.length - 1} onClick={() => {
                  const next = items.slice();
                  [next[index + 1], next[index]] = [next[index], next[index + 1]];
                  writeItems(next);
                }}>{bi('下移', 'Down')}</Button>
                <Button type="button" variant="outline" className="h-8" onClick={() => writeItems(items.filter((entry) => entry.key !== item.key))}>{bi('删除', 'Remove')}</Button>
              </div>
              <JsonValue root={item.body} path={[]} suggestions={optionalFieldDefaults(item.name)} onChange={(body) => updateBody(item.key, body)} onResolveAccount={(path, current) => void resolveAccount(item.key, path, current)} onAmount={(path, human, symbol) => void applyHumanAmount(item.key, path, human, symbol)} />
              {problem ? <p className="mt-2 text-xs" role="alert">{problem}</p> : <p className="mt-2 text-xs text-muted-foreground">{bi('可以序列化。', 'Serializes.')}</p>}
            </article>
          );
        })}
      </div>
      <label className="mt-4 block text-sm">{bi('整笔操作 JSON', 'Operation list JSON')}
        <textarea className="mt-1.5 min-h-40 w-full border bg-card p-3 font-mono text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring" value={jsonText} spellCheck={false} onChange={(event) => onJson(event.target.value)} />
      </label>
      {jsonError ? <p className="mt-1 text-xs" role="alert">{jsonError}</p> : null}
      <p className="mt-2 text-xs text-muted-foreground">
        {items.length} / {MAX_TX_OPS}
        {size && size.ok ? ` · ${size.bytes} / ${MAX_TX_BYTES} bytes` : ''}
        {size && !size.ok ? ` · ${size.error}` : ''}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="h-9" onClick={() => void navigator.clipboard.writeText(jsonText)}>{bi('复制 JSON', 'Copy JSON')}</Button>
        <Button type="button" variant="outline" className="h-9" onClick={() => download('operations.json', jsonText)}>{bi('导出', 'Export')}</Button>
        <label className="inline-flex h-9 cursor-pointer items-center border px-3 text-sm">
          {bi('导入', 'Import')}
          <input className="sr-only" type="file" accept="application/json,.json" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => onJson(String(reader.result ?? ''));
            reader.readAsText(file, 'utf-8');
          }} />
        </label>
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={asProposal} onChange={(event) => setAsProposal(event.target.checked)} />
        {bi('包进提案', 'Wrap in a proposal')}
      </label>
      {asProposal ? (
        <>
          <ExpirationChoices choice={expirationChoice} custom={customExpiration} onChoice={setExpirationChoice} onCustom={setCustomExpiration} />
          <label className="mt-2 block max-w-xs text-sm">{bi('审核期秒数，可留空', 'Review period seconds, optional')}
            <input className={`${inputClass} mt-1.5 w-full`} value={reviewSeconds} onChange={(event) => setReviewSeconds(event.target.value)} />
          </label>
        </>
      ) : null}
      <Button type="button" className="mt-3 h-9" onClick={prepare}>{bi('预览', 'Preview')}</Button>
      {preview ? (
        <div className="mt-3">
          <h3 className="text-sm font-medium">{t('opPreview')}</h3>
          <pre className="mt-2 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre>
          <Button type="button" className="mt-3 h-9" disabled={!tool.accountId || signing} onClick={() => void (async () => {
            if (!tool.accountId || operations.length === 0) return;
            setSigning(true);
            try {
              const signed = await tool.signOperations(operations);
              setTxid(signed.txid);
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : String(caught));
            } finally {
              setSigning(false);
            }
          })()}>{signing ? t('connecting') : t('signTransfer')}</Button>
        </div>
      ) : null}
      {error ? <p className="mt-2 text-sm" role="alert">{error}</p> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs" role="status">txid {txid}</p> : null}
    </section>
  );
}

function JsonValue({
  root, path, suggestions, onChange, onResolveAccount, onAmount,
}: {
  root: unknown;
  path: (string | number)[];
  suggestions?: Record<string, unknown>;
  onChange: (value: unknown) => void;
  onResolveAccount: (path: (string | number)[], current: string) => void;
  onAmount: (path: (string | number)[], human: string, symbol: string) => void;
}) {
  const { lang } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const value = getAt(root, path);
  const field = String(path[path.length - 1] ?? '');
  if (Array.isArray(value)) {
    return (
      <div className="mt-2 border-l pl-2">
        <p className="text-xs text-muted-foreground">{field || bi('数组', 'array')}</p>
        {value.map((_, index) => (
          <div key={index} className="mt-1">
            <JsonValue root={root} path={[...path, index]} onChange={onChange} onResolveAccount={onResolveAccount} onAmount={onAmount} />
            <Button type="button" variant="outline" className="mt-1 h-7" onClick={() => onChange(removeAt(root, [...path, index]))}>{bi('删除这项', 'Remove item')}</Button>
          </div>
        ))}
        <Button type="button" variant="outline" className="mt-1 h-7" onClick={() => onChange(setAt(root, path, [...value, '']))}>{bi('加一项', 'Add item')}</Button>
      </div>
    );
  }
  if (isAssetAmount(value)) {
    return (
      <AssetAmountField label={field} amount={String(value.amount ?? '')} assetId={String(value.asset_id ?? '')} onApply={(human, symbol) => onAmount(path, human, symbol)} />
    );
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return (
      <div className={path.length ? 'mt-2 border-l pl-2' : 'mt-2'}>
        {field ? <p className="text-xs text-muted-foreground">{field}</p> : null}
        {Object.keys(record).map((key) => (
          <div key={key}>
            <JsonValue root={root} path={[...path, key]} onChange={onChange} onResolveAccount={onResolveAccount} onAmount={onAmount} />
            {key !== 'fee' ? <Button type="button" variant="outline" className="mt-1 h-7" onClick={() => onChange(removeAt(root, [...path, key]))}>{bi(`去掉 ${key}`, `Remove ${key}`)}</Button> : null}
          </div>
        ))}
        {path.length === 0 && suggestions ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.keys(suggestions).filter((key) => !(key in record)).map((key) => (
              <Button key={key} type="button" variant="outline" className="h-7" onClick={() => onChange(setAt(root, [key], structuredClone(suggestions[key])))}>{bi(`加上 ${key}`, `Add ${key}`)}</Button>
            ))}
          </div>
        ) : (
          <AddField onAdd={(key) => onChange(setAt(root, [...path, key], ''))} />
        )}
      </div>
    );
  }
  if (typeof value === 'boolean') {
    return (
      <label className="mt-2 flex items-center gap-2 text-xs">
        <input type="checkbox" checked={value} onChange={(event) => onChange(setAt(root, path, event.target.checked))} />
        {field}
      </label>
    );
  }
  const text = value == null ? '' : String(value);
  return (
    <label className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <span className="w-28 shrink-0">{field}</span>
      <input className={inputClass} value={text} onChange={(event) => onChange(setAt(root, path, castPrimitive(event.target.value, value)))} />
      {ACCOUNT_FIELDS.has(field) ? <Button type="button" variant="outline" className="h-8" onClick={() => onResolveAccount(path, text)}>{bi('解析账户', 'Resolve account')}</Button> : null}
    </label>
  );
}

function AssetAmountField({ label, amount, assetId, onApply }: { label: string; amount: string; assetId: string; onApply: (human: string, symbol: string) => void }) {
  const { lang } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const [human, setHuman] = useState('');
  const [symbol, setSymbol] = useState('');
  return (
    <div className="mt-2 text-xs">
      <p className="text-muted-foreground">{label} · {amount} / {assetId}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        <input className={inputClass} value={human} placeholder={bi('数量', 'amount')} onChange={(event) => setHuman(event.target.value)} />
        <input className={`${inputClass} max-w-32`} value={symbol} placeholder={bi('符号', 'symbol')} onChange={(event) => setSymbol(event.target.value)} />
        <Button type="button" variant="outline" className="h-8" onClick={() => onApply(human, symbol)}>{bi('换算', 'Convert')}</Button>
      </div>
    </div>
  );
}

function castPrimitive(text: string, previous: unknown): unknown {
  if (typeof previous === 'boolean') return text === 'true';
  if (typeof previous === 'number' && text.trim() !== '' && Number.isFinite(Number(text))) return Number(text);
  return text;
}

function getAt(value: unknown, path: (string | number)[]): unknown {
  return path.reduce<unknown>((current, key) => {
    if (Array.isArray(current)) return current[Number(key)];
    if (current && typeof current === 'object') return (current as Record<string, unknown>)[String(key)];
    return undefined;
  }, value);
}

function AddField({ onAdd }: { onAdd: (key: string) => void }) {
  const { lang } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const [name, setName] = useState('');
  return (
    <div className="mt-2 flex gap-2">
      <input className={inputClass} value={name} placeholder={bi('可选字段名', 'optional field')} onChange={(event) => setName(event.target.value)} />
      <Button type="button" variant="outline" className="h-8" onClick={() => {
        const key = name.trim();
        if (!key) return;
        onAdd(key);
        setName('');
      }}>{bi('加字段', 'Add field')}</Button>
    </div>
  );
}

function download(filename: string, text: string) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
