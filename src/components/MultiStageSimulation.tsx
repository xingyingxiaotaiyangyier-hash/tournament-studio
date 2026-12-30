import type { ReactNode } from 'react';
import type { SwissEvent, SwissEventAction } from '../domain/swissEvent';
import type { Tournament, Pair } from '../domain/models';
import { matchupProbability } from '../core/strength';
import { MultiStageStrengthSettings, simulationLabel } from './MultiStageStrengthSettings';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { appendSwissAction } from '../application/swissActions';
import { lastGameUndoError } from '../application/simulation';

export function MultiStageSimulation({ source, tournament, matchId, roundNumber, store, disabled = false, adapter }: {
  source?: SwissEvent; adapter?: { run: (mode: 'next' | 'match' | 'undo') => void; canUndo: boolean; completed?: boolean; strength: ReactNode }; tournament: Tournament; matchId: string; roundNumber?: number; store: MultiStageController; disabled?: boolean;
}) {
  const match = tournament.matches.find(m => m.id === matchId)!;
  const odds = match.entryIds.every(Boolean) ? matchupProbability(tournament, match.entryIds as Pair<string>,match.id) : null;
  const run = (mode: 'next' | 'match' | 'undo') => {
    if (adapter) { adapter.run(mode); return; }
    if (!source) return;
    const shared = { matchId, mode, seed: crypto.getRandomValues(new Uint32Array(1))[0]!, at: new Date().toISOString() };
    const action: SwissEventAction = roundNumber === undefined ? { ...shared, type: 'playoff-simulation' } : { ...shared, type: 'simulation', roundNumber };
    store.update(state => {
      if (!state.events.some(e => e.id === source.id)) throw new Error('赛事已不存在');
      return { ...state, events: state.events.map(e => e.id === source.id ? appendSwissAction(e, source.actions.length, action) : e) };
    }, mode === 'undo' ? '上一模拟小局已撤销。' : '模拟结果及历史已保存。');
  };
  return <div className="info-panel"><h3>{simulationLabel(tournament.simulationConfig?.mode ?? 'random')}</h3>
    {odds && tournament.simulationConfig?.form && <p>{tournament.simulationConfig.form.g2?'G2+':tournament.simulationConfig?.form?.model?'稳定版':'系列赛'} · 基础 → 本场 {match.entryIds.map((id,i)=>Math.round(tournament.simulationConfig!.ratings[id!]!)+' → '+Math.round(odds.ratings[i]!)).join(' / ')}</p>}
    {odds && <p>左方单局胜率 {(odds.probability * 100).toFixed(2)}% / 右方 {((1 - odds.probability) * 100).toFixed(2)}%{odds.mode === 'strength' ? ` · 实力 ${odds.ratings.map(n=>Number(n.toFixed(1))).join(' / ')}` : odds.mode === 'grade' ? ` · 等级 ${odds.grades!.join(' / ')}` : ''}</p>}
    {!disabled && (adapter ? adapter.strength : source && <MultiStageStrengthSettings source={source} store={store} />)}<p>保留已有小局，继续模拟尚未完成部分。撤销使用原有依赖检查。</p>
    <div className="dialog-actions"><button className="secondary-button" disabled={store.blocked || disabled || !tournament.seriesConfig || match.status === 'blocked' || (adapter?.completed ?? match.status === 'completed')} onClick={() => run('next')}>模拟下一局</button>
    <button className="primary-button" disabled={store.blocked || disabled || match.status === 'blocked' || match.status === 'completed'} onClick={() => run('match')}>整场快速模拟</button>
    <button className="secondary-button" disabled={store.blocked || disabled || (adapter ? !adapter.canUndo : !!lastGameUndoError(tournament, matchId))} onClick={() => run('undo')}>撤销上一模拟小局</button></div>
    <details><summary>本场模拟与撤销记录</summary>{tournament.simulation?.history.filter(h => h.scope === matchId).map(h => <div key={h.id}><p>{h.kind === 'undo' ? '撤销模拟小局' : '模拟'} · {new Date(h.at).toLocaleString('zh-CN')}</p>{h.draws?.map(d => <p key={d.gameId ?? d.resultId}>第 {d.gameIndex} 局 · 胜者：{tournament.entries.find(e => e.id === d.winnerEntryId)?.displayName} · {simulationLabel(d.mode)} · 左方胜率 {(d.probability * 100).toFixed(2)}% · {d.algorithm}{d.mode === 'strength' ? ` · 实力 ${d.ratings.join('/')}` : d.mode === 'grade' ? ` · 等级 ${d.grades?.join('/')}` : ''}</p>)}</div>)}</details>
  </div>;
}
