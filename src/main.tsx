import { coreReader, initializeCore } from './infrastructure/coreDatabase';
import { recoverPendingTeamDeletion } from './infrastructure/teamDeletionTransaction';
import { TEAM_DELETION_JOURNAL_KEY } from './infrastructure/storageGate';
import { withBrowserWrite } from './infrastructure/browserWrite';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import { CompatibilityPanel } from './components/CompatibilityPanel';
import './styles.css';
import './theme.css';
import './components/matchExperience.css';
import './components/swiss.css';
import './app/workbench.css';
import './app/mobile.css';

async function mount() {
  if (window.TournamentFiles && (!navigator.locks || !window.indexedDB || !globalThis.structuredClone || !crypto.randomUUID || !CSS.supports('selector(:has(*))'))) {
    throw new Error('请先更新 Android 系统 WebView 或 Chrome，再重新打开赛事工作室。请勿清除应用数据。');
  }
  await initializeCore();
  try {
    if (coreReader.getItem(TEAM_DELETION_JOURNAL_KEY) !== null) await withBrowserWrite(recoverPendingTeamDeletion);
  } catch { /* Hooks display the pending journal or storage error in read-only mode. */ }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode><div id="application"><App /></div><CompatibilityPanel /></React.StrictMode>,
  );
}
void mount().catch(error => { document.getElementById('root')!.textContent = '核心存储未打开：' + String(error); });
