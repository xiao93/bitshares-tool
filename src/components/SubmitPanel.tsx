import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import type { BatchTool } from '../useBatchTool.ts';

function localDateTimeValue(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

const PRESETS: Array<{ hours: number; label: string }> = [
  { hours: 1, label: '1 小时' },
  { hours: 6, label: '6 小时' },
  { hours: 24, label: '24 小时' },
  { hours: 72, label: '3 天' },
  { hours: 168, label: '7 天' },
];

export function SubmitPanel({ tool }: { tool: BatchTool }) {
  const transferBlock = tool.blockReason('transfer');
  const proposalBlock = tool.blockReason('proposal');
  const minExpiration = localDateTimeValue(new Date(Date.now() + 30 * 60 * 1000));
  const maxExpiration = localDateTimeValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  const memoOnOther = Boolean(
    tool.proposalSource
    && tool.accountId
    && tool.proposalSource.id !== tool.accountId
    && tool.rows.some((row) => row.status === 'ok' && row.memo),
  );

  return (
    <section className="border-t py-6" aria-labelledby="submit-heading">
      <h2 id="submit-heading" className="text-sm font-medium">提交</h2>

      <div className="mt-4">
        <h3 className="text-sm">直接转账</h3>
        <p className="mt-1 text-sm text-muted-foreground">从当前账户转出。每次钱包确认最多 10 笔。{tool.validCount > 0 ? `约 ${tool.directBatches} 次。` : ''}</p>
        <Button type="button" className="mt-2 h-9" disabled={Boolean(transferBlock)} onClick={() => tool.openConfirm('transfer')}>
          {tool.hasSuccess && tool.batchMode === 'transfer' ? '继续剩余转账' : '签名并广播'}
        </Button>
        {transferBlock ? <p className="mt-1 text-xs text-muted-foreground">{transferBlock}</p> : null}
      </div>

      <div className="mt-6">
        <h3 className="text-sm">提议</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          一次确认最多 100 笔，拆成若干个最多 10 笔的提案。手续费由当前账户支付，转出要等来源账户批准。
          {tool.validCount > 0 ? `约 ${tool.proposalBatches} 次。` : ''}
        </p>
        <div className="mt-3 max-w-md">
          <Label htmlFor="proposal-from">转出账户</Label>
          <input
            id="proposal-from"
            className="mt-1.5 h-9 w-full rounded-lg border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            placeholder="留空则使用当前账户。可填账户名或 1.2.x"
            value={tool.proposalSourceText}
            disabled={tool.running}
            onChange={(event) => tool.setProposalSourceText(event.target.value)}
          />
          {tool.proposalSourceChecking ? <p className="mt-1 text-xs text-muted-foreground">正在核对转出账户</p> : null}
          {tool.proposalSource ? (
            <p className="mt-1 text-xs text-muted-foreground">
              转出 {tool.proposalSource.name}（{tool.proposalSource.id}）。手续费仍由{tool.selectedAccount ? ` ${tool.selectedAccount.name}` : '当前账户'}支付。
            </p>
          ) : null}
          {tool.proposalSourceError ? <p className="mt-1 text-xs text-destructive">{tool.proposalSourceError}</p> : null}
          {memoOnOther ? <p className="mt-1 text-xs text-muted-foreground">备注要用来源账户的备注私钥加密。该账户不在这个钱包里时，请去掉备注。</p> : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="提议有效期">
          {PRESETS.map((preset) => (
            <Button
              key={preset.hours}
              type="button"
              variant={tool.expirationChoice === preset.hours ? 'default' : 'outline'}
              className="h-8"
              aria-pressed={tool.expirationChoice === preset.hours}
              onClick={() => tool.setExpirationChoice(preset.hours)}
              disabled={tool.running}
            >
              {preset.label}
            </Button>
          ))}
          <Button
            type="button"
            variant={tool.expirationChoice === 'custom' ? 'default' : 'outline'}
            className="h-8"
            aria-pressed={tool.expirationChoice === 'custom'}
            onClick={() => tool.setExpirationChoice('custom')}
            disabled={tool.running}
          >
            自定义
          </Button>
        </div>
        {tool.expirationChoice === 'custom' ? (
          <input
            id="expiration"
            type="datetime-local"
            className="mt-2 h-9 max-w-xs rounded-lg border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            min={minExpiration}
            max={maxExpiration}
            value={tool.customExpiration}
            onChange={(event) => tool.setCustomExpiration(event.target.value)}
            disabled={tool.running}
          />
        ) : null}
        {tool.expirationPreview.error ? <p className="mt-1 text-xs text-destructive">{tool.expirationPreview.error}</p> : (
          tool.expirationPreview.local ? <p className="mt-1 text-xs text-muted-foreground">到期 {tool.expirationPreview.local}</p> : null
        )}
        <Button type="button" variant="secondary" className="mt-3 h-9" disabled={Boolean(proposalBlock)} onClick={() => tool.openConfirm('proposal')}>
          {tool.hasSuccess && tool.batchMode === 'proposal' ? '继续剩余提议' : '签名并广播提议'}
        </Button>
        {proposalBlock ? <p className="mt-1 text-xs text-muted-foreground">{proposalBlock}</p> : null}
      </div>
      {tool.submitError ? <p className="mt-3 text-sm text-destructive" role="status">{tool.submitError}</p> : null}

      <Dialog open={tool.confirm !== null} onOpenChange={(open) => { if (!open) tool.closeConfirm(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{tool.confirm?.mode === 'proposal' ? '发起提议' : '直接转账'}</DialogTitle>
            <DialogDescription>
              {tool.confirm?.continuing
                ? `已成功的确认会跳过。还要确认 ${tool.confirm.remaining} 次。`
                : `共 ${tool.confirm?.batchCount ?? 0} 次钱包确认。`}
            </DialogDescription>
          </DialogHeader>
          {tool.confirm ? (
            <div className="space-y-1 text-sm">
              <p>下一次：{tool.confirm.nextCount} 笔</p>
              {tool.confirm.mode === 'proposal' ? (
                <>
                  <p>这次会创建 {tool.confirm.proposalCount} 个提案，每个最多 10 笔。</p>
                  <p>手续费：{tool.confirm.feePayerName}（{tool.confirm.feePayerId}）</p>
                  <p>转出：{tool.confirm.transferFromName}（{tool.confirm.transferFromId}），批准后才会动这笔资金。</p>
                </>
              ) : (
                <p>从 {tool.confirm.feePayerName}（{tool.confirm.feePayerId}）直接转出。</p>
              )}
              {tool.totals.length > 0 ? <p>合计：{tool.totals.map((total) => `${total.display} ${total.symbol}`).join('，')}</p> : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={tool.closeConfirm}>返回</Button>
            <Button type="button" onClick={() => void tool.runConfirmed()}>打开钱包</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
