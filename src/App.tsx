import { useState } from 'react';
import { AmmPanel } from './components/AmmPanel.tsx';
import { TradePanel } from './components/TradePanel.tsx';
import { CreateAssetPanel } from './components/CreateAssetPanel.tsx';
import { DecodePanel } from './components/DecodePanel.tsx';
import { DustPanel } from './components/DustPanel.tsx';
import { CsvPanel } from './components/CsvPanel.tsx';
import { PreviewPanel } from './components/PreviewPanel.tsx';
import { ResultPanel } from './components/ResultPanel.tsx';
import { SubmitPanel } from './components/SubmitPanel.tsx';
import { WalletCorner } from './components/WalletPanel.tsx';
import { DIRECT_BATCH, PROPOSAL_BATCH } from './lib/chunk.ts';
import { useI18n } from './i18n.tsx';
import { useTheme } from './theme.tsx';
import { useBatchTool } from './useBatchTool.ts';

export default function App() {
  const tool = useBatchTool();
  const [view, setView] = useState<'transfer' | 'asset' | 'amm' | 'trade' | 'decode' | 'dust'>('transfer');
  const { t, lang, setLang } = useI18n();
  const { theme, setTheme } = useTheme();
  const apiLabel = !tool.nodeReady && tool.nodeError
    ? t('apiDown')
    : tool.nodeReady
      ? t('apiConnected')
      : t('apiConnecting');

  return (
    <div className="mx-auto min-h-svh max-w-3xl px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4 pb-6">
        <div>
          <h1 className="text-xl font-medium tracking-tight">{view === 'asset' ? t('navCreate') : view === 'amm' ? t('navAmm') : view === 'trade' ? t('navTrade') : view === 'decode' ? t('navDecode') : view === 'dust' ? t('navDust') : t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <div className="ml-auto flex flex-col items-end gap-2">
          <div className="flex items-center gap-3 text-sm">
            <div className="flex items-center gap-2">
              <button type="button" className={theme === 'day' ? 'font-medium underline' : ''} aria-pressed={theme === 'day'} onClick={() => setTheme('day')}>{t('day')}</button>
              <span aria-hidden="true">/</span>
              <button type="button" className={theme === 'night' ? 'font-medium underline' : ''} aria-pressed={theme === 'night'} onClick={() => setTheme('night')}>{t('night')}</button>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className={lang === 'zh' ? 'font-medium underline' : ''} onClick={() => setLang('zh')}>{t('langZh')}</button>
              <span aria-hidden="true">/</span>
              <button type="button" className={lang === 'en' ? 'font-medium underline' : ''} onClick={() => setLang('en')}>{t('langEn')}</button>
            </div>
          </div>
          <p id="api-status" className="text-xs tabular-nums" role="status">
            {apiLabel}{tool.nodeReady && tool.apiPing !== null ? ` · ${t('apiPing', { ms: tool.apiPing })}` : ''}
          </p>
          <WalletCorner tool={tool} />
        </div>
      </header>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <button type="button" className={view === 'transfer' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'transfer'} onClick={() => setView('transfer')}>{t('navTransfer')}</button>
        <button type="button" className={view === 'asset' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'asset'} onClick={() => setView('asset')}>{t('navCreate')}</button>
        <button type="button" className={view === 'amm' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'amm'} onClick={() => setView('amm')}>{t('navAmm')}</button>
        <button type="button" className={view === 'trade' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'trade'} onClick={() => setView('trade')}>{t('navTrade')}</button>
        <button type="button" className={view === 'decode' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'decode'} onClick={() => setView('decode')}>{t('navDecode')}</button>
        <button type="button" className={view === 'dust' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'dust'} onClick={() => setView('dust')}>{t('navDust')}</button>
      </div>
      <main>
        {view === 'transfer' ? (
          <>
            <CsvPanel tool={tool} />
            <PreviewPanel tool={tool} />
            <SubmitPanel tool={tool} />
            <ResultPanel tool={tool} />
          </>
        ) : view === 'asset' ? (
          <CreateAssetPanel tool={tool} />
        ) : view === 'amm' ? (
          <AmmPanel tool={tool} />
        ) : view === 'trade' ? (
          <TradePanel tool={tool} />
        ) : view === 'decode' ? (
          <DecodePanel tool={tool} />
        ) : (
          <DustPanel tool={tool} />
        )}
      </main>
      {view === 'transfer' ? (
        <footer className="pt-6 text-xs leading-5 text-muted-foreground">
          <p>{t('footer', { direct: DIRECT_BATCH, proposal: PROPOSAL_BATCH })}</p>
        </footer>
      ) : null}
    </div>
  );
}
