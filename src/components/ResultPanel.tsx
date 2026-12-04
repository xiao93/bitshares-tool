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
import { useI18n, type Key } from '../i18n.tsx';

const STATUS_KEY: Record<ChunkState['status'], Key> = {
  pending: 'pending',
  awaiting: 'awaiting',
  success: 'success',
  failed: 'failed',
  skipped: 'skippedStatus',
};

function CopyButton({ value, label }: { value: string; label: string }) {
  const { t } = useI18n();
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
      {copied ? t('copied') : label}
    </Button>
  );
}

export function ResultPanel({ tool }: { tool: BatchTool }) {
  const { t, msg } = useI18n();
  const [clearOpen, setClearOpen] = useState(false);
  if (tool.chunks.length === 0 && !tool.running) return null;
  const done = tool.chunks.filter((chunk) => chunk.status === 'success').length;

  return (
    <section className="border-t py-6" aria-labelledby="result-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 id="result-heading" className="text-sm font-medium">{t('results')}</h2>
          <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
            {t('resultMeta', {
              network: tool.batchNetwork ? `${tool.batchNetwork} · ` : '',
              mode: tool.batchMode === 'proposal' ? t('modeProposal') : t('modeTransfer'),
              done,
              total: tool.chunks.length,
              wait: tool.running ? t('stay') : '',
            })}
          </p>
        </div>
        <Button type="button" variant="outline" className="h-9" disabled={tool.running} onClick={() => setClearOpen(true)}>
          {t('clear')}
        </Button>
      </div>

      <ol className="mt-4 flex flex-col gap-3">
        {tool.chunks.map((chunk) => (
          <li key={chunk.index} className="border-b py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">{t('batchItem', { n: chunk.index + 1, count: chunk.count })}</p>
              <p className="text-sm">{t(STATUS_KEY[chunk.status])}</p>
            </div>
            {chunk.status === 'awaiting' ? <p className="mt-1 text-sm text-muted-foreground">{t('waitWallet')}</p> : null}
            {chunk.txid ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="min-w-0 break-all font-mono text-xs">txid {chunk.txid}</p>
                <CopyButton value={chunk.txid} label={t('copyTx')} />
              </div>
            ) : null}
            {chunk.status === 'success' ? (
              <p className="mt-1 text-sm">{chunk.broadcasted ? t('broadcasted') : t('notBroadcast')}</p>
            ) : null}
            {chunk.proposalIds && chunk.proposalIds.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="font-mono text-sm">{t('proposals', { ids: chunk.proposalIds.join(', ') })}</p>
                <CopyButton value={chunk.proposalIds.join('\n')} label={t('copyProposal')} />
              </div>
            ) : null}
            {chunk.proposalNote ? <p className="mt-1 text-sm text-muted-foreground">{msg(chunk.proposalNote)}</p> : null}
            {tool.batchMode === 'proposal' && chunk.status === 'success' && (chunk.proposalIds?.length ?? 0) < chunk.proposalCount ? (
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void tool.refreshProposal(chunk.index)}>
                {t('requery')}
              </Button>
            ) : null}
            {chunk.error ? <p className="mt-2 text-sm">{msg(chunk.error)}</p> : null}
            {chunk.status === 'skipped' ? <p className="mt-1 text-sm text-muted-foreground">{t('skipped')}</p> : null}
          </li>
        ))}
      </ol>

      <Dialog open={clearOpen} onOpenChange={setClearOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('clearTitle')}</DialogTitle>
            <DialogDescription>
              {tool.hasSuccess ? t('clearDanger') : t('clearSafe')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setClearOpen(false)}>{t('cancel')}</Button>
            <Button
              type="button"
              onClick={() => {
                tool.clearResults();
                setClearOpen(false);
              }}
            >
              {t('clear')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
