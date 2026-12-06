import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ExpirationChoices } from './ExpirationChoices.tsx';
import { formatInteger } from '../lib/amount.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput } from '../lib/expiration.ts';
import {
  CANCEL_CHARGING_SECONDS,
  CHARGING_STEP_SECONDS,
  LOCK_FOREVER_STEP_SECONDS,
  LOCK_FOREVER_STEPS,
  TICKET_TYPES,
  allowedVestingWithdraw,
  btsAmount,
  buildTicketCreate,
  buildTicketUpdate,
  buildVestingWithdrawals,
  lockText,
  parseVestingPolicy,
  ticketStatusName,
  ticketTypeName,
  ticketValueMultiplier,
  type TicketTypeName,
  type VestingPolicy,
} from '../lib/lock.ts';
import { proposalCreateOperation, type Operation } from '../lib/ops.ts';
import { accountOrPlaceholder } from '../lib/propose.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

type TicketRow = {
  id: string;
  amount: string;
  currentType: TicketTypeName;
  targetType: TicketTypeName;
  status: string;
  value: string;
  nextUpdate: string;
};

type VestingRow = {
  id: string;
  assetId: string;
  symbol: string;
  precision: number;
  balance: bigint;
  allowed: bigint;
  policy: VestingPolicy;
  selected: boolean;
};

function human(amount: bigint | string, precision: number): string {
  const text = formatInteger(typeof amount === 'bigint' ? amount.toString() : amount, precision);
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

function days(seconds: number): string {
  return String(seconds / 86400);
}

export function LockPanel({ tool }: { tool: BatchTool }) {
  const { lang, t, msg } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const show = (code: string) => lockText(lang, code) === code ? msg(code) : lockText(lang, code);
  const [accountId, setAccountId] = useState('');
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [vesting, setVesting] = useState<VestingRow[]>([]);
  const [head, setHead] = useState('');
  const [target, setTarget] = useState<TicketTypeName>('lock_180_days');
  const [createAmount, setCreateAmount] = useState('1');
  const [confirmForever, setConfirmForever] = useState(false);
  const [picked, setPicked] = useState('');
  const [newTarget, setNewTarget] = useState<TicketTypeName>('liquid');
  const [splitAmount, setSplitAmount] = useState('');
  const [asProposal, setAsProposal] = useState(false);
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [preview, setPreview] = useState('');
  const [operations, setOperations] = useState<Operation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);

  const account = tool.accountId || accountId;

  async function load() {
    setError(null);
    setPreview('');
    setOperations([]);
    const id = tool.accountId || accountId;
    if (!id) {
      setError(bi('先连接钱包，或填写 1.2.x。', 'Connect a wallet, or enter 1.2.x.'));
      return;
    }
    if (!tool.nodeReady) {
      setError(bi('公共节点还没有连上。', 'The public node is not connected yet.'));
      return;
    }
    try {
      const props = await tool.queryNode('get_dynamic_global_properties', []) as { time?: string };
      const nowSeconds = Math.trunc(Date.parse(`${String(props.time ?? '').replace(' ', 'T')}Z`) / 1000);
      setHead(String(props.time ?? ''));
      const ticketList = await tool.queryNode('get_tickets_by_account', [id]) as Array<Record<string, unknown>>;
      setTickets((Array.isArray(ticketList) ? ticketList : []).flatMap((item) => {
        const currentType = ticketTypeName(item.current_type);
        const targetType = ticketTypeName(item.target_type);
        const amount = item.amount as { amount?: unknown } | undefined;
        if (!currentType || !targetType || typeof item.id !== 'string') return [];
        return [{
          id: item.id,
          amount: String(amount?.amount ?? item.amount ?? '0'),
          currentType,
          targetType,
          status: ticketStatusName(item.status),
          value: String(item.value ?? '0'),
          nextUpdate: String(item.next_auto_update_time ?? ''),
        }];
      }));
      const vestList = await tool.queryNode('get_vesting_balances', [id]) as Array<Record<string, unknown>>;
      const rows = Array.isArray(vestList) ? vestList : [];
      const assetIds = [...new Set(rows.map((item) => String((item.balance as { asset_id?: string } | undefined)?.asset_id ?? '')).filter(Boolean))];
      const assets = assetIds.length ? await tool.queryNode('get_assets', [assetIds, false]) as Array<{ id?: string; symbol?: string; precision?: number } | null> : [];
      const symbols = new Map(assets.filter((asset) => asset?.id).map((asset) => [String(asset!.id), asset!]));
      setVesting(rows.flatMap((item) => {
        const balance = item.balance as { amount?: unknown; asset_id?: string } | undefined;
        const policy = parseVestingPolicy(item.policy);
        if (!policy || typeof item.id !== 'string' || !balance?.asset_id) return [];
        const amount = BigInt(String(balance.amount ?? '0'));
        const asset = symbols.get(balance.asset_id);
        return [{
          id: item.id,
          assetId: balance.asset_id,
          symbol: asset?.symbol ?? balance.asset_id,
          precision: Number(asset?.precision ?? 5),
          balance: amount,
          allowed: Number.isFinite(nowSeconds) ? allowedVestingWithdraw(policy, amount, nowSeconds) : 0n,
          policy,
          selected: false,
        }];
      }));
      if (!picked && Array.isArray(ticketList) && ticketList[0] && typeof ticketList[0].id === 'string') setPicked(ticketList[0].id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  function expirationValue(): { value: string | null; error: string | null } {
    const value = expirationChoice === 'custom' ? expirationFromLocalInput(customExpiration) : expirationFromHours(expirationChoice);
    if (!value) return { value: null, error: '请选择提议到期时间' };
    return { value, error: expirationError(value) };
  }

  function publish(ops: Operation[]) {
    let finalOps = ops;
    if (asProposal) {
      const expiration = expirationValue();
      if (!expiration.value || expiration.error) {
        setError(expiration.error ? msg(expiration.error) : show('none'));
        return;
      }
      const payer = accountOrPlaceholder(tool.accountId || '', !tool.accountId);
      if (!payer) {
        setError(show('account'));
        return;
      }
      finalOps = [proposalCreateOperation(payer, expiration.value, ops)];
    }
    setOperations(finalOps);
    setPreview(JSON.stringify(finalOps.length === 1 ? finalOps[0] : finalOps, null, 2));
  }

  const ticket = tickets.find((item) => item.id === picked) ?? null;

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{t('navLock')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          `锁仓票从 liquid 开始，每 ${days(CHARGING_STEP_SECONDS)} 天升一档，直到目标。降档或取消充能：取消充能等 ${days(CANCEL_CHARGING_SECONDS)} 天；从更高档降一级时，降到 liquid 或 180 天档要等 180 天，降到 360 天档要等 360 天。lock_forever 一旦成为当前类型就不能再改，本金不能取回。投票权重（v2）是数量乘以 0、2、4、8、8。归属余额按链上 linear、CDD、instant 规则，用区块时间计算现在能提取的数量。`,
          `A new ticket starts as liquid and steps up every ${days(CHARGING_STEP_SECONDS)} days until the target. Downgrades: cancelling a charge waits ${days(CANCEL_CHARGING_SECONDS)} days; stepping down to liquid or the 180-day type waits 180 days, and stepping down to the 360-day type waits 360 days. Once the current type is lock_forever it can never be updated and the BTS cannot be returned. Voting value (v2) is the amount times 0, 2, 4, 8, or 8. Vesting uses the chain linear, CDD, and instant formulas at the head block time.`,
        )}
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        {bi(
          `永久锁仓的投票权重会分 ${LOCK_FOREVER_STEPS} 步、每 ${days(LOCK_FOREVER_STEP_SECONDS)} 天衰减，但数量本身不会解锁。`,
          `Forever-lock voting power decays in ${LOCK_FOREVER_STEPS} steps of ${days(LOCK_FOREVER_STEP_SECONDS)} days, but the amount itself never unlocks.`,
        )}
      </p>
      {!tool.accountId ? (
        <label className="mt-3 block max-w-md text-sm">{bi('账户 1.2.x', 'Account 1.2.x')}
          <input className={inputClass} value={accountId} onChange={(event) => setAccountId(event.target.value.trim())} />
        </label>
      ) : <p className="mt-3 text-sm">{tool.selectedAccount?.name ?? tool.accountId}</p>}
      <Button type="button" variant="outline" className="mt-3 h-9" onClick={() => void load()}>{bi('读取', 'Load')}</Button>
      {head ? <p className="mt-2 text-xs text-muted-foreground">{bi(`区块时间 ${head}`, `Head time ${head}`)}</p> : null}
      <ul className="mt-3 flex flex-col gap-2">
        {tickets.map((item) => (
          <li key={item.id}>
            <button type="button" className={`w-full border px-3 py-2 text-left text-sm ${picked === item.id ? 'border-primary' : ''}`} onClick={() => setPicked(item.id)}>
              <span className="font-medium">{item.id}</span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {human(item.amount, 5)} BTS · {item.status} · {item.currentType} → {item.targetType} · {bi('权重', 'value')} {human(item.value, 5)} · {item.nextUpdate}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-4 border p-3">
        <h3 className="text-sm font-medium">{bi('新建锁仓票', 'Create ticket')}</h3>
        <label className="mt-2 block text-sm">{bi('目标', 'Target')}
          <select className={inputClass} value={target} onChange={(event) => setTarget(event.target.value as TicketTypeName)}>
            {TICKET_TYPES.filter((type) => type !== 'liquid').map((type) => <option key={type} value={type}>{type} · ×{ticketValueMultiplier(type)}</option>)}
          </select>
        </label>
        <label className="mt-2 block text-sm">{bi('BTS 数量', 'BTS amount')}
          <input className={inputClass} value={createAmount} onChange={(event) => setCreateAmount(event.target.value)} />
        </label>
        {target === 'lock_forever' ? (
          <label className="mt-2 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={confirmForever} onChange={(event) => setConfirmForever(event.target.checked)} />
            {bi('我知道 lock_forever 成为当前类型后不能撤销，本金不能取回。', 'I understand that lock_forever cannot be undone once it is the current type, and the BTS cannot be returned.')}
          </label>
        ) : null}
        <Button type="button" className="mt-3 h-9" disabled={target === 'lock_forever' && !confirmForever} onClick={() => {
          setError(null);
          const amount = btsAmount(createAmount);
          if (!amount) {
            setError(show('amount'));
            return;
          }
          const built = buildTicketCreate({ account: account || '', allowPlaceholder: !tool.accountId, target, amount });
          if (!built.ok) {
            setError(built.errors.map(show).join(' '));
            return;
          }
          publish([built.operation]);
        }}>{bi('预览新建', 'Preview create')}</Button>
      </div>
      {ticket ? (
        <div className="mt-4 border p-3">
          <h3 className="text-sm font-medium">{bi(`更新 ${ticket.id}`, `Update ${ticket.id}`)}</h3>
          <label className="mt-2 block text-sm">{bi('新目标，liquid 开始解锁', 'New target, liquid starts unlocking')}
            <select className={inputClass} value={newTarget} onChange={(event) => setNewTarget(event.target.value as TicketTypeName)}>
              {TICKET_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
          </label>
          <label className="mt-2 block text-sm">{bi('拆出数量，留空则整张更新', 'Amount to split, blank updates the whole ticket')}
            <input className={inputClass} value={splitAmount} onChange={(event) => setSplitAmount(event.target.value)} />
          </label>
          <Button type="button" variant="outline" className="mt-3 h-9" disabled={ticket.currentType === 'lock_forever'} onClick={() => {
            setError(null);
            const amount = splitAmount.trim() ? btsAmount(splitAmount) : null;
            if (splitAmount.trim() && !amount) {
              setError(show('split'));
              return;
            }
            const built = buildTicketUpdate({
              account: account || '',
              allowPlaceholder: !tool.accountId,
              ticket: ticket.id,
              currentType: ticket.currentType,
              currentTarget: ticket.targetType,
              newTarget,
              ticketAmount: ticket.amount,
              amountForNew: amount,
            });
            if (!built.ok) {
              setError(built.errors.map(show).join(' '));
              return;
            }
            publish([built.operation]);
          }}>{bi('预览更新', 'Preview update')}</Button>
        </div>
      ) : null}
      <div className="mt-4">
        <h3 className="text-sm font-medium">{bi('归属余额', 'Vesting balances')}</h3>
        <ul className="mt-2 flex flex-col gap-2">
          {vesting.map((row) => (
            <li key={row.id} className="border px-3 py-2 text-sm">
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" disabled={row.allowed <= 0n} checked={row.selected} onChange={(event) => setVesting((current) => current.map((item) => item.id === row.id ? { ...item, selected: event.target.checked } : item))} />
                <span>
                  <span className="font-medium">{row.id}</span> · {row.policy.kind}
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {bi('余额', 'Balance')} {human(row.balance, row.precision)} {row.symbol} · {bi('可提取', 'Withdrawable')} {human(row.allowed, row.precision)}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <Button type="button" className="mt-3 h-9" disabled={!vesting.some((row) => row.selected && row.allowed > 0n)} onClick={() => {
          setError(null);
          const built = buildVestingWithdrawals({
            owner: account || '',
            allowPlaceholder: !tool.accountId,
            rows: vesting.filter((row) => row.selected).map((row) => ({
              id: row.id, amount: row.allowed.toString(), assetId: row.assetId, allowed: row.allowed,
            })),
          });
          if (!built.ok) {
            setError(built.errors.map(show).join(' '));
            return;
          }
          publish(built.operations);
        }}>{bi('预览提取', 'Preview withdrawal')}</Button>
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={asProposal} onChange={(event) => setAsProposal(event.target.checked)} />
        {bi('放进提案', 'Put this in a proposal')}
      </label>
      {asProposal ? <ExpirationChoices choice={expirationChoice} custom={customExpiration} onChoice={setExpirationChoice} onCustom={setCustomExpiration} /> : null}
      {preview ? (
        <div className="mt-4">
          <h3 className="text-sm font-medium">{t('opPreview')}</h3>
          <pre className="mt-2 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre>
          <Button type="button" className="mt-3 h-9" disabled={!tool.accountId || signing} onClick={() => void (async () => {
            if (!tool.accountId || operations.length === 0) return;
            setSigning(true);
            try {
              const signed = await tool.signOperations(operations);
              setTxid(signed.txid);
              await load();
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
