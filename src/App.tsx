import { CsvPanel } from './components/CsvPanel.tsx';
import { PreviewPanel } from './components/PreviewPanel.tsx';
import { ResultPanel } from './components/ResultPanel.tsx';
import { SubmitPanel } from './components/SubmitPanel.tsx';
import { WalletPanel } from './components/WalletPanel.tsx';
import { useBatchTool } from './useBatchTool.ts';

function Mark() {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true" className="shrink-0">
      <rect x="1" y="1" width="34" height="34" rx="8" className="fill-primary" />
      <path d="M9 12h18M9 18h14M9 24h10" className="stroke-primary-foreground" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export default function App() {
  const tool = useBatchTool();

  return (
    <div className="mx-auto min-h-svh max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-4 border-b pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <Mark />
          <div>
            <h1 className="font-serif text-3xl tracking-tight sm:text-4xl">批量转账台</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground sm:text-base">
              上传一份收款名单，核对每一笔，再交给 CubWallet 签名。可以直接转出，也可以先发起提议。
            </p>
          </div>
        </div>
        <p className="max-w-xs text-sm text-muted-foreground">
          独立网页工具。CubWallet 只负责登录和签名，这个页面不修改钱包，也不保管密钥。
        </p>
      </header>

      <main className="mt-6 flex flex-col gap-5">
        <WalletPanel tool={tool} />
        <CsvPanel tool={tool} />
        <PreviewPanel tool={tool} />
        <SubmitPanel tool={tool} />
        <ResultPanel tool={tool} />
      </main>

      <footer className="mt-8 space-y-2 border-t pt-5 text-xs leading-5 text-muted-foreground">
        <p>每笔交易最多 10 个操作，所以名单按 10 笔一批交给钱包。付款账户只有当前选中的这一个，CSV 里不能指定别的付款人。</p>
        <p>公共节点只负责把账户名和资产符号换成链上编号。最终转出的内容以 CubWallet 确认窗口为准。</p>
        <p>
          <a className="underline underline-offset-4" href="https://cubwallet.github.io/docs/" target="_blank" rel="noreferrer">CubWallet 开发者文档</a>
        </p>
      </footer>
    </div>
  );
}
