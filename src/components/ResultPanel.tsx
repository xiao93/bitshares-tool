import { useState } from 'react';
import { CopyIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { ChunkState, BatchTool } from '../useBatchTool.ts';

const STATUS_LABEL: Record<ChunkState['status'], string> = {
  pending: '等待',
  awaiting: '请在 CubWallet 中确认',
  success: '成功',
  failed: '失败',
  skipped: '未提交',
};

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      <CopyIcon />
      {copied ? '已复制' : label}
    </Button>
  );
}

export function ResultPanel({ tool }: { tool: BatchTool }) {
  const [clearOpen, setClearOpen] = useState(false);
  if (tool.chunks.length === 0 && !tool.running) return null;
  const done = tool.chunks.filter((chunk) => chunk.status === 'success').length;

  return (
    <section className="border-t py-6" aria-labelledby="result-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 id="result-heading" className="text-sm font-medium">结果</h2>
          <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
            {tool.batchNetwork ? `${tool.batchNetwork} · ` : ''}
            {tool.batchMode === 'proposal' ? '提议' : '直接转账'}
            {` · 已完成 ${done} / ${tool.chunks.length} 批`}
            {tool.running ? ' · 请不要关闭此页' : ''}
          </p>
        </div>
        <Button type="button" variant="outline" className="h-9" disabled={tool.running} onClick={() => setClearOpen(true)}>
          清空本页结果
        </Button>
      </div>

      <ol className="mt-4 flex flex-col gap-3">
        {tool.chunks.map((chunk) => (
          <li key={chunk.index} className="border-b py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">第 {chunk.index + 1} 批 · {chunk.count} 笔</p>
              <p className={chunk.status === 'failed' ? 'text-sm text-destructive' : 'text-sm'}>{STATUS_LABEL[chunk.status]}</p>
            </div>
            {chunk.status === 'awaiting' ? <p className="mt-1 text-sm text-muted-foreground">等待你在扩展窗口里确认。拒绝或关闭后，这一批不会广播。</p> : null}
            {chunk.txid ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="min-w-0 break-all font-mono text-xs">txid {chunk.txid}</p>
                <CopyButton value={chunk.txid} label="复制 txid" />
              </div>
            ) : null}
            {chunk.status === 'success' ? (
              <p className="mt-1 text-sm">{chunk.broadcasted ? '已广播' : '钱包返回了结果，但未标记为已广播'}</p>
            ) : null}
            {chunk.proposalIds && chunk.proposalIds.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="font-mono text-sm">提案 {chunk.proposalIds.join('，')}</p>
                <CopyButton value={chunk.proposalIds.join('\n')} label="复制提案编号" />
              </div>
            ) : null}
            {chunk.proposalNote ? <p className="mt-1 text-sm text-muted-foreground">{chunk.proposalNote}</p> : null}
            {tool.batchMode === 'proposal' && chunk.status === 'success' && (chunk.proposalIds?.length ?? 0) < chunk.proposalCount ? (
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void tool.refreshProposal(chunk.index)}>
                重新查询提案编号
              </Button>
            ) : null}
            {chunk.error ? <p className="mt-2 text-sm text-destructive">{chunk.error}</p> : null}
            {chunk.status === 'skipped' ? <p className="mt-1 text-sm text-muted-foreground">前面的批次没有成功，这一批没有发送给钱包。</p> : null}
          </li>
        ))}
      </ol>

      <Dialog open={clearOpen} onOpenChange={setClearOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>清空本页结果</DialogTitle>
            <DialogDescription>
              {tool.hasSuccess
                ? '已经广播的转账或提议都还在链上，清空不会撤销它们。清空之后如果再次提交同一份名单，会再付一次。'
                : '只清除本页显示的进度，方便重新提交。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setClearOpen(false)}>取消</Button>
            <Button
              type="button"
              onClick={() => {
                tool.clearResults();
                setClearOpen(false);
              }}
            >
              清空
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
