import { formatInteger } from './amount.ts';

const ASSET_ID = /^1\.3\.(?:0|[1-9]\d*)$/;
const MAX_DEPTH = 4;

/** Protocol operation ids 0–77, in chain order. */
const CATALOG: [string, string, string, string][] = [
  ['transfer', '转账', 'a transfer', 'from'],
  ['limit_order_create', '限价单', 'a limit order', 'seller'],
  ['limit_order_cancel', '撤单', 'a limit-order cancellation', 'fee_paying_account'],
  ['call_order_update', '调整抵押债仓', 'a call-order update', 'funding_account'],
  ['fill_order', '订单成交', 'an order fill', 'account_id'],
  ['account_create', '注册账户', 'an account registration', 'registrar'],
  ['account_update', '修改账户', 'an account update', 'account'],
  ['account_whitelist', '账户白名单或黑名单', 'an account listing change', 'authorizing_account'],
  ['account_upgrade', '升级终身会员', 'a lifetime-membership upgrade', 'account_to_upgrade'],
  ['account_transfer', '转让账户', 'an account transfer', 'account_id'],
  ['asset_create', '创建资产', 'an asset creation', 'issuer'],
  ['asset_update', '修改资产', 'an asset update', 'issuer'],
  ['asset_update_bitasset', '修改智能资产', 'a bitasset update', 'issuer'],
  ['asset_update_feed_producers', '修改喂价人', 'a feed-producer update', 'issuer'],
  ['asset_issue', '发行资产', 'an asset issuance', 'issuer'],
  ['asset_reserve', '销毁资产', 'an asset reserve (burn)', 'payer'],
  ['asset_fund_fee_pool', '注资手续费池', 'a fee-pool deposit', 'from_account'],
  ['asset_settle', '强制清算', 'a force settlement', 'account'],
  ['asset_global_settle', '全局清算', 'a global settlement', 'issuer'],
  ['asset_publish_feed', '发布喂价', 'a price feed', 'publisher'],
  ['witness_create', '创建见证人', 'a witness creation', 'witness_account'],
  ['witness_update', '修改见证人', 'a witness update', 'witness_account'],
  ['proposal_create', '创建提案', 'a proposal', 'fee_paying_account'],
  ['proposal_update', '更新提案', 'a proposal update', 'fee_paying_account'],
  ['proposal_delete', '删除提案', 'a proposal deletion', 'fee_paying_account'],
  ['withdraw_permission_create', '授权定期提款', 'a withdrawal permission', 'withdraw_from_account'],
  ['withdraw_permission_update', '修改提款授权', 'a withdrawal-permission update', 'withdraw_from_account'],
  ['withdraw_permission_claim', '按授权提款', 'a withdrawal claim', 'withdraw_to_account'],
  ['withdraw_permission_delete', '撤销提款授权', 'a withdrawal-permission deletion', 'withdraw_from_account'],
  ['committee_member_create', '创建理事会成员', 'a committee-member creation', 'committee_member_account'],
  ['committee_member_update', '修改理事会成员', 'a committee-member update', 'committee_member_account'],
  ['committee_member_update_global_parameters', '修改全局链参数', 'a global-parameter change', ''],
  ['vesting_balance_create', '创建锁仓', 'a vesting balance', 'creator'],
  ['vesting_balance_withdraw', '提取锁仓', 'a vesting withdrawal', 'owner'],
  ['worker_create', '创建预算工人', 'a worker proposal', 'owner'],
  ['custom', '自定义数据', 'custom data', 'payer'],
  ['assert', '链上断言', 'an assert', 'fee_paying_account'],
  ['balance_claim', '领取余额', 'a balance claim', 'deposit_to_account'],
  ['override_transfer', '发行人强制转账', 'an override transfer', 'issuer'],
  ['transfer_to_blind', '转入隐私余额', 'a transfer to blind', 'from'],
  ['blind_transfer', '隐私转账', 'a blind transfer', ''],
  ['transfer_from_blind', '从隐私余额转出', 'a transfer from blind', ''],
  ['asset_settle_cancel', '取消清算', 'a settlement cancellation', 'account'],
  ['asset_claim_fees', '提取市场手续费', 'a market-fee claim', 'issuer'],
  ['fba_distribute', 'FBA 分配', 'an FBA distribution', 'account_id'],
  ['bid_collateral', '抵押竞价', 'a collateral bid', 'bidder'],
  ['execute_bid', '竞价成交', 'a bid execution', 'bidder'],
  ['asset_claim_pool', '提取手续费池', 'a fee-pool claim', 'issuer'],
  ['asset_update_issuer', '转让资产发行人', 'an issuer change', 'issuer'],
  ['htlc_create', '创建哈希时间锁', 'an HTLC', 'from'],
  ['htlc_redeem', '兑付哈希时间锁', 'an HTLC redeem', 'redeemer'],
  ['htlc_redeemed', '哈希时间锁已兑付', 'an HTLC redeemed notice', 'to'],
  ['htlc_extend', '延长哈希时间锁', 'an HTLC extension', 'update_issuer'],
  ['htlc_refund', '哈希时间锁退款', 'an HTLC refund', 'to'],
  ['custom_authority_create', '创建自定义权限', 'a custom authority', 'account'],
  ['custom_authority_update', '修改自定义权限', 'a custom-authority update', 'account'],
  ['custom_authority_delete', '删除自定义权限', 'a custom-authority deletion', 'account'],
  ['ticket_create', '创建投票锁仓票', 'a voting ticket', 'account'],
  ['ticket_update', '修改投票锁仓票', 'a voting-ticket update', 'account'],
  ['liquidity_pool_create', '创建流动池', 'a liquidity-pool creation', 'account'],
  ['liquidity_pool_delete', '删除流动池', 'a liquidity-pool deletion', 'account'],
  ['liquidity_pool_deposit', '向流动池添加流动性', 'a liquidity-pool deposit', 'account'],
  ['liquidity_pool_withdraw', '从流动池撤出流动性', 'a liquidity-pool withdrawal', 'account'],
  ['liquidity_pool_exchange', '流动池兑换', 'a liquidity-pool exchange', 'account'],
  ['samet_fund_create', '创建闪电贷资金池', 'a same-t fund', 'owner_account'],
  ['samet_fund_delete', '删除闪电贷资金池', 'a same-t fund deletion', 'owner_account'],
  ['samet_fund_update', '修改闪电贷资金池', 'a same-t fund update', 'owner_account'],
  ['samet_fund_borrow', '闪电贷借款', 'a same-t borrow', 'borrower'],
  ['samet_fund_repay', '闪电贷还款', 'a same-t repayment', 'account'],
  ['credit_offer_create', '创建借贷报价', 'a credit offer', 'owner_account'],
  ['credit_offer_delete', '删除借贷报价', 'a credit-offer deletion', 'owner_account'],
  ['credit_offer_update', '修改借贷报价', 'a credit-offer update', 'owner_account'],
  ['credit_offer_accept', '接受借贷', 'a credit-offer acceptance', 'borrower'],
  ['credit_deal_repay', '偿还借贷', 'a credit repayment', 'account'],
  ['credit_deal_expired', '借贷到期', 'a credit-deal expiry', 'borrower'],
  ['liquidity_pool_update', '修改流动池费率', 'a liquidity-pool fee update', 'account'],
  ['credit_deal_update', '修改借贷自动还款', 'a credit-deal update', 'account'],
  ['limit_order_update', '修改限价单', 'a limit-order update', 'seller'],
];

const BY_ID = new Map(CATALOG.map((entry, id) => [id, { id, name: entry[0], zh: entry[1], en: entry[2], actor: entry[3] }] as const));
const BY_NAME = new Map([...BY_ID.values()].map((entry) => [entry.name, entry]));

export type AssetFact = { precision: number; symbol?: string };
export type AssetBook = Record<string, AssetFact>;
export type Line = [string, string];

export type NormalizedOp = {
  id: number | null;
  name: string;
  known: boolean;
  body: Record<string, unknown>;
  nested: NormalizedOp[];
};

export type ParsedDocument = {
  kind: 'transaction' | 'operation' | 'list';
  operations: NormalizedOp[];
};

export type DecodedOp = {
  id: number | null;
  name: string;
  known: boolean;
  lines: Line[];
  nested: DecodedOp[];
};

export const DECODE_ERROR_TEXT: Record<string, Line> = {
  invalid_json: ['这段不是合法的 JSON。', 'This is not valid JSON.'],
  empty: ['请先贴上交易或操作。', 'Paste a transaction or an operation first.'],
  unrecognized: ['认不出这是一笔交易还是一个操作。交易要有 operations 数组；操作要写成 [名称或编号, 内容]。', 'This is neither a transaction nor an operation. A transaction needs an operations array. An operation is [name or id, body].'],
};

export function collectAssetIds(value: unknown, into = new Set<string>()): string[] {
  if (typeof value === 'string') {
    if (ASSET_ID.test(value)) into.add(value);
    return [...into];
  }
  if (!value || typeof value !== 'object') return [...into];
  if (Array.isArray(value)) {
    value.forEach((item) => collectAssetIds(item, into));
    return [...into];
  }
  Object.values(value as Record<string, unknown>).forEach((child) => collectAssetIds(child, into));
  return [...into];
}

export function parseDocument(text: string): { ok: true; document: ParsedDocument } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: 'empty' };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
  if (value && typeof value === 'object' && !Array.isArray(value) && Array.isArray((value as { operations?: unknown }).operations)) {
    const operations = normalizeList((value as { operations: unknown[] }).operations);
    if (!operations) return { ok: false, error: 'unrecognized' };
    if (operations.length === 0) return { ok: false, error: 'empty' };
    return { ok: true, document: { kind: 'transaction', operations } };
  }
  if (isOperation(value)) {
    const operation = normalizeOp(value, 0);
    if (!operation) return { ok: false, error: 'unrecognized' };
    return { ok: true, document: { kind: 'operation', operations: [operation] } };
  }
  if (Array.isArray(value) && value.every((item) => isOperation(item) || isWrapped(item))) {
    const operations = normalizeList(value);
    if (!operations || operations.length === 0) return { ok: false, error: operations ? 'empty' : 'unrecognized' };
    return { ok: true, document: { kind: 'list', operations } };
  }
  return { ok: false, error: 'unrecognized' };
}

export function explainDocument(document: ParsedDocument, book: AssetBook = {}): DecodedOp[] {
  return document.operations.map((operation) => explainOp(operation, book));
}

function explainOp(operation: NormalizedOp, book: AssetBook): DecodedOp {
  const unknown: Line = [
    `不认识这个操作（${operation.name}，编号 ${operation.id ?? '无'}）。协议操作表里没有对应项。`,
    `Unknown operation (${operation.name}, id ${operation.id ?? 'none'}). It is not in the protocol operation list.`,
  ];
  const lines = operation.known ? specificLines(operation, book) : [unknown];
  return {
    id: operation.id,
    name: operation.name,
    known: operation.known,
    lines,
    nested: operation.nested.map((child) => explainOp(child, book)),
  };
}

function specificLines(operation: NormalizedOp, book: AssetBook): Line[] {
  const body = operation.body;
  const who = text(body[BY_NAME.get(operation.name)?.actor ?? '']);
  switch (operation.name) {
    case 'transfer':
      return [join([same(text(body.from)), [' 把 ', ' sends '], amount(body.amount, book), [' 转给 ', ' to '], same(text(body.to)), ['。', '.']]), ...memoLine(body.memo)];
    case 'limit_order_create':
      return [join([
        same(text(body.seller)),
        [' 挂限价单，卖出 ', ' places a limit order selling '],
        amount(body.amount_to_sell, book),
        ['，最少收到 ', ' for at least '],
        amount(body.min_to_receive, book),
        ['。到期 ', '. It expires at '],
        same(text(body.expiration)),
        body.fill_or_kill
          ? ['。不能立刻全部成交就会失败。', '. It fails unless it fills completely right away.']
          : ['。没卖掉的部分会留在订单簿上，直到到期。', '. Any remainder stays on the book until expiration.'],
      ])];
    case 'limit_order_cancel':
      return [[`${text(body.fee_paying_account)} 撤销限价单 ${text(body.order)}。`, `${text(body.fee_paying_account)} cancels limit order ${text(body.order)}.`]];
    case 'limit_order_update':
      return [join([
        [`${text(body.seller)} 修改限价单 ${text(body.order)}。`, `${text(body.seller)} updates limit order ${text(body.order)}. `],
        body.new_price ? ['新价格的卖出边是 ', 'The new price sells '] : same(''),
        body.new_price ? amount((body.new_price as { base?: unknown }).base, book) : same(''),
        body.new_price ? ['，收到边是 ', ' for '] : same(''),
        body.new_price ? amount((body.new_price as { quote?: unknown }).quote, book) : same(''),
        body.new_price ? ['。', '. '] : same(''),
        body.delta_amount_to_sell ? ['卖出数量变化 ', 'The sell amount changes by '] : same(''),
        body.delta_amount_to_sell ? amount(body.delta_amount_to_sell, book) : same(''),
        body.delta_amount_to_sell ? ['。', '. '] : same(''),
        body.new_expiration ? [`新的到期时间是 ${text(body.new_expiration)}。`, `The new expiration is ${text(body.new_expiration)}.`] : same(''),
      ])];
    case 'call_order_update':
      return [join([
        same(text(body.funding_account)),
        [' 调整债仓，抵押变化 ', ' updates a call order. Collateral changes by '],
        amount(body.delta_collateral, book),
        ['，债务变化 ', ', debt by '],
        amount(body.delta_debt, book),
        ['。', '.'],
      ])];
    case 'asset_create': {
      const options = record(body.common_options);
      const supply = amountValue(options.max_supply, text(body.precision), body.symbol);
      return [[
        `${text(body.issuer)} 创建资产 ${text(body.symbol)}，精度 ${text(body.precision)}。最大供应量 ${supply[0]}。${options.market_fee_percent != null ? `市场费 ${percent(options.market_fee_percent)}。` : ''}${body.bitasset_opts ? '这是智能资产。' : '这是普通用户资产。'}`,
        `${text(body.issuer)} creates asset ${text(body.symbol)} with precision ${text(body.precision)}. Max supply is ${supply[1]}. ${options.market_fee_percent != null ? `Market fee ${percent(options.market_fee_percent)}. ` : ''}${body.bitasset_opts ? 'It is a bitasset.' : 'It is a user-issued asset.'}`,
      ]];
    }
    case 'asset_issue':
      return [join([[`${text(body.issuer)} 向 ${text(body.issue_to_account)} 发行 `, `${text(body.issuer)} issues `], amount(body.asset_to_issue, book), ['。', ` to ${text(body.issue_to_account)}.`]]), ...memoLine(body.memo)];
    case 'asset_reserve':
      return [join([same(text(body.payer)), [' 销毁 ', ' burns '], amount(body.amount_to_reserve, book), ['。销毁后不能恢复。', '. This cannot be undone.']])];
    case 'asset_fund_fee_pool':
      return [join([[`${text(body.from_account)} 向资产 ${text(body.asset_id)} 的手续费池注入 `, `${text(body.from_account)} adds `], amount({ amount: body.amount, asset_id: '1.3.0' }, book), ['。', ` to the fee pool of asset ${text(body.asset_id)}.`]])];
    case 'override_transfer':
      return [join([
        same(text(body.issuer)),
        [' 强制把 ', ' forcibly moves '],
        amount(body.amount, book),
        [' 从 ', ' from '],
        same(text(body.from)),
        [' 转到 ', ' to '],
        same(text(body.to)),
        ['。', '.'],
      ]), ...memoLine(body.memo)];
    case 'account_create':
      return [[`${text(body.registrar)} 注册账户 ${text(body.name)}。推荐人是 ${text(body.referrer)}。`, `${text(body.registrar)} registers account ${text(body.name)}. The referrer is ${text(body.referrer)}.`]];
    case 'account_update':
      return [[`${text(body.account)} 修改账户。${body.owner ? '包含所有者权限。' : ''}${body.active ? '包含活跃权限。' : ''}${body.new_options ? '包含账户选项。' : ''}`, `${text(body.account)} updates the account. ${body.owner ? 'Owner authority is included. ' : ''}${body.active ? 'Active authority is included. ' : ''}${body.new_options ? 'Account options are included.' : ''}`]];
    case 'proposal_create':
      return [[
        `${text(body.fee_paying_account)} 发起提案，到期 ${text(body.expiration_time)}。里面有 ${operation.nested.length} 个操作，要等所需账户批准后才会执行。手续费由这个账户支付。`,
        `${text(body.fee_paying_account)} creates a proposal that expires at ${text(body.expiration_time)}. It contains ${operation.nested.length} operation(s), which run only after the required accounts approve. This account pays the fee.`,
      ]];
    case 'proposal_update':
      return [[
        `${text(body.fee_paying_account)} 更新提案 ${text(body.proposal)}。${listField(body, 'active_approvals_to_add', '新增活跃批准', 'adds active approvals')}${listField(body, 'active_approvals_to_remove', '取消活跃批准', 'removes active approvals')}`,
        `${text(body.fee_paying_account)} updates proposal ${text(body.proposal)}. ${listField(body, 'active_approvals_to_add', '新增活跃批准', 'adds active approvals', true)}${listField(body, 'active_approvals_to_remove', '取消活跃批准', 'removes active approvals', true)}`,
      ]];
    case 'proposal_delete':
      return [[`${text(body.fee_paying_account)} 删除提案 ${text(body.proposal)}。${body.using_owner_authority ? '使用所有者权限。' : ''}`, `${text(body.fee_paying_account)} deletes proposal ${text(body.proposal)}. ${body.using_owner_authority ? 'It uses owner authority.' : ''}`]];
    case 'liquidity_pool_create':
      return [[`${text(body.account)} 创建流动池，资产 A ${text(body.asset_a)}，资产 B ${text(body.asset_b)}，份额资产 ${text(body.share_asset)}。吃单费 ${percent(body.taker_fee_percent)}，撤出费 ${percent(body.withdrawal_fee_percent)}。`, `${text(body.account)} creates a liquidity pool for ${text(body.asset_a)} and ${text(body.asset_b)}, share asset ${text(body.share_asset)}. Taker fee ${percent(body.taker_fee_percent)}, withdrawal fee ${percent(body.withdrawal_fee_percent)}.`]];
    case 'liquidity_pool_delete':
      return [[`${text(body.account)} 删除流动池 ${text(body.pool)}。`, `${text(body.account)} deletes liquidity pool ${text(body.pool)}.`]];
    case 'liquidity_pool_deposit':
      return [join([[`${text(body.account)} 向流动池 ${text(body.pool)} 添加 `, `${text(body.account)} deposits `], amount(body.amount_a, book), [' 和 ', ' and '], amount(body.amount_b, book), ['。', ` into pool ${text(body.pool)}.`]])];
    case 'liquidity_pool_withdraw':
      return [join([[`${text(body.account)} 从流动池 ${text(body.pool)} 撤出份额 `, `${text(body.account)} withdraws `], amount(body.share_amount, book), ['。', ` from pool ${text(body.pool)}.`]])];
    case 'liquidity_pool_exchange':
      return [join([[`${text(body.account)} 在流动池 ${text(body.pool)} 卖出 `, `${text(body.account)} swaps `], amount(body.amount_to_sell, book), ['，最少收到 ', ` in pool ${text(body.pool)} for at least `], amount(body.min_to_receive, book), ['。', '.']])];
    case 'liquidity_pool_update':
      return [[`${text(body.account)} 修改流动池 ${text(body.pool)}。${body.taker_fee_percent != null ? `吃单费改为 ${percent(body.taker_fee_percent)}。` : ''}${body.withdrawal_fee_percent != null ? `撤出费改为 ${percent(body.withdrawal_fee_percent)}。` : ''}`, `${text(body.account)} updates pool ${text(body.pool)}. ${body.taker_fee_percent != null ? `Taker fee becomes ${percent(body.taker_fee_percent)}. ` : ''}${body.withdrawal_fee_percent != null ? `Withdrawal fee becomes ${percent(body.withdrawal_fee_percent)}.` : ''}`]];
    case 'htlc_create':
      return [join([[`${text(body.from)} 创建哈希时间锁，付给 ${text(body.to)} `, `${text(body.from)} creates an HTLC paying `], amount(body.amount, book), [`。领取期限 ${text(body.claim_period_seconds)} 秒。`, ` to ${text(body.to)}. The claim period is ${text(body.claim_period_seconds)} seconds.`]])];
    case 'htlc_redeem':
      return [[`${text(body.redeemer)} 用原像兑付哈希时间锁 ${text(body.htlc_id)}。`, `${text(body.redeemer)} redeems HTLC ${text(body.htlc_id)} with a preimage.`]];
    case 'vesting_balance_create':
      return [join([[`${text(body.creator)} 为 ${text(body.owner)} 创建锁仓 `, `${text(body.creator)} creates a vesting balance of `], amount(body.amount, book), ['。', ` for ${text(body.owner)}.`]])];
    case 'vesting_balance_withdraw':
      return [join([[`${text(body.owner)} 从锁仓 ${text(body.vesting_balance)} 提取 `, `${text(body.owner)} withdraws `], amount(body.amount, book), ['。', ` from vesting balance ${text(body.vesting_balance)}.`]])];
    case 'balance_claim':
      return [join([same(text(body.deposit_to_account)), [' 领取余额 ', ' claims balance '], same(text(body.balance_to_claim)), ['，金额 ', ' for '], amount(body.total_claimed, book), ['。', '.']])];
    case 'asset_publish_feed':
      return [[`${text(body.publisher)} 为资产 ${text(body.asset_id)} 发布喂价。`, `${text(body.publisher)} publishes a feed for asset ${text(body.asset_id)}.`]];
    case 'asset_settle':
      return [join([same(text(body.account)), [' 强制清算 ', ' force-settles '], amount(body.amount, book), ['。', '.']])];
    default:
      return genericLines(operation, book, who);
  }
}

function genericLines(operation: NormalizedOp, book: AssetBook, actor: string): Line[] {
  const entry = operation.id != null ? BY_ID.get(operation.id) : undefined;
  const lines: Line[] = [[
    `这是${entry?.zh ?? operation.name}（${operation.name}，编号 ${operation.id ?? '无'}）。`,
    `This is ${entry?.en ?? operation.name} (${operation.name}, id ${operation.id ?? 'none'}).`,
  ]];
  if (actor) lines.push([`执行账户是 ${actor}。`, `The acting account is ${actor}.`]);
  for (const described of findAmounts(operation.body, book)) lines.push(described);
  return lines;
}

function findAmounts(value: unknown, book: AssetBook, into: Line[] = []): Line[] {
  if (!value || typeof value !== 'object') return into;
  if (isAsset(value)) {
    const described = amount(value, book);
    into.push([`数量 ${described[0]}。`, `Amount ${described[1]}.`]);
    return into;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => findAmounts(item, book, into));
    return into;
  }
  Object.values(value as Record<string, unknown>).forEach((child) => findAmounts(child, book, into));
  return into;
}

function memoLine(memo: unknown): Line[] {
  if (memo == null || memo === '') return [];
  if (typeof memo === 'string') return [[`备注：${memo}。`, `Memo: ${memo}.`]];
  return [['备注是加密对象，页面读不出原文。', 'The memo is encrypted, so this page cannot read it.']];
}

function listField(body: Record<string, unknown>, key: string, zh: string, en: string, english = false): string {
  const value = body[key];
  if (!Array.isArray(value) || value.length === 0) return '';
  const joined = value.map((item) => text(item)).join(', ');
  return english ? `${en}: ${joined}. ` : `${zh}：${joined}。`;
}

function amount(value: unknown, book: AssetBook): Line {
  if (!isAsset(value)) return same(text(value));
  const id = String(value.asset_id);
  const fact = book[id];
  const raw = integerText(value.amount);
  if (!fact || !Number.isInteger(fact.precision) || fact.precision < 0) {
    return [`原始整数 ${raw}（资产 ${id}，精度未知）`, `raw integer ${raw} (asset ${id}, precision unknown)`];
  }
  const human = formatInteger(raw.replace('-', ''), fact.precision).replace(/0+$/, '').replace(/\.$/, '');
  const signed = raw.startsWith('-') ? `-${human}` : human;
  return same(`${signed} ${fact.symbol ?? id}`);
}

function same(value: string): Line {
  return [value, value];
}

function join(parts: Line[]): Line {
  return [parts.map((part) => part[0]).join(''), parts.map((part) => part[1]).join('')];
}

function amountValue(value: unknown, precisionText: string, symbol: unknown): Line {
  const precision = Number(precisionText);
  const raw = integerText(value);
  if (!Number.isInteger(precision) || precision < 0 || !/^-?\d+$/.test(raw)) {
    return [`原始整数 ${raw || '—'}，精度未知`, `raw integer ${raw || '—'}, precision unknown`];
  }
  const human = formatInteger(raw.replace('-', ''), precision).replace(/0+$/, '').replace(/\.$/, '');
  return same(`${raw.startsWith('-') ? '-' : ''}${human} ${text(symbol)}`);
}

function percent(value: unknown): string {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(number)) return text(value);
  const whole = Math.trunc(number / 100);
  const fraction = Math.abs(number % 100);
  const shown = fraction === 0 ? `${whole}%` : `${whole}.${String(fraction).padStart(2, '0')}%`;
  return `${number} (${shown})`;
}

function isAsset(value: unknown): value is { amount: unknown; asset_id: unknown } {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && 'amount' in value && 'asset_id' in value);
}

function integerText(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return value;
  return text(value);
}

function text(value: unknown): string {
  if (value == null || value === '') return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '—';
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function isOperation(value: unknown): value is [unknown, unknown] {
  return Array.isArray(value) && value.length >= 2 && (typeof value[0] === 'string' || typeof value[0] === 'number') && value[1] != null && typeof value[1] === 'object' && !Array.isArray(value[1]);
}

function isWrapped(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && 'op' in value);
}

function normalizeList(values: unknown[]): NormalizedOp[] | null {
  const operations = values.map((value) => normalizeOp(value, 0));
  if (operations.some((operation) => operation === null)) return null;
  return operations as NormalizedOp[];
}

function normalizeOp(value: unknown, depth: number): NormalizedOp | null {
  if (isWrapped(value)) return normalizeOp((value as { op: unknown }).op, depth);
  if (!isOperation(value)) return null;
  const [type, rawBody] = value;
  const body = rawBody as Record<string, unknown>;
  const id = typeof type === 'number' && Number.isInteger(type) ? type : BY_NAME.get(String(type))?.id ?? null;
  const name = typeof type === 'string' ? type : BY_ID.get(type as number)?.name ?? String(type);
  const known = id != null && BY_ID.has(id) && (typeof type !== 'string' || BY_NAME.has(type));
  const nested = depth < MAX_DEPTH && (name === 'proposal_create' || id === 22)
    ? (Array.isArray(body.proposed_ops) ? body.proposed_ops.map((item) => normalizeOp(item, depth + 1)).filter((item): item is NormalizedOp => item !== null) : [])
    : [];
  return { id, name, known, body, nested };
}
