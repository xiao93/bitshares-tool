import { useRef, useState } from 'react';
import { DownloadIcon, UploadIcon } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { downloadSample, SAMPLE_CSV } from '../lib/sample.ts';
import type { BatchTool } from '../useBatchTool.ts';

export function CsvPanel({ tool }: { tool: BatchTool }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState<{ text: string; name: string } | null>(null);
  const blocked = tool.running;

  function take(text: string, name: string) {
    if (blocked) return;
    if (tool.locked) {
      setPending({ text, name });
      return;
    }
    tool.loadText(text, name);
  }

  function readFile(file: File) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      tool.failParse('请上传 CSV 文本，不要上传 Excel 工作簿。可以在表格软件里另存为 CSV UTF-8。');
      return;
    }
    if (file.size > 1_000_000) {
      tool.failParse('文件超过 1MB。请拆成较小的 CSV。');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => take(String(reader.result ?? ''), file.name);
    reader.onerror = () => tool.failParse('读取文件失败');
    reader.readAsText(file, 'utf-8');
  }

  return (
    <section className="rounded-2xl border bg-card/90 p-4 shadow-sm sm:p-5" aria-labelledby="csv-heading">
      <p className="text-xs font-medium tracking-[0.16em] text-muted-foreground">02</p>
      <h2 id="csv-heading" className="mt-1 font-serif text-2xl">收款名单</h2>
      <p className="mt-1 text-sm text-muted-foreground">上传后只在页面里预览。在你按下提交之前，不会签名，也不会广播。</p>

      <div
        className={`mt-4 rounded-xl border border-dashed px-4 py-8 text-center transition-colors ${dragging ? 'border-primary bg-accent' : 'bg-background/70'}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (!blocked) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (file) readFile(file);
        }}
      >
        <UploadIcon className="mx-auto text-muted-foreground" />
        <p className="mt-3 text-sm">把 CSV 拖到这里，或选择文件</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <Button type="button" variant="outline" className="h-10" disabled={blocked} onClick={() => inputRef.current?.click()}>
            选择 CSV
          </Button>
          <Button type="button" variant="ghost" className="h-10" onClick={() => downloadSample()}>
            <DownloadIcon />
            下载示例
          </Button>
          <Button type="button" variant="ghost" className="h-10" disabled={blocked} onClick={() => take(SAMPLE_CSV, '示例名单.csv')}>
            载入示例
          </Button>
        </div>
        <input
          id="csv-file"
          ref={inputRef}
          className="sr-only"
          type="file"
          accept=".csv,text/csv,text/plain"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) readFile(file);
          }}
        />
        {tool.fileName ? <p className="mt-3 text-sm text-muted-foreground">当前文件：{tool.fileName}</p> : null}
      </div>

      {tool.parseError ? (
        <Alert variant="destructive" className="mt-4">
          <AlertTitle>这份 CSV 没法读取</AlertTitle>
          <AlertDescription>{tool.parseError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="mt-5 overflow-x-auto">
        <h3 className="text-sm font-medium">列</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          可以有表头，也可以没有。没有表头时按这个顺序。支持 UTF-8（可带 BOM）、首尾空格、英文或中文表头。
        </p>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-muted/70 p-3">
            <dt className="font-mono text-xs">to · 收款账户</dt>
            <dd className="mt-1 text-sm text-muted-foreground">账户名或 1.2.x。大小写不敏感。</dd>
          </div>
          <div className="rounded-lg bg-muted/70 p-3">
            <dt className="font-mono text-xs">amount · 金额</dt>
            <dd className="mt-1 text-sm text-muted-foreground">人类可读小数，例如 1.5。不能为 0，小数位不能超过资产精度。</dd>
          </div>
          <div className="rounded-lg bg-muted/70 p-3">
            <dt className="font-mono text-xs">asset · 资产</dt>
            <dd className="mt-1 text-sm text-muted-foreground">符号或 1.3.x。留空则用核心资产 1.3.0（主网 BTS，测试网 TEST）。</dd>
          </div>
          <div className="rounded-lg bg-muted/70 p-3">
            <dt className="font-mono text-xs">memo · 备注</dt>
            <dd className="mt-1 text-sm text-muted-foreground">可选。钱包会用付款账户的备注密钥加密，最长 2048 字节。</dd>
          </div>
        </dl>
        <pre className="mt-3 overflow-x-auto rounded-lg bg-muted p-3 text-xs leading-5">{`to,amount,asset,memo
alice,1.5,BTS,三月工资
1.2.100,10,CNY,"备注里可以有,逗号"`}</pre>
      </div>

      <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>替换名单？</DialogTitle>
            <DialogDescription>
              已经广播成功的交易不会撤销。换一份 CSV 只会清掉本页上的结果，链上的转账或提议仍然有效。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPending(null)}>留下当前名单</Button>
            <Button
              type="button"
              onClick={() => {
                if (pending) tool.loadText(pending.text, pending.name);
                setPending(null);
              }}
            >
              替换并清空本页结果
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
