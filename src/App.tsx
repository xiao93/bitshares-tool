import { CsvPanel } from './components/CsvPanel.tsx';
import { PreviewPanel } from './components/PreviewPanel.tsx';
import { ResultPanel } from './components/ResultPanel.tsx';
import { SubmitPanel } from './components/SubmitPanel.tsx';
import { WalletPanel } from './components/WalletPanel.tsx';
import { useBatchTool } from './useBatchTool.ts';

export default function App() {
  const tool = useBatchTool();

  return (
    <div className="mx-auto min-h-svh max-w-3xl px-4 py-8 sm:px-6">
      <header className="pb-6">
        <h1 className="text-xl font-medium tracking-tight">批量转账台</h1>
        <p className="mt-1 text-sm text-muted-foreground">用 CubWallet 签名。本页不接触私钥。</p>
      </header>
      <main>
        <WalletPanel tool={tool} />
        <CsvPanel tool={tool} />
        <PreviewPanel tool={tool} />
        <SubmitPanel tool={tool} />
        <ResultPanel tool={tool} />
      </main>
      <footer className="pt-6 text-xs leading-5 text-muted-foreground">
        <p>直接转账每次确认最多 10 笔。提议每次确认最多 100 笔，拆成若干个最多 10 笔的提案，批准后才会转出。</p>
      </footer>
    </div>
  );
}
