import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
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
  const [draft, setDraft] = useState('');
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
      tool.failParse('请上传 CSV，不要上传 Excel 工作簿。');
      return;
    }
    if (file.size > 1_000_000) {
      tool.failParse('文件超过 1MB。');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => take(String(reader.result ?? ''), file.name);
    reader.onerror = () => tool.failParse('读取文件失败');
    reader.readAsText(file, 'utf-8');
  }

  return (
    <section className="border-t py-6" aria-labelledby="csv-heading"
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
      <h2 id="csv-heading" className="text-sm font-medium">名单</h2>
      <p className="mt-1 text-sm text-muted-foreground">列：to, amount, asset, memo。资产可留空。可上传，也可直接粘贴。</p>
      <div className={`mt-3 flex flex-wrap items-center gap-2 ${dragging ? 'opacity-60' : ''}`}>
        <Button type="button" variant="outline" className="h-9" disabled={blocked} onClick={() => inputRef.current?.click()}>
          选择 CSV
        </Button>
        <Button type="button" variant="ghost" className="h-9" onClick={() => downloadSample()}>示例</Button>
        <Button type="button" variant="ghost" className="h-9" disabled={blocked} onClick={() => take(SAMPLE_CSV, '示例名单.csv')}>
          载入示例
        </Button>
        {tool.fileName ? <span className="text-sm text-muted-foreground">{tool.fileName}</span> : null}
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
      <div className="mt-3">
        <Label htmlFor="transfer-text">粘贴或输入</Label>
        <textarea
          id="transfer-text"
          className="mt-1.5 min-h-28 w-full resize-y rounded-lg border bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          placeholder={'to,amount,asset,memo\nalice,1.5,BTS,备注'}
          value={draft}
          disabled={blocked}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="button" variant="outline" className="mt-2 h-9" disabled={blocked || draft.trim() === ''} onClick={() => take(draft, '粘贴的名单')}>
          核对这段文字
        </Button>
      </div>
      {tool.parseError ? <p className="mt-2 text-sm text-destructive" role="status">{tool.parseError}</p> : null}

      <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>替换名单</DialogTitle>
            <DialogDescription>已广播的交易不会撤销。替换只清掉本页结果。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPending(null)}>取消</Button>
            <Button type="button" onClick={() => { if (pending) tool.loadText(pending.text, pending.name); setPending(null); }}>替换</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
