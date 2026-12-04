import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { BatchTool } from '../useBatchTool.ts';

export function WalletPanel({ tool }: { tool: BatchTool }) {
  return (
    <section className="border-t py-6" aria-labelledby="wallet-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="wallet-heading" className="text-sm font-medium">钱包</h2>
        <p className="text-sm text-muted-foreground">{tool.networkLabel}</p>
      </div>
      {tool.fileProtocol ? (
        <p className="mt-3 text-sm text-destructive">请用 http://127.0.0.1 或 https 打开，file:// 无法连接钱包。</p>
      ) : null}
      {!tool.providerReady && !tool.fileProtocol ? (
        <p className="mt-3 text-sm text-muted-foreground">
          未检测到 CubWallet。
          <a className="ml-2 underline underline-offset-4" href="https://cubwallet.github.io/" target="_blank" rel="noreferrer">安装</a>
        </p>
      ) : null}
      {tool.providerReady && !tool.isCubWallet ? (
        <p className="mt-3 text-sm text-muted-foreground">检测到 window.bitshares，但未标记为 CubWallet。</p>
      ) : null}
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex gap-2">
          <Button type="button" className="h-9" onClick={() => void tool.connect()} disabled={!tool.providerReady || tool.connecting || tool.running}>
            {tool.connecting ? '等待确认' : '连接'}
          </Button>
          <Button type="button" variant="outline" className="h-9" onClick={tool.disconnect} disabled={tool.accounts.length === 0 || tool.running}>
            断开
          </Button>
        </div>
        <div className="min-w-0 flex-1">
          <Label htmlFor="payer">付款账户</Label>
          <select
            id="payer"
            className="mt-1.5 h-9 w-full rounded-lg border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            value={tool.accountId}
            disabled={tool.accounts.length === 0 || tool.running}
            onChange={(event) => tool.setAccountId(event.target.value)}
          >
            {tool.accounts.length === 0 ? <option value="">未连接</option> : null}
            {tool.accounts.map((account) => (
              <option key={account.id} value={account.id}>{account.name}（{account.id}）</option>
            ))}
          </select>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {tool.selectedAccount ? `${tool.selectedAccount.name} · ${tool.selectedAccount.id}` : '未连接'}
        {tool.nodeUrl ? ` · ${tool.nodeUrl}` : ''}
        {tool.assumingMainnet ? ' · 预览按主网' : ''}
      </p>
      {tool.walletError ? <p className="mt-1 text-sm text-destructive" role="status">{tool.walletError}</p> : null}
      {tool.nodeError ? <p className="mt-1 text-sm text-destructive" role="status">{tool.nodeError}</p> : null}
    </section>
  );
}
