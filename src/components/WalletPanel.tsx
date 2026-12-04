import { Button } from '@/components/ui/button';
import { translateNetwork, useI18n } from '../i18n.tsx';
import type { BatchTool } from '../useBatchTool.ts';

export function WalletCorner({ tool }: { tool: BatchTool }) {
  const { t, msg, lang } = useI18n();
  return (
    <div className="flex max-w-xs flex-col items-end gap-2">
      <div className="flex gap-2">
        <Button type="button" className="h-8" onClick={() => void tool.connect()} disabled={!tool.providerReady || tool.connecting || tool.running}>
          {tool.connecting ? t('connecting') : t('connect')}
        </Button>
        <Button type="button" variant="outline" className="h-8" onClick={tool.disconnect} disabled={tool.accounts.length === 0 || tool.running}>
          {t('disconnect')}
        </Button>
      </div>
      <label className="sr-only" htmlFor="payer">{t('payer')}</label>
      <select
        id="payer"
        className="h-8 max-w-full rounded-none border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        value={tool.accountId}
        disabled={tool.accounts.length === 0 || tool.running}
        onChange={(event) => tool.setAccountId(event.target.value)}
      >
        {tool.accounts.length === 0 ? <option value="">{t('notConnected')}</option> : null}
        {tool.accounts.map((account) => (
          <option key={account.id} value={account.id}>{account.name} ({account.id})</option>
        ))}
      </select>
      <p className="text-right text-xs text-muted-foreground">
        {translateNetwork(lang, tool.networkLabel)}
        {tool.assumingMainnet ? ` · ${t('previewMainnet')}` : ''}
      </p>
      {tool.fileProtocol ? <p className="text-right text-xs">{t('fileProtocol')}</p> : null}
      {!tool.providerReady && !tool.fileProtocol ? (
        <p className="text-right text-xs">
          {t('noWallet')}
          <a className="ml-1 underline underline-offset-4" href="https://cubwallet.github.io/" target="_blank" rel="noreferrer">{t('install')}</a>
        </p>
      ) : null}
      {tool.providerReady && !tool.isCubWallet ? <p className="text-right text-xs">{t('notCub')}</p> : null}
      {tool.walletError ? <p className="text-right text-xs" role="status">{msg(tool.walletError)}</p> : null}
      {tool.nodeError ? <p className="text-right text-xs" role="status">{msg(tool.nodeError)}</p> : null}
    </div>
  );
}
