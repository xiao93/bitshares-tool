import { WalletIcon } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { BatchTool } from '../useBatchTool.ts';

export function WalletPanel({ tool }: { tool: BatchTool }) {
  const status = !tool.providerReady
    ? '未检测到钱包'
    : tool.selectedAccount
      ? `${tool.selectedAccount.name}`
      : tool.isCubWallet
        ? '已检测到 CubWallet'
        : '已检测到 window.bitshares';

  return (
    <section className="rounded-2xl border bg-card/90 p-4 shadow-sm sm:p-5" aria-labelledby="wallet-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-[0.16em] text-muted-foreground">01</p>
          <h2 id="wallet-heading" className="mt-1 font-serif text-2xl text-foreground">钱包</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            用 CubWallet 授权本站账户。签名和广播都在扩展的确认窗口里完成，这个页面拿不到私钥、密码或助记词。
          </p>
        </div>
        <p className="rounded-full border bg-background px-3 py-1 text-sm">
          <span className="text-muted-foreground">网络 </span>
          <span className="font-medium">{tool.networkLabel}</span>
        </p>
      </div>

      {tool.fileProtocol ? (
        <Alert variant="destructive" className="mt-4">
          <AlertTitle>这个地址连接不了钱包</AlertTitle>
          <AlertDescription>
            直接用 file:// 打开时，浏览器不会注入 CubWallet。请在本机运行开发服务器，用 http://127.0.0.1 打开，或把页面部署到 https。
          </AlertDescription>
        </Alert>
      ) : null}

      {!tool.providerReady && !tool.fileProtocol ? (
        <Alert className="mt-4">
          <WalletIcon />
          <AlertTitle>还没有检测到 CubWallet</AlertTitle>
          <AlertDescription>
            安装并启用扩展后刷新此页。钱包只向 https，以及 http://localhost、http://127.0.0.1 的顶层页面注入。
            <a className="ml-1 inline-flex min-h-10 items-center underline underline-offset-4" href="https://cubwallet.github.io/" target="_blank" rel="noreferrer">
              打开 CubWallet 网站
            </a>
          </AlertDescription>
        </Alert>
      ) : null}

      {tool.providerReady && !tool.isCubWallet ? (
        <Alert className="mt-4">
          <AlertTitle>提供者没有标成 CubWallet</AlertTitle>
          <AlertDescription>
            页面发现了 window.bitshares，但 isCubWallet 不是 true。仍会按同一套方法调用，请确认装的是 CubWallet。
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="h-10 px-4" onClick={() => void tool.connect()} disabled={!tool.providerReady || tool.connecting || tool.running}>
            {tool.connecting ? '等待钱包确认…' : tool.selectedAccount ? '重新连接' : '连接 CubWallet'}
          </Button>
          <Button type="button" variant="outline" className="h-10 px-4" onClick={tool.disconnect} disabled={tool.accounts.length === 0 || tool.running}>
            断开本页
          </Button>
        </div>
        <div className="min-w-0 flex-1">
          <Label htmlFor="payer">付款账户</Label>
          <select
            id="payer"
            className="mt-1.5 h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            value={tool.accountId}
            disabled={tool.accounts.length === 0 || tool.running}
            onChange={(event) => tool.setAccountId(event.target.value)}
          >
            {tool.accounts.length === 0 ? <option value="">尚未连接</option> : null}
            {tool.accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}（{account.id}）
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="mt-3 text-sm text-muted-foreground">
        当前状态：{status}
        {tool.selectedAccount ? `，编号 ${tool.selectedAccount.id}` : ''}
        。所有转账都从这里付出。断开只清掉本页记录，不会撤销钱包里的授权。
      </p>
      {tool.walletError ? <p className="mt-2 text-sm text-destructive" role="status">{tool.walletError}</p> : null}
      <p className="mt-2 text-xs text-muted-foreground">
        查询节点：{tool.nodeUrl ?? (tool.nodeError ? '未连接' : '正在连接…')}
        {tool.assumingMainnet ? '。尚未读到钱包网络，预览先按主网核对。' : ''}
      </p>
      {tool.nodeError ? <p className="mt-1 text-sm text-destructive" role="status">{tool.nodeError}</p> : null}
    </section>
  );
}
