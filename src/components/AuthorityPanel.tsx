import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ExpirationChoices } from './ExpirationChoices.tsx';
import {
  authorityText,
  buildAccountAuthorities,
  parseAuthority,
  sameAuthority,
  type Authority,
} from '../lib/authority.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput } from '../lib/expiration.ts';
import { PLACEHOLDER_ACCOUNT, type Operation } from '../lib/ops.ts';
import { proposeOperation } from '../lib/propose.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

type Loaded = {
  id: string;
  name: string;
  memoKey: string;
  owner: Authority;
  active: Authority;
};

function blank(): Authority {
  return { weightThreshold: 1, accountAuths: [], keyAuths: [], addressAuths: [] };
}

export function AuthorityPanel({ tool }: { tool: BatchTool }) {
  const { lang, t, msg } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const show = (code: string) => authorityText(lang, code) === code ? msg(code) : authorityText(lang, code);
  const [accountText, setAccountText] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [owner, setOwner] = useState<Authority>(blank());
  const [active, setActive] = useState<Authority>(blank());
  const [confirmOwner, setConfirmOwner] = useState(false);
  const [confirmUnsafe, setConfirmUnsafe] = useState(false);
  const [asProposal, setAsProposal] = useState(false);
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [preview, setPreview] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);

  async function loadAccount(source = accountText || tool.selectedAccount?.name || tool.accountId) {
    setError(null);
    setPreview('');
    setOperation(null);
    setLoaded(null);
    if (!tool.nodeReady) {
      setError(bi('公共节点还没有连上。', 'The public node is not connected yet.'));
      return;
    }
    const key = source.trim();
    if (!key) return;
    try {
      const found = await tool.queryNode('get_accounts', [[/^1\.2\./.test(key) ? key : key.toLowerCase()], false]) as Array<Record<string, unknown> | null>;
      const object = found[0];
      const ownerAuth = parseAuthority(object?.owner);
      const activeAuth = parseAuthority(object?.active);
      const options = object?.options as { memo_key?: unknown } | undefined;
      if (!object?.id || !ownerAuth || !activeAuth) throw new Error(bi(`账户不存在：${key}`, `Account not found: ${key}`));
      const next = {
        id: String(object.id),
        name: String(object.name ?? object.id),
        memoKey: typeof options?.memo_key === 'string' ? options.memo_key : '',
        owner: ownerAuth,
        active: activeAuth,
      };
      setLoaded(next);
      setOwner(ownerAuth);
      setActive(activeAuth);
      setAccountText(next.name);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  function previewUpdate() {
    setError(null);
    setPreview('');
    setOperation(null);
    setWarnings([]);
    if (!loaded) return;
    const ownerChanged = !sameAuthority(owner, loaded.owner);
    const activeChanged = !sameAuthority(active, loaded.active);
    if (ownerChanged && !confirmOwner) {
      setError(authorityText(lang, 'owner_change'));
      return;
    }
    const built = buildAccountAuthorities({
      account: loaded.id,
      allowPlaceholder: false,
      owner: ownerChanged ? owner : null,
      active: activeChanged ? active : null,
      signerIds: tool.accounts.map((account) => account.id),
      confirmUnsafe,
    });
    if (!built.ok) {
      setError(built.errors.map(show).join(' '));
      return;
    }
    let next = built.operation;
    if (asProposal) {
      const value = expirationChoice === 'custom' ? expirationFromLocalInput(customExpiration) : expirationFromHours(expirationChoice);
      const problem = !value ? '请选择提议到期时间' : expirationError(value);
      if (!value || problem) {
        setError(problem ? msg(problem) : show('unchanged'));
        return;
      }
      const proposed = proposeOperation({
        feePayer: tool.accountId || '',
        allowPlaceholder: !tool.accountId,
        expiration: value,
        operation: next,
      });
      if (!proposed.ok) {
        setError(proposed.errors.map(show).join(' '));
        return;
      }
      next = proposed.operation;
    }
    setWarnings(built.warnings.map((code) => authorityText(lang, code)));
    setOperation(next);
    setPreview(JSON.stringify(next, null, 2));
  }

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{t('navAuthority')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '查看任意账户的活跃权限、所有者权限和备注公钥。修改会生成 account_update。门槛必须大于 0，且不能超过权重总和。如果当前钱包里的账户权重达不到新门槛，必须勾选确认才会生成操作。修改所有者权限前会先显示警告。多签账户常用提案来收集批准。',
          'Look at any account’s active authority, owner authority, and memo key. Edits become account_update. The threshold must be greater than 0 and no more than the total weight. If accounts in this wallet cannot reach the new threshold, you must tick the confirmation before an operation is built. Changing owner authority shows a warning first. Multisig accounts often collect approval with a proposal.',
        )}
      </p>
      <label className="mt-3 block max-w-md text-sm">{bi('账户', 'Account')}
        <input className={inputClass} value={accountText} spellCheck={false} placeholder={tool.selectedAccount?.name || bi('账户名或 1.2.x', 'Name or 1.2.x')} onChange={(event) => setAccountText(event.target.value)} />
      </label>
      <Button type="button" variant="outline" className="mt-3 h-9" onClick={() => void loadAccount()}>{bi('载入账户', 'Load account')}</Button>
      {loaded ? (
        <div className="mt-4 flex flex-col gap-4">
          <p className="text-sm">{loaded.name} ({loaded.id})</p>
          <p className="break-all text-xs text-muted-foreground">{bi('备注公钥', 'Memo key')} {loaded.memoKey || '—'}</p>
          <AuthorityEditor title={bi('所有者权限', 'Owner')} authority={owner} onChange={setOwner} />
          <AuthorityEditor title={bi('活跃权限', 'Active')} authority={active} onChange={setActive} />
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={confirmOwner} onChange={(event) => setConfirmOwner(event.target.checked)} />
            {authorityText(lang, 'owner_change')}
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={confirmUnsafe} onChange={(event) => setConfirmUnsafe(event.target.checked)} />
            {authorityText(lang, 'unsafe')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={asProposal} onChange={(event) => setAsProposal(event.target.checked)} />
            {bi('放进提案', 'Put this in a proposal')}
          </label>
          {asProposal ? <ExpirationChoices choice={expirationChoice} custom={customExpiration} onChoice={setExpirationChoice} onCustom={setCustomExpiration} /> : null}
          <Button type="button" className="h-9 w-fit" onClick={previewUpdate}>{bi('预览', 'Preview')}</Button>
        </div>
      ) : null}
      {warnings.map((item) => <p key={item} className="mt-2 text-sm">{item}</p>)}
      {preview ? (
        <div className="mt-4">
          <h3 className="text-sm font-medium">{t('opPreview')}</h3>
          <pre className="mt-2 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre>
          <Button type="button" className="mt-3 h-9" disabled={!tool.accountId || signing || !operation} onClick={() => void (async () => {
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
          {!tool.accountId ? <p className="mt-2 text-xs text-muted-foreground">{bi(`未连接时提案手续费账户写成 ${PLACEHOLDER_ACCOUNT}。`, `Without a wallet the proposal fee payer is ${PLACEHOLDER_ACCOUNT}.`)}</p> : null}
        </div>
      ) : null}
      {error ? <p className="mt-2 text-sm" role="alert">{error}</p> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs" role="status">txid {txid}</p> : null}
    </section>
  );
}

function AuthorityEditor({ title, authority, onChange }: { title: string; authority: Authority; onChange: (authority: Authority) => void }) {
  const { lang } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  function update(patch: Partial<Authority>) {
    onChange({ ...authority, ...patch });
  }
  return (
    <div className="border p-3">
      <h3 className="text-sm font-medium">{title}</h3>
      <label className="mt-2 block text-sm">{bi('门槛', 'Threshold')}
        <input className={inputClass} value={String(authority.weightThreshold)} onChange={(event) => update({ weightThreshold: Number(event.target.value) })} />
      </label>
      <ItemList label={bi('账户', 'Accounts')} items={authority.accountAuths} placeholder="1.2.x" onChange={(accountAuths) => update({ accountAuths })} />
      <ItemList label={bi('公钥', 'Keys')} items={authority.keyAuths} placeholder="BTS..." onChange={(keyAuths) => update({ keyAuths })} />
    </div>
  );
}

function ItemList({ label, items, placeholder, onChange }: { label: string; items: { id: string; weight: number }[]; placeholder: string; onChange: (items: { id: string; weight: number }[]) => void }) {
  const { lang } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  return (
    <div className="mt-2">
      <p className="text-sm">{label}</p>
      {items.map((item, index) => (
        <div key={`${item.id}-${index}`} className="mt-1 flex gap-2">
          <input className="h-9 min-w-0 flex-1 border bg-card px-3 text-sm" value={item.id} placeholder={placeholder} onChange={(event) => onChange(items.map((entry, itemIndex) => itemIndex === index ? { ...entry, id: event.target.value.trim() } : entry))} />
          <input className="h-9 w-20 border bg-card px-3 text-sm" value={String(item.weight)} onChange={(event) => onChange(items.map((entry, itemIndex) => itemIndex === index ? { ...entry, weight: Number(event.target.value) } : entry))} />
          <Button type="button" variant="outline" className="h-9" onClick={() => onChange(items.filter((_, itemIndex) => itemIndex !== index))}>{bi('删除', 'Remove')}</Button>
        </div>
      ))}
      <Button type="button" variant="outline" className="mt-2 h-8" onClick={() => onChange([...items, { id: '', weight: 1 }])}>{bi('添加', 'Add')}</Button>
    </div>
  );
}
