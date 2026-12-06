import { Suspense, lazy, useState } from 'react';
import { AmmPanel } from './components/AmmPanel.tsx';
import { TradePanel } from './components/TradePanel.tsx';
import { CreateAssetPanel } from './components/CreateAssetPanel.tsx';
import { DecodePanel } from './components/DecodePanel.tsx';
import { DustPanel } from './components/DustPanel.tsx';
import { ProposalsPanel } from './components/ProposalsPanel.tsx';
import { IssuePanel } from './components/IssuePanel.tsx';
import { AssetAdminPanel } from './components/AssetAdminPanel.tsx';
import { AuthorityPanel } from './components/AuthorityPanel.tsx';
import { ExplorePanel } from './components/ExplorePanel.tsx';
import { DebtPanel } from './components/DebtPanel.tsx';
import { VotePanel } from './components/VotePanel.tsx';
import { LockPanel } from './components/LockPanel.tsx';
const TxBuildPanel = lazy(() => import('./components/TxBuildPanel.tsx').then((module) => ({ default: module.TxBuildPanel })));
import { CsvPanel } from './components/CsvPanel.tsx';
import { PreviewPanel } from './components/PreviewPanel.tsx';
import { ResultPanel } from './components/ResultPanel.tsx';
import { SubmitPanel } from './components/SubmitPanel.tsx';
import { WalletCorner } from './components/WalletPanel.tsx';
import { DIRECT_BATCH, PROPOSAL_BATCH } from './lib/chunk.ts';
import { useI18n, type Key } from './i18n.tsx';
import { useTheme } from './theme.tsx';
import { useBatchTool } from './useBatchTool.ts';

type View = 'transfer' | 'asset' | 'amm' | 'trade' | 'decode' | 'dust' | 'proposals' | 'issue' | 'assetAdmin' | 'authority' | 'explore' | 'debt' | 'vote' | 'lock' | 'builder';

function viewTitle(view: View): Key {
  if (view === 'asset') return 'navCreate';
  if (view === 'amm') return 'navAmm';
  if (view === 'trade') return 'navTrade';
  if (view === 'decode') return 'navDecode';
  if (view === 'dust') return 'navDust';
  if (view === 'proposals') return 'navProposals';
  if (view === 'issue') return 'navIssue';
  if (view === 'assetAdmin') return 'navAssetAdmin';
  if (view === 'authority') return 'navAuthority';
  if (view === 'explore') return 'navExplore';
  if (view === 'debt') return 'navDebt';
  if (view === 'vote') return 'navVote';
  if (view === 'lock') return 'navLock';
  if (view === 'builder') return 'navTx';
  return 'title';
}

export default function App() {
  const tool = useBatchTool();
  const [view, setView] = useState<View>('transfer');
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
          <h1 className="text-xl font-medium tracking-tight">{t(viewTitle(view))}</h1>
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
        <button type="button" className={view === 'proposals' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'proposals'} onClick={() => setView('proposals')}>{t('navProposals')}</button>
        <button type="button" className={view === 'issue' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'issue'} onClick={() => setView('issue')}>{t('navIssue')}</button>
        <button type="button" className={view === 'assetAdmin' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'assetAdmin'} onClick={() => setView('assetAdmin')}>{t('navAssetAdmin')}</button>
        <button type="button" className={view === 'authority' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'authority'} onClick={() => setView('authority')}>{t('navAuthority')}</button>
        <button type="button" className={view === 'explore' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'explore'} onClick={() => setView('explore')}>{t('navExplore')}</button>
        <button type="button" className={view === 'debt' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'debt'} onClick={() => setView('debt')}>{t('navDebt')}</button>
        <button type="button" className={view === 'vote' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'vote'} onClick={() => setView('vote')}>{t('navVote')}</button>
        <button type="button" className={view === 'lock' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'lock'} onClick={() => setView('lock')}>{t('navLock')}</button>
        <button type="button" className={view === 'builder' ? 'font-medium text-primary underline' : ''} aria-pressed={view === 'builder'} onClick={() => setView('builder')}>{t('navTx')}</button>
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
        ) : view === 'dust' ? (
          <DustPanel tool={tool} />
        ) : view === 'proposals' ? (
          <ProposalsPanel tool={tool} />
        ) : view === 'issue' ? (
          <IssuePanel tool={tool} />
        ) : view === 'assetAdmin' ? (
          <AssetAdminPanel tool={tool} />
        ) : view === 'authority' ? (
          <AuthorityPanel tool={tool} />
        ) : view === 'explore' ? (
          <ExplorePanel tool={tool} />
        ) : view === 'debt' ? (
          <DebtPanel tool={tool} />
        ) : view === 'vote' ? (
          <VotePanel tool={tool} />
        ) : view === 'lock' ? (
          <LockPanel tool={tool} />
        ) : (
          <Suspense fallback={<p className="pt-6 text-sm text-muted-foreground">…</p>}>
            <TxBuildPanel tool={tool} />
          </Suspense>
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
