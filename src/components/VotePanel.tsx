import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ExpirationChoices } from './ExpirationChoices.tsx';
import { expirationError, expirationFromHours, expirationFromLocalInput } from '../lib/expiration.ts';
import { PLACEHOLDER_ACCOUNT, type Operation } from '../lib/ops.ts';
import { proposeOperation } from '../lib/propose.ts';
import { PROXY_TO_SELF, buildVoteUpdate, sortVoteIds, voteText } from '../lib/votes.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

type Candidate = {
  voteId: string;
  name: string;
  votes: string;
  active: boolean;
  kind: 'witness' | 'committee' | 'worker';
  pending: boolean;
};

type Options = Record<string, unknown>;

function asBigText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return '0';
}

function readPairs(result: unknown): Array<{ name: string; id: string }> {
  if (Array.isArray(result)) {
    return result.flatMap((item) => {
      if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string') return [{ name: item[0], id: item[1] }];
      return [];
    });
  }
  if (result && typeof result === 'object') {
    return Object.entries(result as Record<string, unknown>).flatMap(([name, id]) => (
      typeof id === 'string' ? [{ name, id }] : []
    ));
  }
  return [];
}

export function VotePanel({ tool }: { tool: BatchTool }) {
  const { lang, t, msg } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const show = (code: string) => voteText(lang, code) === code ? msg(code) : voteText(lang, code);
  const [accountText, setAccountText] = useState('');
  const [accountId, setAccountId] = useState('');
  const [options, setOptions] = useState<Options | null>(null);
  const [proxy, setProxy] = useState(PROXY_TO_SELF);
  const [numWitness, setNumWitness] = useState('0');
  const [numCommittee, setNumCommittee] = useState('0');
  const [votes, setVotes] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [asProposal, setAsProposal] = useState(false);
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [preview, setPreview] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);

  async function loadAccount(source = accountText || tool.selectedAccount?.name || tool.accountId) {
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
      const found = await tool.queryNode('get_accounts', [[/^1\.2\./.test(key) ? key : key.toLowerCase()], false]) as Array<Record<string, unknown> | null>;
      const account = found[0];
      const next = account?.options as Options | undefined;
      if (!account?.id || !next) throw new Error(bi(`账户不存在：${key}`, `Account not found: ${key}`));
      setAccountId(String(account.id));
      setOptions(next);
      setProxy(typeof next.voting_account === 'string' ? next.voting_account : PROXY_TO_SELF);
      setNumWitness(String(next.num_witness ?? 0));
      setNumCommittee(String(next.num_committee ?? 0));
      setVotes(Array.isArray(next.votes) ? next.votes.filter((id): id is string => typeof id === 'string') : []);
      setAccountText(String(account.name ?? account.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function loadCandidates() {
    setError(null);
    if (!tool.nodeReady) return;
    try {
      const globals = await tool.queryNode('get_global_properties', []) as { active_witnesses?: string[]; active_committee_members?: string[] };
      const activeWitnesses = new Set(globals.active_witnesses ?? []);
      const activeCommittee = new Set(globals.active_committee_members ?? []);
      const witnessPairs = readPairs(await tool.queryNode('lookup_witness_accounts', ['', 200]));
      const committeePairs = readPairs(await tool.queryNode('lookup_committee_member_accounts', ['', 100]));
      const witnessObjects = witnessPairs.length
        ? await tool.queryNode('get_witnesses', [witnessPairs.map((item) => item.id)]) as Array<Record<string, unknown> | null>
        : [];
      const committeeObjects = committeePairs.length
        ? await tool.queryNode('get_committee_members', [committeePairs.map((item) => item.id)]) as Array<Record<string, unknown> | null>
        : [];
      const workers = await tool.queryNode('get_all_workers', [false]) as Array<Record<string, unknown>>;
      const names = new Map<string, string>();
      witnessPairs.forEach((item) => names.set(item.id, item.name));
      committeePairs.forEach((item) => names.set(item.id, item.name));
      const accountIds = workers.map((worker) => String(worker.worker_account ?? '')).filter(Boolean);
      if (accountIds.length) {
        const accounts = await tool.queryNode('get_accounts', [accountIds, false]) as Array<{ id?: string; name?: string } | null>;
        accounts.forEach((account) => {
          if (account?.id && account.name) names.set(account.id, account.name);
        });
      }
      const now = Date.now();
      const list: Candidate[] = [];
      witnessObjects.forEach((witness, index) => {
        if (!witness || typeof witness.vote_id !== 'string') return;
        list.push({
          voteId: witness.vote_id,
          name: names.get(witnessPairs[index]?.id ?? '') ?? witness.vote_id,
          votes: asBigText(witness.total_votes),
          active: activeWitnesses.has(String(witness.id ?? '')),
          kind: 'witness',
          pending: false,
        });
      });
      committeeObjects.forEach((member, index) => {
        if (!member || typeof member.vote_id !== 'string') return;
        list.push({
          voteId: member.vote_id,
          name: names.get(committeePairs[index]?.id ?? '') ?? member.vote_id,
          votes: asBigText(member.total_votes),
          active: activeCommittee.has(String(member.id ?? '')),
          kind: 'committee',
          pending: false,
        });
      });
      for (const worker of Array.isArray(workers) ? workers : []) {
        const begin = Date.parse(`${String(worker.work_begin_date ?? '').replace(' ', 'T')}Z`);
        const end = Date.parse(`${String(worker.work_end_date ?? '').replace(' ', 'T')}Z`);
        if (Number.isFinite(end) && end <= now) continue;
        const pending = Number.isFinite(begin) && begin > now;
        const voteFor = typeof worker.vote_for === 'string' ? worker.vote_for : '';
        if (!voteFor) continue;
        list.push({
          voteId: voteFor,
          name: `${names.get(String(worker.worker_account ?? '')) ?? String(worker.name ?? voteFor)} · for`,
          votes: asBigText(worker.total_votes_for),
          active: !pending,
          kind: 'worker',
          pending,
        });
        if (typeof worker.vote_against === 'string') {
          list.push({
            voteId: worker.vote_against,
            name: `${names.get(String(worker.worker_account ?? '')) ?? String(worker.name ?? worker.vote_against)} · against`,
            votes: asBigText(worker.total_votes_against),
            active: !pending,
            kind: 'worker',
            pending,
          });
        }
      }
      setCandidates(list);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  function toggle(voteId: string) {
    setVotes((current) => current.includes(voteId) ? current.filter((id) => id !== voteId) : [...current, voteId]);
    setPreview('');
    setOperation(null);
  }

  function previewUpdate() {
    setError(null);
    setPreview('');
    setOperation(null);
    if (!options || !accountId) return;
    const built = buildVoteUpdate({
      account: accountId,
      allowPlaceholder: false,
      current: options,
      votingAccount: proxy.trim(),
      numWitness: Number(numWitness),
      numCommittee: Number(numCommittee),
      votes,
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
    setOperation(next);
    setPreview(JSON.stringify(next, null, 2));
  }

  const grouped = {
    witness: candidates.filter((item) => item.kind === 'witness'),
    committee: candidates.filter((item) => item.kind === 'committee'),
    worker: candidates.filter((item) => item.kind === 'worker'),
  };

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{t('navVote')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '查看账户当前的投票和代理。可以勾选见证人、理事会和工人预算（进行中和尚未开始），并设置投票人数。代理填 1.2.5 表示自己投票；填别的账户则把投票权委托出去，自己的选票暂时不计。生成的 account_update 会保留备注公钥和其他选项，选票按类型再按序号排序。可以放进提案。',
          'See an account’s current votes and proxy. Tick witnesses, committee members, and workers (active and not yet started), and set how many of each are voted for. Proxy 1.2.5 means vote directly. Another account delegates voting power, and your own votes do not count until the proxy is cleared. The account_update keeps the memo key and the other options. Votes are sorted by type, then instance. A proposal is available.',
        )}
      </p>
      <label className="mt-3 block max-w-md text-sm">{bi('账户', 'Account')}
        <input className={inputClass} value={accountText} spellCheck={false} placeholder={tool.selectedAccount?.name || bi('账户名或 1.2.x', 'Name or 1.2.x')} onChange={(event) => setAccountText(event.target.value)} />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="h-9" onClick={() => void loadAccount()}>{bi('载入账户', 'Load account')}</Button>
        <Button type="button" variant="outline" className="h-9" onClick={() => void loadCandidates()}>{bi('载入候选人', 'Load candidates')}</Button>
      </div>
      {accountId ? (
        <div className="mt-4">
          <p className="text-sm">{bi('当前选票', 'Current votes')} {sortVoteIds(votes).join(', ') || bi('无', 'none')}</p>
          {proxy !== PROXY_TO_SELF ? <p className="mt-1 text-sm">{bi('已设置代理。在改回 1.2.5 之前，下面的选票不会生效。', 'A proxy is set. These votes do not count until the proxy is 1.2.5 again.')}</p> : null}
          <label className="mt-3 block max-w-md text-sm">{bi('代理，1.2.5 为自己', 'Proxy, 1.2.5 is yourself')}
            <input className={inputClass} value={proxy} onChange={(event) => setProxy(event.target.value)} />
          </label>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-sm">{bi('见证人票数', 'Witness votes')}
              <input className={inputClass} value={numWitness} onChange={(event) => setNumWitness(event.target.value)} />
            </label>
            <label className="text-sm">{bi('理事会票数', 'Committee votes')}
              <input className={inputClass} value={numCommittee} onChange={(event) => setNumCommittee(event.target.value)} />
            </label>
          </div>
          <Button type="button" variant="outline" className="mt-2 h-8" onClick={() => setProxy(PROXY_TO_SELF)}>{bi('改为自己投票', 'Vote directly')}</Button>
          <CandidateList title={bi('见证人', 'Witnesses')} items={grouped.witness} selected={votes} onToggle={toggle} bi={bi} />
          <CandidateList title={bi('理事会', 'Committee')} items={grouped.committee} selected={votes} onToggle={toggle} bi={bi} />
          <CandidateList title={bi('工人预算', 'Workers')} items={grouped.worker} selected={votes} onToggle={toggle} bi={bi} />
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={asProposal} onChange={(event) => setAsProposal(event.target.checked)} />
            {bi('放进提案', 'Put this in a proposal')}
          </label>
          {asProposal ? <ExpirationChoices choice={expirationChoice} custom={customExpiration} onChoice={setExpirationChoice} onCustom={setCustomExpiration} /> : null}
          <Button type="button" className="mt-3 h-9" onClick={previewUpdate}>{bi('预览', 'Preview')}</Button>
        </div>
      ) : null}
      {preview ? (
        <div className="mt-4">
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
          {!tool.accountId ? <p className="mt-2 text-xs text-muted-foreground">{bi(`未连接时提案手续费账户写成 ${PLACEHOLDER_ACCOUNT}。`, `Without a wallet the proposal fee payer is ${PLACEHOLDER_ACCOUNT}.`)}</p> : null}
        </div>
      ) : null}
      {error ? <p className="mt-2 text-sm" role="alert">{error}</p> : null}
      {txid ? <p className="mt-2 break-all font-mono text-xs" role="status">txid {txid}</p> : null}
    </section>
  );
}

function CandidateList({
  title, items, selected, onToggle, bi,
}: {
  title: string;
  items: Candidate[];
  selected: string[];
  onToggle: (voteId: string) => void;
  bi: (zh: string, en: string) => string;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-4">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="mt-2 flex flex-col gap-2">
        {items.map((item) => (
          <li key={item.voteId}>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={selected.includes(item.voteId)} onChange={() => onToggle(item.voteId)} />
              <span>
                <span className="font-medium">{item.name}</span>
                <span className="text-muted-foreground"> · {item.voteId} · {item.votes}</span>
                <span className="block text-xs text-muted-foreground">{item.pending ? bi('尚未开始', 'Not started') : item.active ? bi('在任', 'Active') : bi('不在任', 'Not active')}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
