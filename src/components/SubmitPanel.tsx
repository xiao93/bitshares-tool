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
  const minExpiration = localDateTimeValue(new Date(Date.now() + 30 * 60 * 1000));
  const maxExpiration = localDateTimeValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  const transferBlock = tool.blockReason('transfer');
  const proposalBlock = tool.blockReason('proposal');
  const continuingTransfer = tool.hasSuccess && tool.batchMode === 'transfer';
  const continuingProposal = tool.hasSuccess && tool.batchMode === 'proposal';

  return (
    <section className="rounded-2xl border bg-card/90 p-4 shadow-sm sm:p-5" aria-labelledby="submit-heading">
      <p className="text-xs font-medium tracking-[0.16em] text-muted-foreground">04</p>
      <h2 id="submit-heading" className="mt-1 font-serif text-2xl">提交</h2>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
        超过 10 笔会拆开。每一批都会单独弹出 CubWallet 确认窗口，确认后才广播。某一批失败或被拒绝后，后面的批次不再提交。
      </p>

      <fieldset className="mt-4">
        <legend className="text-sm font-medium">提议有效期</legend>
        <p className="mt-1 text-sm text-muted-foreground">只在「发起提议」时使用。默认从提交时起 24 小时，范围是 30 分钟到 30 天。</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {PRESETS.map((preset) => (
            <Button
              key={preset.hours}
              type="button"
              variant={tool.expirationChoice === preset.hours ? 'default' : 'outline'}
              className="h-9"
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
            className="h-9"
            aria-pressed={tool.expirationChoice === 'custom'}
            onClick={() => tool.setExpirationChoice('custom')}
            disabled={tool.running}
          >
            自定义
          </Button>
        </div>
        {tool.expirationChoice === 'custom' ? (
          <div className="mt-3 max-w-xs">
            <Label htmlFor="expiration">到期时间（本机时区）</Label>
            <input
              id="expiration"
              type="datetime-local"
              className="mt-1.5 h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              min={minExpiration}
              max={maxExpiration}
              value={tool.customExpiration}
              onChange={(event) => tool.setCustomExpiration(event.target.value)}
              disabled={tool.running}
            />
          </div>
        ) : null}
        {tool.expirationPreview.value ? (
          <p className="mt-2 text-sm text-muted-foreground">
            预计到期：{tool.expirationPreview.local}（本地）· {tool.expirationPreview.utc}
          </p>
        ) : null}
        {tool.expirationPreview.error ? <p className="mt-1 text-sm text-destructive">{tool.expirationPreview.error}</p> : null}
      </fieldset>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border bg-background/70 p-4">
          <h3 className="font-medium">直接批量转账</h3>
          <p className="mt-1 text-sm text-muted-foreground">钱包确认后，资金从付款账户直接转出。</p>
          <Button type="button" className="mt-3 h-10 w-full" disabled={Boolean(transferBlock)} onClick={() => tool.openConfirm('transfer')}>
            {continuingTransfer ? '继续提交剩余转账' : '签名并广播转账'}
          </Button>
          {transferBlock ? <p className="mt-2 text-xs text-muted-foreground">{transferBlock}</p> : null}
        </div>
        <div className="rounded-xl border bg-background/70 p-4">
          <h3 className="font-medium">发起提议</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            只创建提案，不会立刻转出。提案要等付款账户（或它的权限方）批准后才会执行。
          </p>
          <Button type="button" variant="secondary" className="mt-3 h-10 w-full" disabled={Boolean(proposalBlock)} onClick={() => tool.openConfirm('proposal')}>
            {continuingProposal ? '继续发起剩余提议' : '签名并广播提议'}
          </Button>
          {proposalBlock ? <p className="mt-2 text-xs text-muted-foreground">{proposalBlock}</p> : null}
        </div>
      </div>
      {tool.submitError ? <p className="mt-3 text-sm text-destructive" role="status">{tool.submitError}</p> : null}

      <Dialog open={tool.confirm !== null} onOpenChange={(open) => { if (!open) tool.closeConfirm(); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{tool.confirm?.mode === 'proposal' ? '确认发起提议' : '确认批量转账'}</DialogTitle>
            <DialogDescription>
              {tool.confirm?.continuing
                ? `已成功的批次会跳过。接下来还要在钱包里确认 ${tool.confirm.remaining} 批。`
                : `接下来会依次弹出 ${tool.confirm?.batchCount ?? 0} 次钱包确认。每确认一次，才广播这一批。`}
            </DialogDescription>
          </DialogHeader>
          {tool.confirm ? (
            <div className="space-y-2 text-sm">
              <p>付款账户：{tool.selectedAccount ? `${tool.selectedAccount.name}（${tool.selectedAccount.id}）` : '未选择'}</p>
              <p>网络：{tool.networkLabel}</p>
              <p>有效转账：{tool.validCount} 笔，共 {tool.confirm.batchCount} 批</p>
              {tool.totals.length > 0 ? (
                <p>
                  合计：
                  {tool.totals.map((total) => `${total.display} ${total.symbol}`).join('，')}
                </p>
              ) : null}
              {tool.confirm.mode === 'proposal' && tool.confirm.expiration ? <p>提议到期（UTC）：{tool.confirm.expiration}</p> : null}
              <p className="text-muted-foreground">手续费由 CubWallet 向节点查询后填入，以确认窗口里的内容为准。本页不保存私钥。</p>
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={tool.closeConfirm}>返回修改</Button>
            <Button type="button" onClick={() => void tool.runConfirmed()}>打开钱包确认</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
