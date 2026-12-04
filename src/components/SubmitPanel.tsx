import { useState } from 'react';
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
import { PROPOSAL_BATCH, DIRECT_BATCH } from '../lib/chunk.ts';
import { useI18n } from '../i18n.tsx';
import type { SubmitMode } from '../lib/ops.ts';
import type { BatchTool } from '../useBatchTool.ts';

function localDateTimeValue(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

const PRESETS = [
  { hours: 1, key: 'hour1' },
  { hours: 6, key: 'hour6' },
  { hours: 24, key: 'hour24' },
  { hours: 72, key: 'day3' },
  { hours: 168, key: 'day7' },
] as const;

export function SubmitPanel({ tool }: { tool: BatchTool }) {
  const { t, msg } = useI18n();
  const transferBlock = tool.blockReason('transfer');
  const proposalBlock = tool.blockReason('proposal');
  const minExpiration = localDateTimeValue(new Date(Date.now() + 30 * 60 * 1000));
  const maxExpiration = localDateTimeValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  const [shown, setShown] = useState<Extract<ReturnType<BatchTool['previewOperations']>, { ok: true }> | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  function showOps(mode: SubmitMode) {
    const result = tool.previewOperations(mode);
    if (!result.ok) {
      setShown(null);
      setPreviewError(result.error);
      return;
    }
    setPreviewError(null);
    setShown(result);
  }
  const memoOnOther = Boolean(
    tool.proposalSource
    && tool.accountId
    && tool.proposalSource.id !== tool.accountId
    && tool.rows.some((row) => row.status === 'ok' && row.memo),
  );

  return (
    <section className="border-t py-6" aria-labelledby="submit-heading">
      <h2 id="submit-heading" className="text-sm font-medium">{t('submit')}</h2>

      <div className="mt-4">
        <h3 className="text-sm">{t('direct')}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{t('directHint', { n: DIRECT_BATCH })}{tool.validCount > 0 ? ` ${t('aboutTimes', { n: tool.directBatches })}` : ''}</p>
        <Button type="button" className="mt-2 h-9" disabled={Boolean(transferBlock)} onClick={() => tool.openConfirm('transfer')}>
          {tool.hasSuccess && tool.batchMode === 'transfer' ? t('continueTransfer') : t('signTransfer')}
        </Button>
        {transferBlock ? <p className="mt-1 text-xs text-muted-foreground">{msg(transferBlock)}</p> : null}
      </div>

      <div className="mt-6">
        <h3 className="text-sm">{t('proposal')}</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('proposalHint', { n: PROPOSAL_BATCH })}
          {tool.validCount > 0 ? ` ${t('aboutTimes', { n: tool.proposalBatches })}` : ''}
        </p>
        <div className="mt-3 max-w-md">
          <Label htmlFor="proposal-from">{t('source')}</Label>
          <input
            id="proposal-from"
            className="mt-1.5 h-9 w-full border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            placeholder={t('sourcePlaceholder')}
            value={tool.proposalSourceText}
            disabled={tool.running}
            onChange={(event) => tool.setProposalSourceText(event.target.value)}
          />
          {tool.proposalSourceChecking ? <p className="mt-1 text-xs text-muted-foreground">{t('sourceChecking')}</p> : null}
          {tool.proposalSource ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {t('sourceReady', { name: tool.proposalSource.name, id: tool.proposalSource.id, payer: tool.selectedAccount ? ` ${tool.selectedAccount.name}` : t('currentAccount') })}
            </p>
          ) : null}
          {tool.proposalSourceError ? <p className="mt-1 text-xs">{msg(tool.proposalSourceError)}</p> : null}
          {memoOnOther ? <p className="mt-1 text-xs text-muted-foreground">{t('memoWarn')}</p> : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('duration')}>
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
              {t(preset.key)}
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
            {t('custom')}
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
        {tool.expirationPreview.error ? <p className="mt-1 text-xs">{msg(tool.expirationPreview.error)}</p> : (
          tool.expirationPreview.local ? <p className="mt-1 text-xs text-muted-foreground">{t('expires', { time: tool.expirationPreview.local })}</p> : null
        )}
        <Button type="button" variant="secondary" className="mt-3 h-9" disabled={Boolean(proposalBlock)} onClick={() => tool.openConfirm('proposal')}>
          {tool.hasSuccess && tool.batchMode === 'proposal' ? t('continueProposal') : t('signProposal')}
        </Button>
        {proposalBlock ? <p className="mt-1 text-xs text-muted-foreground">{msg(proposalBlock)}</p> : null}
      </div>

      <div className="mt-6 border-t pt-4">
        <h3 className="text-sm font-medium">{t('opPreview')}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{t('opPreviewHint')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="h-9" onClick={() => showOps('transfer')}>{t('previewDirect')}</Button>
          <Button type="button" variant="outline" className="h-9" onClick={() => showOps('proposal')}>{t('previewProposalOps')}</Button>
        </div>
        {previewError ? <p className="mt-2 text-sm">{msg(previewError)}</p> : null}
        {shown ? (
          <>
            <p className="mt-2 text-sm">
              {shown.proposalCount > 0
                ? t('opProposalSummary', { n: shown.rowCount, proposals: shown.proposalCount, payer: shown.feePayer, from: shown.transferFrom, time: shown.expiration ? `${shown.expiration} UTC` : '' })
                : t('opDirectSummary', { n: shown.rowCount, id: shown.feePayer })}
            </p>
            {shown.placeholder ? <p className="mt-1 text-xs text-muted-foreground">{t('opPlaceholder')}</p> : null}
            <pre className="mt-3 overflow-x-auto border bg-card p-3 text-xs leading-5">{JSON.stringify(shown.operations, null, 2)}</pre>
          </>
        ) : null}
      </div>
      {tool.submitError ? <p className="mt-3 text-sm" role="status">{msg(tool.submitError)}</p> : null}

      <Dialog open={tool.confirm !== null} onOpenChange={(open) => { if (!open) tool.closeConfirm(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{tool.confirm?.mode === 'proposal' ? t('confirmProposal') : t('confirmTransfer')}</DialogTitle>
            <DialogDescription>
              {tool.confirm?.continuing
                ? t('confirmSkip', { n: tool.confirm.remaining })
                : t('confirmCount', { n: tool.confirm?.batchCount ?? 0 })}
            </DialogDescription>
          </DialogHeader>
          {tool.confirm ? (
            <div className="space-y-1 text-sm">
              <p>{t('nextBatch', { n: tool.confirm.nextCount })}</p>
              {tool.confirm.mode === 'proposal' ? (
                <>
                  <p>{t('proposalPack', { n: tool.confirm.proposalCount, limit: PROPOSAL_BATCH })}</p>
                  <p>{t('feeLine', { name: tool.confirm.feePayerName, id: tool.confirm.feePayerId })}</p>
                  <p>{t('fromLine', { name: tool.confirm.transferFromName, id: tool.confirm.transferFromId })}</p>
                </>
              ) : (
                <p>{t('directFrom', { name: tool.confirm.feePayerName, id: tool.confirm.feePayerId })}</p>
              )}
              {tool.totals.length > 0 ? <p>{t('total')} {tool.totals.map((total) => `${total.display} ${total.symbol}`).join(', ')}</p> : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={tool.closeConfirm}>{t('back')}</Button>
            <Button type="button" onClick={() => void tool.runConfirmed()}>{t('openWallet')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
