import { Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { BatchTool } from '../useBatchTool.ts';
import type { ResolvedRow } from '../lib/rows.ts';

function StatusBadge({ row }: { row: ResolvedRow }) {
  if (row.status === 'ok') {
    return <Badge className="bg-accent text-accent-foreground">可提交</Badge>;
  }
  if (row.status === 'checking') return <Badge variant="outline">核对中</Badge>;
  return (
    <div>
      <Badge variant="destructive">无效</Badge>
      <p className="mt-1 max-w-64 text-xs whitespace-normal text-destructive">{row.message}</p>
    </div>
  );
}

function RowDetails({ row }: { row: ResolvedRow }) {
  const title = row.toName ?? (row.to || '—');
  const showOriginal = Boolean(row.toName && row.to && row.to !== row.toName && row.to !== row.toId);
  const detail = [showOriginal ? `填写的是 ${row.to}` : null, row.toId && row.toId !== title ? row.toId : null]
    .filter((part) => part !== null)
    .join(' · ');
  return (
    <div className="min-w-0">
      <p className="font-medium">{title}</p>
      {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
    </div>
  );
}

export function PreviewPanel({ tool }: { tool: BatchTool }) {
  const editable = !tool.running && !tool.locked;
  return (
    <section className="rounded-2xl border bg-card/90 p-4 shadow-sm sm:p-5" aria-labelledby="preview-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-[0.16em] text-muted-foreground">03</p>
          <h2 id="preview-heading" className="mt-1 font-serif text-2xl">核对</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="h-9" onClick={tool.retryResolve} disabled={tool.rows.length === 0 || tool.running}>
            重新核对
          </Button>
          <Button type="button" variant="outline" className="h-9" onClick={tool.removeInvalid} disabled={!editable || tool.invalidCount === 0}>
            删除无效行
          </Button>
        </div>
      </div>

      {tool.rows.length === 0 ? (
        <p className="mt-4 rounded-xl bg-muted/70 px-4 py-8 text-center text-sm text-muted-foreground">
          还没有名单。上传 CSV 后，这里会逐行核对账户和资产。确认无误之前不会签名。
        </p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-live="polite">
            <span>共 {tool.rows.length} 行</span>
            <span>有效 {tool.validCount}</span>
            <span>无效 {tool.invalidCount}</span>
            {tool.checkingCount > 0 ? <span>核对中 {tool.checkingCount}</span> : null}
            <span>{tool.validCount > 0 ? `将分成 ${tool.chunkCount} 批，每批最多 10 笔` : '没有可提交的批次'}</span>
          </div>
          {tool.totals.length > 0 ? (
            <p className="mt-2 text-sm">
              有效金额合计：
              {tool.totals.map((total) => (
                <span key={total.assetId} className="mr-3 inline-block font-medium tabular-nums">
                  {total.display} {total.symbol}
                </span>
              ))}
            </p>
          ) : null}
          {tool.resolveError ? <p className="mt-2 text-sm text-destructive" role="status">{tool.resolveError}</p> : null}
          {tool.locked ? <p className="mt-2 text-sm text-muted-foreground">这批名单已经有广播结果，行已锁定。要修改请先清空结果。</p> : null}

          <div className="mt-4 hidden max-h-[32rem] overflow-auto md:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">转账预览</caption>
              <thead className="sticky top-0 bg-card text-muted-foreground">
                <tr>
                  <th className="px-2 py-2 font-medium">行</th>
                  <th className="px-2 py-2 font-medium">批次</th>
                  <th className="px-2 py-2 font-medium">收款</th>
                  <th className="px-2 py-2 font-medium">金额</th>
                  <th className="px-2 py-2 font-medium">备注</th>
                  <th className="px-2 py-2 font-medium">状态</th>
                  <th className="px-2 py-2 font-medium"><span className="sr-only">操作</span></th>
                </tr>
              </thead>
              <tbody>
                {tool.rows.map((row) => (
                  <tr key={row.id} className={`border-t align-top ${row.status === 'error' ? 'bg-destructive/5' : ''}`}>
                    <td className="px-2 py-2 tabular-nums text-muted-foreground">{row.line}</td>
                    <td className="px-2 py-2 tabular-nums">{row.chunk ?? '—'}</td>
                    <td className="px-2 py-2"><RowDetails row={row} /></td>
                    <td className="px-2 py-2">
                      <p className="tabular-nums">{row.amount || '—'} {row.assetSymbol ?? (row.asset || '核心资产')}</p>
                      {row.amountInt ? <p className="text-xs text-muted-foreground tabular-nums">链上 {row.amountInt} · {row.assetId} · 精度 {row.precision}</p> : null}
                    </td>
                    <td className="max-w-xs px-2 py-2">
                      <p className="break-words whitespace-normal" title={row.memo}>{row.memo || '—'}</p>
                    </td>
                    <td className="px-2 py-2"><StatusBadge row={row} /></td>
                    <td className="px-2 py-2">
                      <Button type="button" variant="ghost" size="icon" disabled={!editable} onClick={() => tool.removeRow(row.id)} aria-label={`删除第 ${row.line} 行`}>
                        <Trash2Icon />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="mt-4 flex flex-col gap-3 md:hidden">
            {tool.rows.map((row) => (
              <li key={row.id} className={`rounded-xl border p-3 ${row.status === 'error' ? 'border-destructive/40 bg-destructive/5' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs text-muted-foreground">第 {row.line} 行 · {row.chunk ? `第 ${row.chunk} 批` : '不进入批次'}</p>
                  <Button type="button" variant="ghost" size="icon-sm" disabled={!editable} onClick={() => tool.removeRow(row.id)} aria-label={`删除第 ${row.line} 行`}>
                    <Trash2Icon />
                  </Button>
                </div>
                <div className="mt-2"><RowDetails row={row} /></div>
                <p className="mt-2 tabular-nums">{row.amount || '—'} {row.assetSymbol ?? (row.asset || '核心资产')}</p>
                {row.amountInt ? <p className="text-xs text-muted-foreground tabular-nums">链上 {row.amountInt}</p> : null}
                {row.memo ? <p className="mt-1 text-sm text-muted-foreground">{row.memo}</p> : null}
                <div className="mt-2"><StatusBadge row={row} /></div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
