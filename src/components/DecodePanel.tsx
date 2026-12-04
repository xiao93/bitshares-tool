import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DECODE_ERROR_TEXT,
  collectAssetIds,
  explainDocument,
  parseDocument,
  type AssetBook,
  type DecodedOp,
  type ParsedDocument,
} from '../lib/decode.ts';
import { useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

const TRANSFER_EXAMPLE = `{
  "operations": [
    ["transfer", {
      "from": "1.2.17",
      "to": "1.2.0",
      "amount": { "amount": "150000", "asset_id": "1.3.0" },
      "memo": "工资",
      "extensions": []
    }]
  ]
}`;

const PROPOSAL_EXAMPLE = `["proposal_create", {
  "fee_paying_account": "1.2.5",
  "expiration_time": "2026-12-05T18:00:00",
  "proposed_ops": [
    ["transfer", {
      "from": "1.2.9",
      "to": "1.2.0",
      "amount": { "amount": "100000", "asset_id": "1.3.0" },
      "extensions": []
    }]
  ],
  "extensions": []
}]`;

export function DecodePanel({ tool }: { tool: BatchTool }) {
  const { lang } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<ParsedDocument | null>(null);
  const [book, setBook] = useState<AssetBook>({});
  const [error, setError] = useState<string | null>(null);
  const [lookupNote, setLookupNote] = useState<string | null>(null);

  const explained = useMemo(() => (parsed ? explainDocument(parsed, book) : []), [parsed, book]);

  async function decode(source = text) {
    const parsed = parseDocument(source);
    if (!parsed.ok) {
      setParsed(null);
      setError(parsed.error);
      setLookupNote(null);
      return;
    }
    setError(null);
    setParsed(parsed.document);
    const ids = collectAssetIds(parsed.document);
    if (!tool.nodeReady || ids.length === 0) {
      setBook({});
      setLookupNote(ids.length > 0 ? bi('公共节点没连上，数量先按原始整数显示。', 'The public node is not connected, so amounts stay as raw integers.') : null);
      return;
    }
    try {
      const found = await tool.queryNode('get_assets', [ids, false]) as Array<{ id?: string; symbol?: string; precision?: number } | null>;
      const next: AssetBook = {};
      found.forEach((asset) => {
        if (!asset?.id || !Number.isInteger(asset.precision)) return;
        next[asset.id] = { precision: Number(asset.precision), symbol: asset.symbol };
      });
      setBook(next);
      const missing = ids.filter((id) => !next[id]);
      setLookupNote(missing.length > 0 ? bi(`这些资产没查到精度，仍显示原始整数：${missing.join('、')}`, `Precision was not found for ${missing.join(', ')}, so those amounts stay raw.`) : null);
    } catch {
      setBook({});
      setLookupNote(bi('资产精度没有查到，数量按原始整数显示。', 'Asset precision could not be loaded, so amounts stay as raw integers.'));
    }
  }

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{bi('操作解码', 'Decode')}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {bi(
          '贴一整笔交易（带 operations）或一个操作。操作可以写成 ["transfer", {...}]，也可以写成 [0, {...}]。提案里的操作会展开。这里只解释，不签名，也不广播。',
          'Paste a whole transaction (with operations) or one operation. An operation may be ["transfer", {...}] or [0, {...}]. Operations inside a proposal are expanded. This only explains the JSON. It does not sign or broadcast.',
        )}
      </p>
      <textarea
        className="mt-3 min-h-40 w-full border bg-card p-3 font-mono text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        value={text}
        spellCheck={false}
        placeholder={bi('把交易或操作 JSON 贴在这里', 'Paste transaction or operation JSON')}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" className="h-9" onClick={() => void decode()}>{bi('解码', 'Decode')}</Button>
        <Button type="button" variant="outline" className="h-9" onClick={() => { setText(TRANSFER_EXAMPLE); void decode(TRANSFER_EXAMPLE); }}>{bi('转账示例', 'Transfer example')}</Button>
        <Button type="button" variant="outline" className="h-9" onClick={() => { setText(PROPOSAL_EXAMPLE); void decode(PROPOSAL_EXAMPLE); }}>{bi('提案示例', 'Proposal example')}</Button>
      </div>
      {error ? <p className="mt-3 text-sm">{DECODE_ERROR_TEXT[error]?.[lang === 'en' ? 1 : 0] ?? error}</p> : null}
      {lookupNote ? <p className="mt-3 text-xs text-muted-foreground">{lookupNote}</p> : null}
      {parsed ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm">{parsed.kind === 'transaction'
            ? bi(`这是一笔交易，包含 ${explained.length} 个操作。`, `This is a transaction with ${explained.length} operation(s).`)
            : parsed.kind === 'list'
              ? bi(`这是 ${explained.length} 个操作。`, `This is ${explained.length} operation(s).`)
              : bi('这是一个操作。', 'This is one operation.')}</p>
          {explained.map((operation, index) => <DecodedBlock key={`${operation.name}-${index}`} operation={operation} lang={lang} depth={0} />)}
        </div>
      ) : null}
    </section>
  );
}

export function DecodedBlock({ operation, lang, depth }: { operation: DecodedOp; lang: 'zh' | 'en'; depth: number }) {
  const index = lang === 'en' ? 1 : 0;
  return (
    <article className={depth > 0 ? 'border-l pl-3' : 'border p-3'}>
      <h3 className="text-sm font-medium">{operation.known ? operation.name : (lang === 'en' ? 'Unknown operation' : '未知操作')}{operation.id != null ? ` · ${operation.id}` : ''}</h3>
      {operation.lines.map((line, lineIndex) => <p key={lineIndex} className="mt-1 text-sm leading-6">{line[index]}</p>)}
      {operation.nested.length > 0 ? (
        <div className="mt-2 flex flex-col gap-2">
          {operation.nested.map((child, childIndex) => <DecodedBlock key={`${child.name}-${childIndex}`} operation={child} lang={lang} depth={depth + 1} />)}
        </div>
      ) : null}
    </article>
  );
}
