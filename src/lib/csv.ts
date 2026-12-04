export type ParsedRow = {
  id: string;
  line: number;
  to: string;
  amount: string;
  asset: string;
  memo: string;
};

export type ParseResult = { ok: true; rows: ParsedRow[] } | { ok: false; error: string };

const MAX_ROWS = 10000;

const TO_HEADERS = new Set([
  'to',
  'recipient',
  'account',
  'payee',
  '收款',
  '收款账户',
  '收款账号',
  '对方',
  '对方账户',
  '账户',
  '账号',
]);
const AMOUNT_HEADERS = new Set(['amount', 'qty', 'quantity', '金额', '数量']);
const ASSET_HEADERS = new Set(['asset', 'symbol', 'coin', '资产', '币种', '代币']);
const MEMO_HEADERS = new Set(['memo', 'note', '备注', '附言', '留言']);

type ColumnKey = 'to' | 'amount' | 'asset' | 'memo';

function classifyHeader(cell: string): ColumnKey | null {
  const value = cell.trim().toLowerCase();
  if (TO_HEADERS.has(value)) return 'to';
  if (AMOUNT_HEADERS.has(value)) return 'amount';
  if (ASSET_HEADERS.has(value)) return 'asset';
  if (MEMO_HEADERS.has(value)) return 'memo';
  return null;
}

function detectDelimiter(line: string): string | null {
  const candidates = [',', '\t', ';', '，'];
  let best: string | null = null;
  let bestCount = 0;
  for (const delimiter of candidates) {
    const count = countOutsideQuotes(line, delimiter);
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

function countOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') index += 1;
      else quoted = !quoted;
    } else if (!quoted && char === delimiter) count += 1;
  }
  return count;
}

type Cell = { value: string; line: number };

function parseRecords(text: string, delimiter: string): { rows: Cell[][]; error?: string } {
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cell = '';
  let line = 1;
  let cellLine = 1;
  let quoted = false;

  const pushCell = () => {
    row.push({ value: cell, line: cellLine });
    cell = '';
    cellLine = line;
  };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else {
        cell += char;
        if (char === '\n') line += 1;
      }
      continue;
    }
    if (char === '"') {
      if (cell.trim() === '') {
        cell = '';
        quoted = true;
      } else cell += char;
      continue;
    }
    if (char === delimiter) {
      pushCell();
      continue;
    }
    if (char === '\n') {
      pushRow();
      line += 1;
      cellLine = line;
      continue;
    }
    if (char === '\r') continue;
    cell += char;
  }

  if (quoted) return { rows: [], error: 'CSV 里有未闭合的引号' };
  if (cell.length > 0 || row.length > 0) pushRow();
  return { rows };
}

function isBlank(row: Cell[]): boolean {
  return row.every((cell) => cell.value.trim() === '');
}

export function parseCsv(text: string): ParseResult {
  const source = text.replace(/^\uFEFF/, '').replace(/\uFEFF/g, '');
  if (source.trim() === '') return { ok: false, error: '文件是空的' };

  const firstLine = source.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
  const delimiter = detectDelimiter(firstLine);
  if (!delimiter) {
    return { ok: false, error: '没有找到分隔符。请使用逗号、分号或制表符分隔列。' };
  }

  const parsed = parseRecords(source, delimiter);
  if (parsed.error) return { ok: false, error: parsed.error };
  const records = parsed.rows.filter((row) => !isBlank(row));
  if (records.length === 0) return { ok: false, error: '文件里没有转账数据' };

  const headerCells = records[0].map((cell) => cell.value.trim());
  const headerKinds = headerCells.map(classifyHeader);
  const knownCount = headerKinds.filter((kind) => kind !== null).length;
  const useHeader = headerKinds[0] === 'to' || knownCount >= 2;

  let columns: { to: number; amount: number; asset?: number; memo?: number };
  let dataRows = records;
  if (useHeader) {
    const map = new Map<ColumnKey, number>();
    for (let index = 0; index < headerKinds.length; index += 1) {
      const kind = headerKinds[index];
      if (!kind) continue;
      if (map.has(kind)) return { ok: false, error: `表头里有重复的列：${headerCells[index]}` };
      map.set(kind, index);
    }
    const to = map.get('to');
    const amount = map.get('amount');
    if (to === undefined || amount === undefined) {
      return { ok: false, error: '表头需要包含收款账户（to）和金额（amount）' };
    }
    columns = { to, amount, asset: map.get('asset'), memo: map.get('memo') };
    dataRows = records.slice(1);
  } else {
    if (headerCells.length > 4) {
      return {
        ok: false,
        error: '没有表头时请按 to,amount,asset,memo 排列，最多 4 列。也可以加上表头。',
      };
    }
    columns = { to: 0, amount: 1, asset: 2, memo: 3 };
  }

  if (dataRows.length === 0) return { ok: false, error: '文件里只有表头，没有转账数据' };
  if (dataRows.length > MAX_ROWS) {
    return { ok: false, error: `一次最多 ${MAX_ROWS} 笔。请把文件拆开后再上传。` };
  }

  const rows: ParsedRow[] = dataRows.map((record, index) => {
    const read = (column: number | undefined) => (column === undefined ? '' : (record[column]?.value ?? '').trim());
    return {
      id: `${record[0]?.line ?? index + 1}-${index + 1}`,
      line: record[0]?.line ?? index + 1,
      to: read(columns.to),
      amount: read(columns.amount),
      asset: read(columns.asset),
      memo: read(columns.memo),
    };
  });

  return { ok: true, rows };
}
