import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'zh' | 'en';

const STRINGS = {
  title: ['批量转账台', 'Batch transfer'],
  navTransfer: ['批量转账', 'Batch transfer'],
  navCreate: ['创建资产', 'Create asset'],
  navAmm: ['AMM', 'AMM'],
  navTrade: ['交易', 'Trade'],
  navDecode: ['操作解码', 'Decode'],
  navDust: ['换成 BTS', 'To BTS'],
  subtitle: ['用 CubWallet 签名。本页不接触私钥。', 'Signed with CubWallet. This page never sees your keys.'],
  langZh: ['中文', '中文'],
  langEn: ['EN', 'EN'],
  day: ['白天', 'Day'],
  night: ['晚上', 'Night'],
  apiConnecting: ['API 连接中', 'API connecting'],
  apiConnected: ['API 已连接', 'API connected'],
  apiDown: ['API 未连接', 'API disconnected'],
  apiPing: ['{ms} ms', '{ms} ms'],
  connect: ['连接', 'Connect'],
  disconnect: ['断开', 'Disconnect'],
  connecting: ['等待确认', 'Waiting'],
  payer: ['付款账户', 'Paying account'],
  notConnected: ['未连接', 'Not connected'],
  noWallet: ['未检测到 CubWallet。', 'CubWallet was not detected.'],
  install: ['安装', 'Install'],
  notCub: ['检测到 window.bitshares，但未标记为 CubWallet。', 'window.bitshares is present, but it is not marked as CubWallet.'],
  fileProtocol: ['请用 http://127.0.0.1 或 https 打开。', 'Open this page over http://127.0.0.1 or https.'],
  previewMainnet: ['预览按主网', 'Preview uses mainnet'],
  list: ['名单', 'List'],
  listHint: ['列：to, amount, asset, memo。资产可留空。可上传，也可直接粘贴。', 'Columns: to, amount, asset, memo. Asset can be empty. Upload a file or paste text.'],
  chooseCsv: ['选择 CSV', 'Choose CSV'],
  sample: ['示例', 'Sample'],
  loadSample: ['载入示例', 'Load sample'],
  pasteLabel: ['粘贴或输入', 'Paste or type'],
  pastePlaceholder: ['to,amount,asset,memo\nalice,1.5,BTS,备注', 'to,amount,asset,memo\nalice,1.5,BTS,note'],
  checkText: ['核对这段文字', 'Check this text'],
  xlsx: ['请上传 CSV，不要上传 Excel 工作簿。', 'Upload a CSV file, not an Excel workbook.'],
  tooBig: ['文件超过 1MB。', 'The file is larger than 1MB.'],
  readFail: ['读取文件失败', 'Could not read the file'],
  replaceTitle: ['替换名单', 'Replace the list'],
  replaceBody: ['已广播的交易不会撤销。替换只清掉本页结果。', 'Broadcast transactions stay on chain. Replacing the list only clears this page.'],
  cancel: ['取消', 'Cancel'],
  replace: ['替换', 'Replace'],
  preview: ['核对', 'Preview'],
  recheck: ['重新核对', 'Check again'],
  dropInvalid: ['删除无效行', 'Remove invalid rows'],
  emptyList: ['还没有名单。', 'No list yet.'],
  counts: ['{rows} 行 · 有效 {ok} · 无效 {bad}', '{rows} rows · {ok} valid · {bad} invalid'],
  checkingCount: ['核对中 {n}', 'Checking {n}'],
  batchLine: ['直接转账 {direct} 次确认（每次最多 {directMax} 笔）。提议 {proposal} 次确认（每次最多 {proposalMax} 笔）。', 'Direct transfer: {direct} confirmation(s), up to {directMax} each. Proposal: {proposal} confirmation(s), up to {proposalMax} each.'],
  total: ['合计', 'Total'],
  locked: ['已有广播结果，名单已锁定。', 'A broadcast already succeeded, so the list is locked.'],
  colTo: ['收款', 'To'],
  colAmount: ['金额', 'Amount'],
  colMemo: ['备注', 'Memo'],
  colStatus: ['状态', 'Status'],
  ok: ['可提交', 'Ready'],
  checking: ['核对中', 'Checking'],
  core: ['核心资产', 'core asset'],
  deleteRow: ['删除第 {line} 行', 'Delete row {line}'],
  submit: ['提交', 'Submit'],
  direct: ['直接转账', 'Direct transfer'],
  directHint: ['从当前账户转出。一笔交易最多 {n} 笔。', 'Sends from the connected account. One transaction holds up to {n} transfers.'],
  aboutTimes: ['约 {n} 次。', 'About {n} confirmation(s).'],
  signTransfer: ['签名并广播', 'Sign and broadcast'],
  continueTransfer: ['继续剩余转账', 'Continue remaining transfers'],
  proposal: ['提议', 'Proposal'],
  proposalHint: ['一次确认最多 {n} 笔，放在同一个提案里。手续费由当前账户支付，转出要等来源账户批准。', 'One confirmation holds up to {n} transfers in a single proposal. The connected account pays the fee. Funds move after the source account approves.'],
  source: ['转出账户', 'Source account'],
  sourcePlaceholder: ['留空则使用当前账户。可填账户名或 1.2.x', 'Empty uses the connected account. Name or 1.2.x'],
  sourceChecking: ['正在核对转出账户', 'Checking the source account'],
  sourceReady: ['转出 {name}（{id}）。手续费仍由{payer}支付。', 'Transfers from {name} ({id}). The fee is still paid by {payer}.'],
  currentAccount: ['当前账户', 'the connected account'],
  memoWarn: ['备注要用来源账户的备注私钥加密。该账户不在这个钱包里时，请去掉备注。', 'Memos are encrypted with the source account memo key. Remove memos if that account is not in this wallet.'],
  custom: ['自定义', 'Custom'],
  expires: ['到期 {time}', 'Expires {time}'],
  duration: ['提议有效期', 'Proposal expiration'],
  signProposal: ['签名并广播提议', 'Sign and broadcast proposal'],
  continueProposal: ['继续剩余提议', 'Continue remaining proposals'],
  confirmTransfer: ['直接转账', 'Direct transfer'],
  confirmProposal: ['发起提议', 'Create proposal'],
  confirmSkip: ['已成功的确认会跳过。还要确认 {n} 次。', 'Successful confirmations are skipped. {n} left.'],
  confirmCount: ['共 {n} 次钱包确认。', '{n} wallet confirmation(s).'],
  nextBatch: ['下一次：{n} 笔', 'Next: {n} transfers'],
  proposalPack: ['这次会创建 {n} 个提案，转账都放在这同一个提案里，最多 {limit} 笔。', 'This confirmation creates {n} proposal(s). Its transfers stay in that proposal, up to {limit}.'],
  feeLine: ['手续费：{name}（{id}）', 'Fee: {name} ({id})'],
  fromLine: ['转出：{name}（{id}），批准后才会动这笔资金。', 'Source: {name} ({id}). Funds move only after approval.'],
  directFrom: ['从 {name}（{id}）直接转出。', 'Sends directly from {name} ({id}).'],
  back: ['返回', 'Back'],
  openWallet: ['打开钱包', 'Open wallet'],
  results: ['结果', 'Results'],
  resultMeta: ['{network}{mode} · 已完成 {done} / {total} 批{wait}', '{network}{mode} · {done} / {total} done{wait}'],
  modeProposal: ['提议', 'Proposal'],
  modeTransfer: ['直接转账', 'Direct transfer'],
  stay: [' · 请不要关闭此页', ' · Keep this page open'],
  clear: ['清空本页结果', 'Clear results'],
  batchItem: ['第 {n} 批 · {count} 笔', 'Batch {n} · {count}'],
  waitWallet: ['等待你在扩展窗口里确认。', 'Confirm this batch in the wallet window.'],
  broadcasted: ['已广播', 'Broadcast'],
  notBroadcast: ['钱包返回了结果，但未标记为已广播', 'The wallet returned a result without marking it broadcast'],
  copyTx: ['复制 txid', 'Copy txid'],
  copyProposal: ['复制提案编号', 'Copy proposal ids'],
  copied: ['已复制', 'Copied'],
  proposals: ['提案 {ids}', 'Proposals {ids}'],
  requery: ['重新查询提案编号', 'Look up proposal ids again'],
  skipped: ['前面的批次没有成功，这一批没有发送给钱包。', 'This batch was not sent because an earlier one failed.'],
  clearTitle: ['清空本页结果', 'Clear results on this page'],
  clearDanger: ['已经广播的转账或提议都还在链上，清空不会撤销它们。清空之后如果再次提交同一份名单，会再付一次。', 'Broadcast transfers and proposals stay on chain. Clearing this page does not undo them. Submitting the same list again pays again.'],
  clearSafe: ['只清除本页显示的进度。', 'This only clears the progress shown on this page.'],
  pending: ['等待', 'Waiting'],
  awaiting: ['请在 CubWallet 中确认', 'Confirm in CubWallet'],
  success: ['成功', 'Success'],
  failed: ['失败', 'Failed'],
  skippedStatus: ['未提交', 'Not sent'],
  footer: ['直接转账一笔交易最多 {direct} 笔。提议每次确认最多 {proposal} 笔，放在同一个提案里，批准后才会转出。', 'A direct transfer transaction holds up to {direct} operations. A proposal confirmation holds up to {proposal} transfers in one proposal, and funds move only after approval.'],
  hour1: ['1 小时', '1 hour'],
  hour6: ['6 小时', '6 hours'],
  hour24: ['24 小时', '24 hours'],
  day3: ['3 天', '3 days'],
  day7: ['7 天', '7 days'],
  opPreview: ['操作预览', 'Operation preview'],
  previewDirect: ['预览直接转账', 'Preview transfers'],
  previewProposalOps: ['预览提议', 'Preview proposal'],
  opPreviewHint: ['显示下一次确认会签名的操作。未连接钱包时，账户写成 1.2.x。上面的核对名单不变。', 'Shows the operations the next confirmation will sign. Without a wallet the account is 1.2.x. The checklist above stays as it is.'],
  opDirectSummary: ['下一次确认 {n} 笔 transfer，从 {id} 转出。', 'Next confirmation: {n} transfer operation(s), from {id}.'],
  opProposalSummary: ['下一次确认 {n} 笔，放在 {proposals} 个 proposal_create 里。手续费账户 {payer}。转出账户 {from}。到期 {time}。', 'Next confirmation: {n} transfers in {proposals} proposal_create. Fee payer {payer}. Source {from}. Expires {time}.'],
  opPlaceholder: ['未连接时预览里的账户是 1.2.x。签名会使用连接后的账户。', 'Without a wallet the preview account is 1.2.x. Signing uses the connected account.'],
} as const;

export type Key = keyof typeof STRINGS;

const MESSAGE_RULES: Array<[RegExp, string]> = [
  [/^金额格式不正确：(.*)$/, 'Invalid amount: $1'],
  [/^小数位超过资产精度 (\d+)$/, 'More decimal places than asset precision $1'],
  [/^金额必须大于 0$/, 'Amount must be greater than 0'],
  [/^金额超过链上允许的最大值$/, 'Amount exceeds the chain maximum'],
  [/^资产精度无效：(.*)$/, 'Invalid asset precision: $1'],
  [/^缺少收款账户$/, 'Missing recipient'],
  [/^备注超过 2048 字节$/, 'Memo is longer than 2048 bytes'],
  [/^账户格式不正确：(.*)$/, 'Invalid account: $1'],
  [/^资产格式不正确：(.*)$/, 'Invalid asset: $1'],
  [/^账户不存在：(.*)$/, 'Account not found: $1'],
  [/^资产不存在：(.*)$/, 'Asset not found: $1'],
  [/^核对失败：(.*)$/, 'Lookup failed: $1'],
  [/^请填写转出账户$/, 'Enter the source account'],
  [/^浏览器不会向 file:\/\/ 页面注入钱包。请用 http:\/\/127\.0\.0\.1 或 https 打开。$/, 'The wallet is not injected on file:// pages. Open http://127.0.0.1 or https.'],
  [/^还没有检测到 CubWallet。$/, 'CubWallet was not detected.'],
  [/^请先连接钱包，并选择付款账户。$/, 'Connect the wallet and choose the paying account.'],
  [/^正在等待钱包确认，请留在此页。$/, 'Waiting for the wallet. Stay on this page.'],
  [/^请先上传 CSV。$/, 'Add a list first.'],
  [/^正在向公共节点核对账户和资产。$/, 'Checking accounts and assets on a public node.'],
  [/^还有无效行。请删除或改掉后再提交。$/, 'Remove or fix the invalid rows before submitting.'],
  [/^没有可以提交的转账。$/, 'There is nothing to submit.'],
  [/^钱包所在网络无法解析账户名，已停止提交。$/, 'This network has no public node configured, so submission is stopped.'],
  [/^这批名单已经全部提交。$/, 'This list has already been submitted.'],
  [/^请沿用已经开始的方式，完成剩余批次。$/, 'Finish the remaining batches with the same method.'],
  [/^请把付款账户改回开始提交时的那个账户，再继续剩余批次。$/, 'Switch back to the original paying account before continuing.'],
  [/^正在核对转出账户$/, 'Checking the source account'],
  [/^请先确认转出账户存在$/, 'Confirm that the source account exists first.'],
  [/^请把转出账户改回开始提交时的账户，再继续剩余批次。$/, 'Switch back to the original source account before continuing.'],
  [/^请选择提议到期时间$/, 'Choose when the proposal expires'],
  [/^到期时间无效$/, 'That expiration is not valid'],
  [/^提议到期时间至少要在 30 分钟之后$/, 'The proposal must expire at least 30 minutes from now'],
  [/^提议到期时间最长 30 天$/, 'The proposal can expire at most 30 days from now'],
  [/^文件是空的$/, 'The file is empty'],
  [/^没有找到分隔符。请使用逗号、分号或制表符分隔列。$/, 'No delimiter found. Use commas, semicolons, or tabs.'],
  [/^CSV 里有未闭合的引号$/, 'The CSV has an unclosed quote'],
  [/^文件里没有转账数据$/, 'The file has no transfers'],
  [/^表头需要包含收款账户（to）和金额（amount）$/, 'The header needs a recipient (to) and an amount'],
  [/^没有表头时请按 to,amount,asset,memo 排列，最多 4 列。也可以加上表头。$/, 'Without a header, use to, amount, asset, memo, at most 4 columns.'],
  [/^文件里只有表头，没有转账数据$/, 'The file has a header but no transfers'],
  [/^一次最多 (\d+) 笔。请把文件拆开后再上传。$/, 'At most $1 rows. Split the file.'],
  [/^表头里有重复的列：(.*)$/, 'Duplicate column: $1'],
  [/^直接转账只能从当前连接的账户转出$/, 'A direct transfer can only be sent from the connected account'],
  [/^直接转账每次确认最多 (\d+) 笔$/, 'A direct transfer transaction can include at most $1 operations'],
  [/^提议每次确认最多 (\d+) 笔$/, 'A proposal confirmation can include at most $1 transfers'],
  [/^一个提议最多 (\d+) 笔转账$/, 'One proposal can include at most $1 transfers'],
  [/^一个提议最多 (\d+) 个操作$/, 'One proposal can include at most $1 operations'],
  [/^转账数据还没有核对完成$/, 'The transfer is not resolved yet'],
  [/^公共节点都连接失败：(.*)$/, 'Every public node failed: $1'],
  [/^当前网络没有配置公共查询节点，无法把账户名解析成编号。$/, 'No public node is configured for this network.'],
  [/^交易已广播。提案编号要等它进入区块后才能查到，可以稍后重新查询。$/, 'Broadcast. Proposal ids appear after the transaction is in a block.'],
  [/^已查到 (\d+) \/ (\d+) 个提案编号。交易已广播。提案编号要等它进入区块后才能查到，可以稍后重新查询。$/, 'Found $1 / $2 proposal ids. The rest appear after the transaction is in a block.'],
  [/^已查到 (\d+) \/ (\d+) 个提案编号。可以稍后再查。$/, 'Found $1 / $2 proposal ids. Try again shortly.'],
  [/^还没有查到提案编号。交易可能尚未进入区块，可以稍后再查。$/, 'No proposal id yet. The transaction may not be in a block.'],
  [/^请上传 CSV，不要上传 Excel 工作簿。$/, 'Upload a CSV file, not an Excel workbook.'],
  [/^文件超过 1MB。$/, 'The file is larger than 1MB.'],
  [/^读取文件失败$/, 'Could not read the file'],
];

type Vars = Record<string, string | number>;

function fill(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ''));
}

export function translate(lang: Lang, key: Key, vars?: Vars): string {
  return fill(STRINGS[key][lang === 'en' ? 1 : 0], vars);
}

export function translateNetwork(lang: Lang, label: string): string {
  if (lang === 'zh') return label;
  return label
    .replaceAll('BitShares 主网', 'BitShares mainnet')
    .replaceAll('BitShares 测试网', 'BitShares testnet')
    .replaceAll('未知网络', 'Unknown network')
    .replaceAll('chain id 无法识别', 'unrecognized chain id');
}

export function translateMessage(lang: Lang, text: string): string {
  if (lang === 'zh' || !text) return text;
  for (const [pattern, replacement] of MESSAGE_RULES) {
    if (pattern.test(text)) return text.replace(pattern, replacement);
  }
  return text;
}

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem('bts-tool-lang');
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {
    /* private mode */
  }
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

type I18nValue = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: Key, vars?: Vars) => string;
  msg: (text: string | null | undefined) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);
  const value = useMemo<I18nValue>(() => ({
    lang,
    setLang: (next) => {
      setLangState(next);
      try { localStorage.setItem('bts-tool-lang', next); } catch { /* ignore */ }
    },
    t: (key, vars) => translate(lang, key, vars),
    msg: (text) => translateMessage(lang, text ?? ''),
  }), [lang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n');
  return value;
}
