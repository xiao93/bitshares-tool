import { Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DIRECT_BATCH, PROPOSAL_BATCH } from '../lib/chunk.ts';
import { useI18n } from '../i18n.tsx';
import type { ResolvedRow } from '../lib/rows.ts';
import type { BatchTool } from '../useBatchTool.ts';

function StatusText({ row }: { row: ResolvedRow }) {
  const { t, msg } = useI18n();
  if (row.status === 'ok') return <span className="text-sm">{t('ok')}</span>;
  if (row.status === 'checking') return <span className="text-sm text-muted-foreground">{t('checking')}</span>;
  return <span className="text-sm">{msg(row.message)}</span>;
}

function RowDetails({ row }: { row: ResolvedRow }) {
  const { t } = useI18n();
  const title = row.toName ?? (row.to || '—');
  const showOriginal = Boolean(row.toName && row.to && row.to !== row.toName && row.to !== row.toId);
  const detail = [showOriginal ? `${t('colTo')} ${row.to}` : null, row.toId && row.toId !== title ? row.toId : null]
    .filter((part) => part !== null)
    .join(' · ');
  return (
    <div className="min-w-0">
      <p>{title}</p>
      {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
    </div>
  );
}

export function PreviewPanel({ tool }: { tool: BatchTool }) {
  const { t, msg } = useI18n();
  const editable = !tool.running && !tool.locked;
  return (
    <section className="border-t py-6" aria-labelledby="preview-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="preview-heading" className="text-sm font-medium">{t('preview')}</h2>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" className="h-8" onClick={tool.retryResolve} disabled={tool.rows.length === 0 || tool.running}>{t('recheck')}</Button>
          <Button type="button" variant="ghost" className="h-8" onClick={tool.removeInvalid} disabled={!editable || tool.invalidCount === 0}>{t('dropInvalid')}</Button>
        </div>
      </div>
      {tool.rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t('emptyList')}</p>
      ) : (
        <>
          <p className="mt-3 text-sm" aria-live="polite">
            {t('counts', { rows: tool.rows.length, ok: tool.validCount, bad: tool.invalidCount })}
            {tool.checkingCount > 0 ? ` · ${t('checkingCount', { n: tool.checkingCount })}` : ''}
          </p>
          {tool.validCount > 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {t('batchLine', { direct: tool.directBatches, directMax: DIRECT_BATCH, proposal: tool.proposalBatches, proposalMax: PROPOSAL_BATCH })}
            </p>
          ) : null}
          {tool.totals.length > 0 ? (
            <p className="mt-1 text-sm">
              {t('total')}
              {tool.totals.map((total) => (
                <span key={total.assetId} className="ml-3 tabular-nums">{total.display} {total.symbol}</span>
              ))}
            </p>
          ) : null}
          {tool.resolveError ? <p className="mt-2 text-sm" role="status">{msg(tool.resolveError)}</p> : null}
          {tool.locked ? <p className="mt-2 text-sm text-muted-foreground">{t('locked')}</p> : null}

          <div className="mt-3 hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">转账预览</caption>
              <thead className="text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 font-medium">{t('colTo')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colAmount')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colMemo')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colStatus')}</th>
                  <th className="py-2 font-medium"><span className="sr-only">操作</span></th>
                </tr>
              </thead>
              <tbody>
                {tool.rows.map((row) => (
                  <tr key={row.id} className="border-b align-top">
                    <td className="py-2 pr-3"><RowDetails row={row} /></td>
                    <td className="py-2 pr-3">
                      <p className="tabular-nums">{row.amount || '—'} {row.assetSymbol ?? (row.asset || t('core'))}</p>
                      {row.amountInt ? <p className="text-xs text-muted-foreground tabular-nums">{row.amountInt} · {row.assetId}</p> : null}
                    </td>
                    <td className="max-w-xs py-2 pr-3"><p className="break-words whitespace-normal">{row.memo || '—'}</p></td>
                    <td className="py-2 pr-3"><StatusText row={row} /></td>
                    <td className="py-2">
                      <Button type="button" variant="ghost" size="icon" disabled={!editable} onClick={() => tool.removeRow(row.id)} aria-label={t('deleteRow', { line: row.line })}>
                        <Trash2Icon />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="mt-3 flex flex-col gap-3 md:hidden">
            {tool.rows.map((row) => (
              <li key={row.id} className="border-b pb-3">
                <div className="flex items-start justify-between gap-2">
                  <RowDetails row={row} />
                  <Button type="button" variant="ghost" size="icon-sm" disabled={!editable} onClick={() => tool.removeRow(row.id)} aria-label={t('deleteRow', { line: row.line })}>
                    <Trash2Icon />
                  </Button>
                </div>
                <p className="mt-1 tabular-nums">{row.amount || '—'} {row.assetSymbol ?? (row.asset || t('core'))}</p>
                {row.memo ? <p className="mt-1 text-sm text-muted-foreground">{row.memo}</p> : null}
                <div className="mt-1"><StatusText row={row} /></div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
