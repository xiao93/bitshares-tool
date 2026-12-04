import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  ASSET_BITS,
  DEFAULT_UIA_PERMISSIONS,
  PROTOCOL_DEFAULT_FEE_BTS,
  assetErrorText,
  buildAssetCreate,
  estimateCreateFee,
  formatCoreFee,
  humanSupplyCap,
  normalizeSymbol,
  parseAssetCreateFees,
  permissionMask,
  resolveAccountIds,
  resolveAssetIds,
  splitList,
  validatePrecision,
  validateSymbol,
  type AssetFeeSchedule,
} from '../lib/asset.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput, formatExpiration } from '../lib/expiration.ts';
import { useI18n } from '../i18n.tsx';
import { PLACEHOLDER_ACCOUNT, proposalCreateOperation, type Operation } from '../lib/ops.ts';
import type { BatchTool } from '../useBatchTool.ts';

const inputClass = 'mt-1.5 h-9 w-full border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

const EXPIRATION_PRESETS = [
  { hours: 1, key: 'hour1' },
  { hours: 6, key: 'hour6' },
  { hours: 24, key: 'hour24' },
  { hours: 72, key: 'day3' },
  { hours: 168, key: 'day7' },
] as const;

function localDateTimeValue(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

const BIT_COPY: Record<string, [string, string, string, string]> = {
  charge_market_fee: ['收取市场手续费', 'Charge market fee', '允许交易时收取挂单/吃单费。', 'Market trades may be charged a fee.'],
  white_list: ['白名单', 'Whitelist', '账户必须被列入白名单才能持有或转账。', 'Accounts must be whitelisted to hold or transfer this asset.'],
  override_authority: ['回收权限', 'Override', '发行者可以把资产转回自己。', 'The issuer may transfer the asset back to itself.'],
  transfer_restricted: ['限制转账', 'Transfer restricted', '每一笔转账都必须有发行者作为一方。', 'The issuer must be one party to every transfer.'],
  disable_confidential: ['禁止隐私交易', 'No confidential transfers', '不允许隐私转账。', 'Confidential transfers are disallowed.'],
  lock_max_supply: ['锁定最大供应量', 'Lock max supply', '勾选权限后，以后不能再提高最大供应量。', 'Setting the permission stops later increases of max supply.'],
  disable_new_supply: ['禁止新增供应', 'Disable new supply', '勾选权限后，以后不能再发行新币。', 'Setting the permission stops further issuance.'],
  disable_force_settle: ['禁止强制清算', 'Disable force settlement', '智能资产持有人不能强制按喂价结算。', 'Holders cannot force-settle this bitasset.'],
  global_settle: ['全局清算', 'Global settlement', '只作为权限：允许发行者触发全局清算。', 'Permission only: the owner may globally settle the bitasset.'],
  witness_fed_asset: ['见证人喂价', 'Witness feed', '由见证人提供价格。不能和委员会喂价同时打开。', 'Witnesses publish the price. Cannot be combined with a committee feed.'],
  committee_fed_asset: ['委员会喂价', 'Committee feed', '由委员会提供价格。不能和见证人喂价同时打开。', 'The committee publishes the price. Cannot be combined with a witness feed.'],
  disable_mcr_update: ['禁止改维持抵押率', 'Lock MCR updates', '勾选权限后不能再改维持抵押率。', 'Setting the permission locks maintenance collateral ratio updates.'],
  disable_icr_update: ['禁止改初始抵押率', 'Lock ICR updates', '勾选权限后不能再改初始抵押率。', 'Setting the permission locks initial collateral ratio updates.'],
  disable_mssr_update: ['禁止改强平抵押率', 'Lock MSSR updates', '勾选权限后不能再改最大短挤抵押率。', 'Setting the permission locks the maximum short squeeze ratio.'],
  disable_bsrm_update: ['禁止改黑天鹅处理', 'Lock black-swan method', '勾选权限后不能再改黑天鹅处理方式。', 'Setting the permission locks the black swan response method.'],
  disable_collateral_bidding: ['禁止抵押竞拍', 'Disable collateral bidding', '勾选权限后关闭抵押品竞拍。', 'Setting the permission disables collateral bidding.'],
};

function Field({ label, help, children }: { label: string; help: string; children: React.ReactNode }) {
  return (
    <label className="block py-2">
      <span className="text-sm font-medium">{label}</span>
      <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{help}</span>
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

function emptyToNull(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return Number(trimmed);
}

export function CreateAssetPanel({ tool }: { tool: BatchTool }) {
  const { lang, t, msg } = useI18n();
  const bi = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const [symbol, setSymbol] = useState('MYCOIN');
  const [precision, setPrecision] = useState('5');
  const [description, setDescription] = useState('');
  const [maxSupply, setMaxSupply] = useState('1000000');
  const [marketFee, setMarketFee] = useState('0');
  const [takerFee, setTakerFee] = useState('');
  const [maxMarketFee, setMaxMarketFee] = useState('');
  const [reward, setReward] = useState('');
  const [coreAmount, setCoreAmount] = useState('1');
  const [assetAmount, setAssetAmount] = useState('1');
  const [permissions, setPermissions] = useState<string[]>([...DEFAULT_UIA_PERMISSIONS]);
  const [flags, setFlags] = useState<string[]>([]);
  const [whitelistAccounts, setWhitelistAccounts] = useState('');
  const [blacklistAccounts, setBlacklistAccounts] = useState('');
  const [feeSharing, setFeeSharing] = useState('');
  const [whitelistMarkets, setWhitelistMarkets] = useState('');
  const [blacklistMarkets, setBlacklistMarkets] = useState('');
  const [smartcoin, setSmartcoin] = useState(false);
  const [backing, setBacking] = useState('BTS');
  const [feedLife, setFeedLife] = useState('86400');
  const [minFeeds, setMinFeeds] = useState('1');
  const [settleDelay, setSettleDelay] = useState('86400');
  const [settleOffset, setSettleOffset] = useState('0');
  const [settleVolume, setSettleVolume] = useState('2000');
  const [icr, setIcr] = useState('');
  const [mcr, setMcr] = useState('');
  const [mssr, setMssr] = useState('');
  const [marginFee, setMarginFee] = useState('');
  const [settleFee, setSettleFee] = useState('');
  const [bsrm, setBsrm] = useState('');
  const [prediction, setPrediction] = useState(false);
  const [fees, setFees] = useState<AssetFeeSchedule | null>(null);
  const [preview, setPreview] = useState('');
  const [previewKind, setPreviewKind] = useState<'direct' | 'proposal' | null>(null);
  const [proposalMeta, setProposalMeta] = useState<{ feePayer: string; issuer: string; expiration: string } | null>(null);
  const [expirationChoice, setExpirationChoice] = useState<number | 'custom'>(24);
  const [customExpiration, setCustomExpiration] = useState('');
  const [issuerText, setIssuerText] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [signing, setSigning] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);
  const [signError, setSignError] = useState<string | null>(null);

  const precisionNumber = Number(precision);
  const symbolError = validateSymbol(symbol);
  const precisionError = validatePrecision(precisionNumber);
  const descriptionBytes = new TextEncoder().encode(description).length;

  useEffect(() => {
    if (!tool.nodeReady) {
      setFees(null);
      return;
    }
    let cancelled = false;
    void tool.queryNode('get_global_properties', []).then((props) => {
      if (!cancelled) setFees(parseAssetCreateFees(props));
    }).catch(() => {
      if (!cancelled) setFees(null);
    });
    return () => { cancelled = true; };
  }, [tool.nodeReady]);

  const feeText = useMemo(() => {
    const normalized = normalizeSymbol(symbol);
    if (symbolError || !fees) {
      return bi(
        `未使用链上报价。协议默认：3 字符 ${PROTOCOL_DEFAULT_FEE_BTS.symbol3} BTS，4 字符 ${PROTOCOL_DEFAULT_FEE_BTS.symbol4} BTS，更长 ${PROTOCOL_DEFAULT_FEE_BTS.longSymbol} BTS，描述越长再加数据费。实际以钱包窗口为准。`,
        `Chain fee not loaded. Protocol defaults: 3 characters ${PROTOCOL_DEFAULT_FEE_BTS.symbol3} BTS, 4 characters ${PROTOCOL_DEFAULT_FEE_BTS.symbol4} BTS, longer ${PROTOCOL_DEFAULT_FEE_BTS.longSymbol} BTS, plus a data fee for the description. The wallet window is final.`,
      );
    }
    const estimate = estimateCreateFee(fees, normalized, descriptionBytes);
    return bi(
      `按当前链上费用估计：符号 ${formatCoreFee(estimate.base)} BTS，描述约 ${formatCoreFee(estimate.data)} BTS，合计约 ${formatCoreFee(estimate.total)} BTS。最终以钱包窗口为准。`,
      `Estimated from the current chain fee: symbol ${formatCoreFee(estimate.base)} BTS, description about ${formatCoreFee(estimate.data)} BTS, about ${formatCoreFee(estimate.total)} BTS total. The wallet window is final.`,
    );
  }, [fees, symbol, symbolError, descriptionBytes, lang]);

  function toggle(list: string[], key: string, checked: boolean): string[] {
    return checked ? [...list, key] : list.filter((item) => item !== key);
  }

  function chosenExpiration(): { value: string | null; error: string | null } {
    if (expirationChoice === 'custom') {
      if (!customExpiration) return { value: null, error: '请选择提议到期时间' };
      const value = expirationFromLocalInput(customExpiration);
      if (!value) return { value: null, error: '到期时间无效' };
      return { value, error: expirationError(value) };
    }
    const value = expirationFromHours(expirationChoice);
    return { value, error: expirationError(value) };
  }

  function clearPreview() {
    setPreview('');
    setPreviewKind(null);
    setProposalMeta(null);
  }

  async function createOperation(issuer: string, allowMissingIssuer: boolean): Promise<Operation | null> {
    const localErrors: string[] = [];
    if (symbolError) localErrors.push(`symbol:${symbolError}`);
    if (precisionError) localErrors.push('precision');
    const whiteNames = splitList(whitelistAccounts);
    const blackNames = splitList(blacklistAccounts);
    const shareNames = splitList(feeSharing);
    const whiteMarketNames = splitList(whitelistMarkets);
    const blackMarketNames = splitList(blacklistMarkets);
    const needsNode = whiteNames.length + blackNames.length + shareNames.length + whiteMarketNames.length + blackMarketNames.length > 0 || smartcoin || prediction;
    if (needsNode && !tool.nodeReady) {
      localErrors.push('node_required');
    }
    if (localErrors.length > 0) {
      setErrors(localErrors);
      clearPreview();
      return null;
    }
    try {
      const reader = { url: tool.nodeUrl, call: tool.queryNode };
      const [whiteAccounts, blackAccounts, shareAccounts, whiteMarkets, blackMarkets, backingId] = await Promise.all([
        resolveAccountIds(reader, whiteNames),
        resolveAccountIds(reader, blackNames),
        resolveAccountIds(reader, shareNames),
        resolveAssetIds(reader, whiteMarketNames),
        resolveAssetIds(reader, blackMarketNames),
        smartcoin || prediction ? resolveAssetIds(reader, [backing.trim() || 'BTS']).then((ids) => ids[0] ?? '') : Promise.resolve(''),
      ]);
      const built = buildAssetCreate({
        issuer,
        allowMissingIssuer,
        symbol,
        precision: precisionNumber,
        description,
        maxSupplyHuman: maxSupply,
        marketFeePercent: Number(marketFee),
        takerFeePercent: emptyToNull(takerFee),
        maxMarketFeeHuman: maxMarketFee.trim() ? maxMarketFee : null,
        rewardPercent: emptyToNull(reward),
        coreAmountHuman: coreAmount,
        assetAmountHuman: assetAmount,
        permissions: permissionMask(permissions),
        flags: permissionMask(flags),
        whitelistAuthorities: whiteAccounts,
        blacklistAuthorities: blackAccounts,
        whitelistMarketFeeSharing: shareAccounts,
        whitelistMarkets: whiteMarkets,
        blacklistMarkets: blackMarkets,
        bitasset: smartcoin || prediction ? {
          shortBackingAsset: backingId,
          feedLifetimeSec: Number(feedLife),
          minimumFeeds: Number(minFeeds),
          forceSettlementDelaySec: Number(settleDelay),
          forceSettlementOffsetPercent: Number(settleOffset),
          maximumForceSettlementVolume: Number(settleVolume),
          initialCollateralRatio: emptyToNull(icr),
          maintenanceCollateralRatio: emptyToNull(mcr),
          maximumShortSqueezeRatio: emptyToNull(mssr),
          marginCallFeeRatio: emptyToNull(marginFee),
          forceSettleFeePercent: emptyToNull(settleFee),
          blackSwanResponseMethod: emptyToNull(bsrm),
        } : null,
        isPredictionMarket: prediction,
      });
      if (!built.ok) {
        setErrors(built.errors);
        clearPreview();
        return null;
      }
      setErrors([]);
      return built.operation;
    } catch (error) {
      setErrors([error instanceof Error ? error.message : String(error)]);
      clearPreview();
      return null;
    }
  }

  async function prepare() {
    setTxid(null);
    setSignError(null);
    const operation = await createOperation(tool.accountId ?? '', !tool.accountId);
    if (!operation) return null;
    setPreviewKind('direct');
    setProposalMeta(null);
    setPreview(JSON.stringify(operation, null, 2));
    return operation;
  }

  async function prepareProposal() {
    setTxid(null);
    setSignError(null);
    const expiration = chosenExpiration();
    if (!expiration.value || expiration.error) {
      setErrors([expiration.error ?? '到期时间无效']);
      clearPreview();
      return null;
    }
    let issuer = tool.accountId ?? '';
    if (issuerText.trim()) {
      if (!tool.nodeReady) {
        setErrors(['node_required']);
        clearPreview();
        return null;
      }
      try {
        const [id] = await resolveAccountIds({ url: tool.nodeUrl, call: tool.queryNode }, [issuerText.trim()]);
        issuer = id;
      } catch (error) {
        setErrors([error instanceof Error ? error.message : String(error)]);
        clearPreview();
        return null;
      }
    }
    const operation = await createOperation(issuer, !issuer);
    if (!operation) return null;
    const feePayer = tool.accountId || PLACEHOLDER_ACCOUNT;
    const proposal = proposalCreateOperation(feePayer, expiration.value, [operation]);
    const issuerId = String((operation[1] as { issuer?: string }).issuer ?? issuer);
    setPreviewKind('proposal');
    setProposalMeta({ feePayer, issuer: issuerId, expiration: expiration.value });
    setPreview(JSON.stringify(proposal, null, 2));
    return proposal;
  }

  async function sign() {
    if (!tool.accountId || previewKind !== 'direct') return;
    const operation = await prepare();
    if (!operation) return;
    setSigning(true);
    try {
      const result = await tool.signOperations([operation]);
      setTxid(result.txid);
      setSignError(result.broadcasted ? null : bi('钱包没有标记为已广播。', 'The wallet did not mark this as broadcast.'));
    } catch (error) {
      setSignError(error instanceof Error ? error.message : String(error));
    } finally {
      setSigning(false);
    }
  }

  async function signProposal() {
    if (!tool.accountId || previewKind !== 'proposal') return;
    const operation = await prepareProposal();
    if (!operation) return;
    const payer = (operation[1] as { fee_paying_account?: string }).fee_paying_account;
    if (payer === PLACEHOLDER_ACCOUNT) {
      setSignError('请先连接钱包，并选择付款账户。');
      return;
    }
    setSigning(true);
    try {
      const result = await tool.signOperations([operation]);
      setTxid(result.txid);
      setSignError(result.broadcasted ? null : bi('钱包没有标记为已广播。', 'The wallet did not mark this as broadcast.'));
    } catch (error) {
      setSignError(error instanceof Error ? error.message : String(error));
    } finally {
      setSigning(false);
    }
  }

  const cap = precisionError ? '' : humanSupplyCap(precisionNumber);
  const uiaBits = ASSET_BITS.filter((bit) => bit.group === 'uia');
  const bitBits = ASSET_BITS.filter((bit) => bit.group === 'bitasset');
  const expirationNow = chosenExpiration();
  const expirationLocal = expirationNow.value ? formatExpiration(expirationNow.value).local : '';
  const minExpiration = localDateTimeValue(new Date(Date.now() + 30 * 60 * 1000));
  const maxExpiration = localDateTimeValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));

  function bitCard(bit: (typeof ASSET_BITS)[number]) {
    const copy = BIT_COPY[bit.key];
    return (
      <div key={bit.key} className="border px-3 py-2">
        <p className="text-sm font-medium">{bi(copy[0], copy[1])} <span className="font-mono text-xs text-muted-foreground">0x{bit.mask.toString(16)}</span></p>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{bi(copy[2], copy[3])}</p>
        <div className="mt-2 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={permissions.includes(bit.key)} onChange={(event) => setPermissions(toggle(permissions, bit.key, event.target.checked))} />
            {bi('权限', 'Permission')}
          </label>
          {bit.permissionOnly ? (
            <p className="text-xs text-muted-foreground">{bi('只能写在权限里，不能作为当前开关。', 'Permission only. The chain rejects this bit in flags.')}</p>
          ) : (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={flags.includes(bit.key)} onChange={(event) => setFlags(toggle(flags, bit.key, event.target.checked))} />
              {bi('当前开启', 'Flag on')}
            </label>
          )}
        </div>
      </div>
    );
  }

  return (
    <section className="border-t py-6">
      <h2 className="text-sm font-medium">{bi('可以自定义的项目', 'What you can customize')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {bi(
          '发行者是当前连接的账户。权限决定以后还能改什么；当前开关决定现在是否生效。普通用户资产默认不启用智能资产。',
          'The issuer is the connected account. Permissions are what you may still change later. Flags are what is on now. A normal user asset does not enable the smartcoin section.',
        )}
      </p>
      <p className="mt-2 text-sm">{tool.selectedAccount ? `${bi('发行者', 'Issuer')} ${tool.selectedAccount.name} (${tool.selectedAccount.id})` : bi('尚未连接，还不能签名。', 'Not connected, so this cannot be signed yet.')}</p>

      <div className="mt-4">
        <h3 className="text-sm font-medium">{bi('身份', 'Identity')}</h3>
        <Field label={bi('符号 symbol', 'Symbol')} help={bi('3 到 16 位。大写字母、数字，最多一个点。必须以字母开头，以字母或数字结尾，不能以 BIT 开头。创建费随长度变化。', '3 to 16 characters. Uppercase letters, digits, at most one dot. Start with a letter, end with a letter or digit, and do not start with BIT. The creation fee depends on the length.')}>
          <input id="asset-symbol" className={inputClass} value={symbol} onChange={(event) => setSymbol(event.target.value)} />
        </Field>
        <p className="text-xs text-muted-foreground">{feeText}</p>
        <Field label={bi('精度 precision', 'Precision')} help={bi('小数位数，0 到 12。例如 5 表示最小单位是 0.00001。', 'Decimal places, from 0 to 12. 5 means the smallest unit is 0.00001.')}>
          <input className={inputClass} inputMode="numeric" value={precision} onChange={(event) => setPrecision(event.target.value)} />
        </Field>
        <Field label={bi('描述 description', 'Description')} help={bi('资产说明。描述越长，创建费里的数据费越高。', 'Free text describing the asset. A longer description increases the data portion of the creation fee.')}>
          <textarea className="mt-1.5 min-h-20 w-full border bg-card px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" value={description} onChange={(event) => setDescription(event.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">{descriptionBytes} bytes</p>
        </Field>
      </div>

      <div className="mt-4 border-t pt-4">
        <h3 className="text-sm font-medium">{bi('供应和费用', 'Supply and fees')}</h3>
        <Field label={bi('最大供应量 max_supply', 'Max supply')} help={bi(`人类可读数量，会按精度换成最小单位。协议上限是 1e15 个最小单位${cap ? `，当前精度下约为 ${cap}` : ''}。`, `Human amount, converted by precision into smallest units. The protocol cap is 1e15 smallest units${cap ? `, about ${cap} at this precision` : ''}.`)}>
          <input className={inputClass} value={maxSupply} onChange={(event) => setMaxSupply(event.target.value)} />
        </Field>
        <Field label={bi('挂单费 market_fee_percent', 'Maker fee')} help={bi('单位是百分之一的百分之一，100 表示 1%。BSIP81 之后这是挂单方费用。', 'Hundredths of a percent: 100 means 1%. After BSIP81 this is the maker fee.')}>
          <input className={inputClass} inputMode="numeric" value={marketFee} onChange={(event) => setMarketFee(event.target.value)} />
        </Field>
        <Field label={bi('吃单费 taker_fee_percent', 'Taker fee')} help={bi('可选扩展。单位与挂单费相同。留空表示不写入。', 'Optional extension, same units as the maker fee. Leave empty to omit it.')}>
          <input className={inputClass} inputMode="numeric" value={takerFee} onChange={(event) => setTakerFee(event.target.value)} />
        </Field>
        <Field label={bi('市场费上限 max_market_fee', 'Max market fee')} help={bi('单笔市场费上限，人类可读数量。留空则等于最大供应量。', 'Cap on one market fee, in human units. Empty means the same as max supply.')}>
          <input className={inputClass} value={maxMarketFee} onChange={(event) => setMaxMarketFee(event.target.value)} />
        </Field>
        <Field label={bi('奖励比例 reward_percent', 'Reward percent')} help={bi('可选扩展。把一部分市场费分给推荐人等。留空表示不写入。', 'Optional extension. Shares some market fee with referrers. Leave empty to omit it.')}>
          <input className={inputClass} inputMode="numeric" value={reward} onChange={(event) => setReward(event.target.value)} />
        </Field>
        <Field label={bi('核心兑换率 core_exchange_rate', 'Core exchange rate')} help={bi('用这种资产从手续费池支付费用时的价格。左边是 BTS 数量，右边是本资产数量。新资产编号创建时还不存在，这里先写成 1.3.1，链上会改成真实编号。', 'Price used when this asset pays fees from its fee pool. Left is BTS, right is this asset. The new asset id does not exist yet, so the quote uses 1.3.1 and the chain overwrites it.')}>
          <div className="grid gap-2 sm:grid-cols-2">
            <input className={inputClass} aria-label="BTS" value={coreAmount} onChange={(event) => setCoreAmount(event.target.value)} />
            <input className={inputClass} aria-label={bi('本资产', 'This asset')} value={assetAmount} onChange={(event) => setAssetAmount(event.target.value)} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{coreAmount || '0'} BTS = {assetAmount || '0'} {normalizeSymbol(symbol) || bi('本资产', 'this asset')}</p>
        </Field>
      </div>

      <div className="mt-4 border-t pt-4">
        <h3 className="text-sm font-medium">{bi('权限和当前开关', 'Permissions and flags')}</h3>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {bi(
            '权限是发行者以后还被允许修改的能力。当前开关是现在已经打开的状态。普通开关只有在对应权限允许时才能打开。默认勾上收取市场费、白名单、回收、限制转账和禁止隐私交易这五项，这样发行之后仍然可以改。锁定最大供应量和禁止新增供应默认不勾，勾上以后就不能再改。',
            'A permission is something the issuer may still change later. A flag is what is on now. An ordinary flag can be on only when its permission allows it. The usual default turns on charge market fee, whitelist, override, transfer restricted, and disable confidential, so those can still be changed after creation. Lock max supply and disable new supply stay off, because turning those permissions on prevents later updates.',
          )}
        </p>
        <div className="mt-3 grid gap-2">{uiaBits.map(bitCard)}</div>
      </div>

      <div className="mt-4 border-t pt-4">
        <h3 className="text-sm font-medium">{bi('账户和市场名单', 'Account and market lists')}</h3>
        <Field label={bi('白名单机构 whitelist_authorities', 'Whitelist authorities')} help={bi('这些账户的白名单会被参考。一行一个账户名或 1.2.x。填写后必须打开白名单的当前开关。', 'Whitelists of these accounts are consulted. One account name or 1.2.x per line. If you fill this in, the whitelist flag must be on.')}>
          <textarea className="mt-1.5 min-h-16 w-full border bg-card px-3 py-2 text-sm" value={whitelistAccounts} onChange={(event) => setWhitelistAccounts(event.target.value)} />
        </Field>
        <Field label={bi('黑名单机构 blacklist_authorities', 'Blacklist authorities')} help={bi('这些账户的黑名单会被参考。一行一个账户名或 1.2.x。填写后同样必须打开白名单的当前开关。', 'Blacklists of these accounts are consulted. One account name or 1.2.x per line. This also requires the whitelist flag to be on.')}>
          <textarea className="mt-1.5 min-h-16 w-full border bg-card px-3 py-2 text-sm" value={blacklistAccounts} onChange={(event) => setBlacklistAccounts(event.target.value)} />
        </Field>
        <Field label={bi('白名单市场费分成 whitelist_market_fee_sharing', 'Whitelist market-fee sharing')} help={bi('可选。这些账户可以分得白名单市场手续费。一行一个账户名或 1.2.x。留空表示不写入。', 'Optional. These accounts can share whitelist market fees. One account name or 1.2.x per line. Leave empty to omit it.')}>
          <textarea className="mt-1.5 min-h-16 w-full border bg-card px-3 py-2 text-sm" value={feeSharing} onChange={(event) => setFeeSharing(event.target.value)} />
        </Field>
        <Field label={bi('允许的交易对 whitelist_markets', 'Whitelist markets')} help={bi('本资产可以和这些资产交易。符号或 1.3.x。不能和下面的黑名单重叠。', 'Assets this asset may trade against. Symbol or 1.3.x. Must not overlap the blacklist.')}>
          <textarea className="mt-1.5 min-h-16 w-full border bg-card px-3 py-2 text-sm" value={whitelistMarkets} onChange={(event) => setWhitelistMarkets(event.target.value)} />
        </Field>
        <Field label={bi('禁止的交易对 blacklist_markets', 'Blacklist markets')} help={bi('本资产不能和这些资产交易。不能和白名单重叠。', 'Assets this asset may not trade against. Must not overlap the whitelist.')}>
          <textarea className="mt-1.5 min-h-16 w-full border bg-card px-3 py-2 text-sm" value={blacklistMarkets} onChange={(event) => setBlacklistMarkets(event.target.value)} />
        </Field>
      </div>

      <div className="mt-4 border-t pt-4">
        <h3 className="text-sm font-medium">{bi('智能资产（可选）', 'Smartcoin / bitasset (optional)')}</h3>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {bi('默认关闭。这是普通用户资产。打开后才会写入 bitasset_opts，下面的比特位也只对智能资产有意义。', 'Off by default. That creates a normal user-issued asset. Turn this on to include bitasset_opts. The bits below apply only to a smartcoin.')}
        </p>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={smartcoin || prediction} onChange={(event) => { setSmartcoin(event.target.checked); if (!event.target.checked) setPrediction(false); }} />
          {bi('创建为智能资产', 'Create as a smartcoin')}
        </label>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={prediction} onChange={(event) => { setPrediction(event.target.checked); if (event.target.checked) setSmartcoin(true); }} />
          {bi('预测市场 is_prediction_market', 'Prediction market')}
        </label>
        {smartcoin || prediction ? (
          <div className="mt-2">
            <Field label={bi('抵押资产 short_backing_asset', 'Backing asset')} help={bi('债务的抵押品，通常是 BTS 或 1.3.0。', 'Collateral behind the debt, usually BTS or 1.3.0.')}>
              <input className={inputClass} value={backing} onChange={(event) => setBacking(event.target.value)} />
            </Field>
            <Field label={bi('喂价有效期 feed_lifetime_sec', 'Feed lifetime')} help={bi('喂价多少秒后过期。', 'Seconds before a price feed expires.')}>
              <input className={inputClass} value={feedLife} onChange={(event) => setFeedLife(event.target.value)} />
            </Field>
            <Field label={bi('最少喂价数 minimum_feeds', 'Minimum feeds')} help={bi('至少多少个喂价才采用。', 'How many feeds are required before the price is used.')}>
              <input className={inputClass} value={minFeeds} onChange={(event) => setMinFeeds(event.target.value)} />
            </Field>
            <Field label={bi('强平延迟 force_settlement_delay_sec', 'Force-settlement delay')} help={bi('强制清算要等待的秒数。', 'Seconds a force settlement must wait.')}>
              <input className={inputClass} value={settleDelay} onChange={(event) => setSettleDelay(event.target.value)} />
            </Field>
            <Field label={bi('强平偏移 force_settlement_offset_percent', 'Force-settlement offset')} help={bi('100 表示 1%。相对喂价的偏移。', '100 means 1%. Offset from the feed price.')}>
              <input className={inputClass} value={settleOffset} onChange={(event) => setSettleOffset(event.target.value)} />
            </Field>
            <Field label={bi('每周期强平量 maximum_force_settlement_volume', 'Max force-settlement volume')} help={bi('100 表示 1%。每个维护周期最多清算的比例。', '100 means 1%. Maximum fraction settled each maintenance interval.')}>
              <input className={inputClass} value={settleVolume} onChange={(event) => setSettleVolume(event.target.value)} />
            </Field>
            <Field label={bi('初始抵押率 initial_collateral_ratio', 'Initial collateral ratio')} help={bi('可选。1000 表示 100%。留空不写入。', 'Optional. 1000 means 100%. Leave empty to omit.')}>
              <input className={inputClass} value={icr} onChange={(event) => setIcr(event.target.value)} />
            </Field>
            <Field label={bi('维持抵押率 maintenance_collateral_ratio', 'Maintenance collateral ratio')} help={bi('可选。1000 表示 100%。留空不写入。', 'Optional. 1000 means 100%. Leave empty to omit.')}>
              <input className={inputClass} value={mcr} onChange={(event) => setMcr(event.target.value)} />
            </Field>
            <Field label={bi('强平抵押率 maximum_short_squeeze_ratio', 'Maximum short squeeze ratio')} help={bi('可选。1000 表示 100%。留空不写入。', 'Optional. 1000 means 100%. Leave empty to omit.')}>
              <input className={inputClass} value={mssr} onChange={(event) => setMssr(event.target.value)} />
            </Field>
            <Field label={bi('追保费 margin_call_fee_ratio', 'Margin call fee')} help={bi('可选。1000 表示 100%。留空不写入。', 'Optional. 1000 means 100%. Leave empty to omit.')}>
              <input className={inputClass} value={marginFee} onChange={(event) => setMarginFee(event.target.value)} />
            </Field>
            <Field label={bi('强平费 force_settle_fee_percent', 'Force-settle fee')} help={bi('可选。100 表示 1%。留空不写入。', 'Optional. 100 means 1%. Leave empty to omit.')}>
              <input className={inputClass} value={settleFee} onChange={(event) => setSettleFee(event.target.value)} />
            </Field>
            <Field label={bi('黑天鹅处理 black_swan_response_method', 'Black swan response')} help={bi('可选。0 全局清算，1 不清算，2 单独清算到资金池，3 单独清算到订单。留空不写入。', 'Optional. 0 global settlement, 1 no settlement, 2 individual settlement to fund, 3 individual settlement to order. Leave empty to omit.')}>
              <input className={inputClass} value={bsrm} onChange={(event) => setBsrm(event.target.value)} />
            </Field>
            <div className="mt-3 grid gap-2">{bitBits.map(bitCard)}</div>
          </div>
        ) : null}
      </div>

      <div className="mt-4 border-t pt-4">
        <h3 className="text-sm font-medium">{bi('预览', 'Preview')}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{bi('可以先生成预览。未连接时，发行者会写成占位的 1.2.x，连接钱包后再签名会换成当前账户。核心兑换率里的 1.3.1 会被链替换。手续费由钱包补上。', 'You can preview before connecting. Until a wallet is connected the issuer is the placeholder 1.2.x, and signing replaces it with the connected account. The chain replaces 1.3.1 in the core exchange rate. The wallet fills in the fee.')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="h-9" onClick={() => void prepare()}>{bi('生成预览', 'Build preview')}</Button>
          <Button type="button" className="h-9" disabled={signing || previewKind !== 'direct' || !preview || !tool.accountId} onClick={() => void sign()}>{signing ? t('connecting') : bi('签名并广播', 'Sign and broadcast')}</Button>
        </div>

        <div className="mt-6">
          <h3 className="text-sm font-medium">{t('proposal')}</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{bi('把这笔 asset_create 放进 proposal_create。到期至少 30 分钟、最长 30 天。手续费由当前连接的账户支付。发行者是必须批准创建的账户；留空则发行者就是当前账户。发行者不是付款账户时，要等发行者批准后才会创建。', 'Wrap this asset_create in proposal_create. Expiration is at least 30 minutes and at most 30 days away. The connected account pays the proposal fee. The issuer is the account that must approve creation; leave it empty to use the connected account. If the issuer is not the fee payer, the asset is created only after the issuer approves.')}</p>
          <label className="mt-3 block max-w-md text-sm">{bi('发行者', 'Issuer')}
            <input className={inputClass} value={issuerText} placeholder={bi('留空则发行者是当前账户。可填账户名或 1.2.x', 'Empty uses the connected account. Name or 1.2.x')} onChange={(event) => setIssuerText(event.target.value)} />
          </label>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('duration')}>
            {EXPIRATION_PRESETS.map((preset) => (
              <Button key={preset.hours} type="button" variant={expirationChoice === preset.hours ? 'default' : 'outline'} className="h-8" aria-pressed={expirationChoice === preset.hours} onClick={() => setExpirationChoice(preset.hours)}>
                {t(preset.key)}
              </Button>
            ))}
            <Button type="button" variant={expirationChoice === 'custom' ? 'default' : 'outline'} className="h-8" aria-pressed={expirationChoice === 'custom'} onClick={() => setExpirationChoice('custom')}>{t('custom')}</Button>
          </div>
          {expirationChoice === 'custom' ? (
            <input type="datetime-local" className="mt-2 h-9 max-w-xs border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" min={minExpiration} max={maxExpiration} value={customExpiration} onChange={(event) => setCustomExpiration(event.target.value)} />
          ) : null}
          {expirationNow.error ? <p className="mt-1 text-xs">{msg(expirationNow.error)}</p> : (
            expirationLocal ? <p className="mt-1 text-xs text-muted-foreground">{t('expires', { time: expirationLocal })}</p> : null
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-9" onClick={() => void prepareProposal()}>{bi('生成预览', 'Build preview')}</Button>
            <Button type="button" variant="secondary" className="h-9" disabled={signing || previewKind !== 'proposal' || !preview || !tool.accountId} onClick={() => void signProposal()}>{signing ? t('connecting') : t('signProposal')}</Button>
          </div>
        </div>
        {previewKind === 'proposal' && proposalMeta ? (
          <p className="mt-3 text-sm">{bi(`手续费账户 ${proposalMeta.feePayer}。发行者 ${proposalMeta.issuer}。到期 ${proposalMeta.expiration} UTC。`, `Fee payer ${proposalMeta.feePayer}. Issuer ${proposalMeta.issuer}. Expires ${proposalMeta.expiration} UTC.`)}{proposalMeta.feePayer === PLACEHOLDER_ACCOUNT ? ` ${bi('未连接时账户是 1.2.x，连接后请重新生成预览。', 'Without a wallet the account is 1.2.x. Build the preview again after connecting.')}` : ''}</p>
        ) : null}
        {errors.length > 0 ? <ul className="mt-2 list-disc pl-5 text-sm">{errors.map((error) => <li key={error}>{assetErrorText(lang, error) === error ? msg(error) : assetErrorText(lang, error)}</li>)}</ul> : null}
        {preview ? <pre className="mt-3 overflow-x-auto border bg-card p-3 text-xs leading-5">{preview}</pre> : null}
        {txid ? <p className="mt-2 break-all font-mono text-xs">txid {txid}</p> : null}
        {signError ? <p className="mt-2 text-sm">{msg(signError)}</p> : null}
      </div>
    </section>
  );
}
