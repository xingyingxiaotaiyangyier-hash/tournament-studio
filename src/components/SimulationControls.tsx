import { useRef, useState } from 'react';
import type { Tournament } from '../domain/models';
import {batchPreview,type BatchRequest,type PanelSave,type PanelStore} from '../application/panelActions';
import { canUndoSimulation, hasRandomResult, simulateNextGame, undoLastSimulatedGame, lastGameUndoError } from '../application/simulation';
import { aggregateSeries } from '../core/scorekeeping/series';
import { resolveBestOf } from '../core/scorekeeping/config';
import { gameDecision } from '../core/scorekeeping/adjudication';
import { commitSeriesPreview, seriesPayload } from '../application/seriesActions';
import { Modal } from './Modal';
import { StrengthSettings } from './StrengthSettings';
import { matchupProbability } from '../core/strength';
import type { Pair } from '../domain/models';


function oddsMode(tournament:Tournament){
  const mode=tournament.simulationConfig?.mode;
  return mode==='grade'?'等级实力模拟':mode==='strength'?'数值实力模拟':'随机模拟';
}

export function SimulationControls({ tournament, matchId, store, savePanel }: { tournament: Tournament; matchId: string; store: PanelStore; savePanel?:PanelSave }) {
  const [proposal, setProposal] = useState<{ request: BatchRequest; next: Tournament; title: string; affected: string[]; cleared: string[] } | null>(null);
  const baseline = useRef('');
  const [error, setError] = useState('');
  const saving = useRef(false);
  const match = tournament.matches.find(item => item.id === matchId)!;
  const games = tournament.seriesConfig && match.result ? seriesPayload(match.result).games : [];
  const bo = tournament.seriesConfig ? resolveBestOf(tournament.seriesConfig, tournament.template, matchId) : null;
  const summary = bo && match.entryIds.every(Boolean) ? aggregateSeries(matchId, match.entryIds as Pair<string>, bo, games) : null;
  const undoError = lastGameUndoError(tournament, matchId);
  const step = (undo = false) => {
    setError('');
    const baseline = JSON.stringify(tournament);
    if(savePanel){
      void savePanel({kind:undo?'game-undo':'game-next',seed:crypto.getRandomValues(new Uint32Array(1))[0]!,at:new Date().toISOString()},baseline);
      return;
    }
    store.update?.(state => ({ ...state, tournaments: state.tournaments.map(current => {
      if (current.id !== tournament.id) return current;
      if (JSON.stringify(current) !== baseline) throw new Error('赛事已经变化，请核对后再操作。');
      return undo ? undoLastSimulatedGame(current, matchId) : simulateNextGame(current, matchId);
    }) }), undo ? '上一局模拟已撤销，比分和晋级状态已恢复。' : '下一局模拟已保存，比分已更新。');
  };
  const grade = tournament.simulationConfig?.mode === 'grade';
  const modeName = oddsMode(tournament);
  const odds = match.entryIds.every(Boolean) ? matchupProbability(tournament, match.entryIds as Pair<string>,match.id) : null;
  const drawSummary = (item: NonNullable<NonNullable<Tournament['simulation']>['history'][number]['draws']>[number]) =>
    `${item.matchId} 第${item.gameIndex}局 · ${item.mode === 'grade' ? '等级实力' : item.mode === 'strength' ? '数值实力' : '随机50%'} · ${item.entryIds.map((id, i) => `${tournament.entries.find(e => e.id === id)?.displayName} ${item.mode === 'grade' ? `等级${item.grades![i]}` : `实力${Number(item.ratings[i]!.toFixed(1))}`}`).join(' / ')} · 左方胜率 ${(item.probability * 100).toFixed(6)}% · ${item.algorithm} · 抽样 ${item.roll} · 胜者 ${tournament.entries.find(e => e.id === item.winnerEntryId)?.displayName}`;
  const preview = (scope: string, redo = false, undo = false, toNode = false) => {
    setError('');
    try {
      const request:BatchRequest={kind:'batch',scope,mode:undo?'undo':toNode?'target':redo?'redo':'play',seed:crypto.getRandomValues(new Uint32Array(1))[0]!,at:new Date().toISOString()};
      const change=batchPreview(tournament,request,savePanel?undefined:Math.random);
      baseline.current = JSON.stringify(tournament); saving.current = false;
      store.reportError('');
      setProposal({ request, next: change.next, title: undo ? '确认撤销最近模拟' : redo ? '确认重新模拟' : `确认${modeName}`, affected: change.affectedMatchIds, cleared: change.clearedMatchIds });
    } catch (error) { setError(error instanceof Error ? error.message : '模拟失败，原记录未改变。'); }
  };
  return <section className="info-panel">
    <h3>{modeName}</h3><p>{grade ? '按独立等级差表计算单局胜率。' : modeName==='随机模拟'?'双方单局胜率各为 50%。':'按双方数值实力计算单局胜率。'}保留已录入小局；一键模拟作为一整批保存和撤销。待裁定小局请先人工处理。</p>
    <StrengthSettings savePanel={savePanel} key={`${tournament.id}:${JSON.stringify(tournament.simulationConfig)}`} tournament={tournament} store={store} />
    {odds && tournament.simulationConfig?.form && <p className="form-help">{tournament.simulationConfig.form.g2?'G2+':tournament.simulationConfig?.form?.model?'稳定版':'系列赛'} · 本届基础 → 本场有效 {match.entryIds.map((id,i)=>Math.round(tournament.simulationConfig!.ratings[id!]!)+' → '+Math.round(odds.ratings[i]!)).join(' / ')}</p>}
      {odds ? <p aria-label="当前单局胜率">{match.entryIds.map((id, side) => `${tournament.entries.find(e => e.id === id)?.displayName}：${grade ? `等级 ${odds.grades![side]}` : `实力 ${Number(odds.ratings[side]!.toFixed(1))}`}，单局胜率 ${((side ? 1 - odds.probability : odds.probability) * 100).toFixed(6)}%`).join(' / ')} · {odds.algorithm}</p> : <p>双方确定后显示实力和单局胜率。</p>}
    {tournament.simulation?.undo && !canUndoSimulation(tournament) && <p className="warning-notice">模拟后配置或赛事已变化，最近模拟撤销已失效，不能覆盖后续操作。</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {bo && <div className="next-game-panel">
      <p aria-label="逐局模拟状态">{matchId} · BO{bo} · 当前比分 {summary?.wins.join(' : ') ?? '0 : 0'} · {summary?.status === 'completed' ? '本场已完成' : summary?.status === 'pending' ? '等待人工裁定' : summary ? '下一局：第' + summary.nextGameIndex + '局' : '等待双方确定'}</p>
      <p className="notice" style={{ minHeight: '4.8em' }}>{summary?.status === 'in-progress' && summary.wins.some(n => n === Math.floor(bo / 2)) ? '赛点：' + match.entryIds.filter((_, i) => summary.wins[i] === Math.floor(bo / 2)).map(id => tournament.entries.find(e => e.id === id)?.displayName).join('、') + '再赢一局即可赢得本场。' : summary?.status === 'completed' ? '本场已完成，已按赛程推进晋级。' : '达到 ' + (Math.floor(bo / 2) + 1) + ' 胜后确认本场胜者；未完成或待裁定时不晋级。'}</p>
      <div className="inline-form"><button className="primary-button" disabled={store.blocked || match.status === 'blocked' || !summary?.nextGameIndex} onClick={() => step()}>模拟下一局</button><button className="secondary-button" disabled={store.blocked || !!undoError} onClick={() => step(true)}>撤销上一局</button></div>
      <p className="form-help" style={{ minHeight: '3.2em' }}>{undoError ?? '可撤销本场最后一局模拟结果；不会撤销人工小局。'}</p>
      <p className="form-help">每次只保存一局。撤销上一局保留当前实力设置；逐局操作后，原整批撤销由逐局撤销接替。整场快速模拟会从当前比分继续。</p>
      <details><summary>本场逐局记录（{games.length} 局）</summary>{games.map(game => {
        const decision = gameDecision(game);
        const audit = tournament.simulation?.history.flatMap(h => h.draws ?? []).find(d => d.gameId === game.input.id);
        return <p key={game.input.id}>第{game.input.index}局 · {decision.status === 'decided' ? '胜者：' + tournament.entries.find(e => e.id === decision.winnerEntryId)?.displayName : '待裁定'}{audit ? ' · ' + drawSummary(audit) : ' · 依据见原逐局历史'}</p>;
      })}</details>
    </div>}
    <div className="inline-form">
      <button className="secondary-button" aria-label={`${modeName}本场`} disabled={store.blocked || match.status === 'blocked' || match.status === 'completed'} onClick={() => preview(matchId)}>整场快速模拟</button>
      <button className="secondary-button" disabled={store.blocked || match.status === 'completed'} onClick={() => preview(matchId, false, false, true)}>模拟至此（仅必要前序）</button>
      <button className="secondary-button" disabled={store.blocked || tournament.status === 'completed'} onClick={() => preview('all')}>{savePanel?'一键模拟本阶段剩余比赛':'一键模拟剩余赛事'}</button>
      <button className="secondary-button" disabled={store.blocked || !hasRandomResult(tournament, matchId)} onClick={() => preview(matchId, true)}>重新模拟本场</button>
      <button className="secondary-button" disabled={store.blocked || !hasRandomResult(tournament)} onClick={() => preview('all', true)}>重新模拟已模拟结果</button>
      <button className="secondary-button" disabled={store.blocked || !canUndoSimulation(tournament)} onClick={() => preview('all', false, true)}>撤销最近模拟</button>
    </div>
    <p className="form-help">重新模拟保留人工小局及其之前的依赖小局；重算受影响的后续模拟比赛。若新对阵与人工记录冲突，将阻止保存。模拟后若又修改赛事，不能撤销覆盖后续操作。</p>
    {tournament.simulation && <details><summary>模拟操作历史（{tournament.simulation.history.length} 次）</summary>{tournament.simulation.history.slice().reverse().map(item => <details key={item.id}><summary>{item.kind === 'undo' ? '撤销模拟' : item.kind === 'resimulate' ? '重新模拟' : item.draws?.some(d => d.mode === 'grade') ? '等级实力模拟' : item.draws?.some(d => d.mode === 'strength') ? '数值实力模拟' : '随机模拟'} · {item.scope === 'all' ? '整届赛事' : item.scope} · {new Date(item.at).toLocaleString('zh-CN')}</summary><p>影响比赛：{item.affectedMatchIds.join('、')}</p>{item.draws && <details><summary>逐局模拟依据（{item.draws.length}局）</summary>{item.draws.map((draw, i) => <p key={i}>{drawSummary(draw)}</p>)}</details>}{item.archivedResults.map(result => <p key={result.id}>原记录 {result.matchId} · {String(result.payload.left)} : {String(result.payload.right)} · {result.origin === 'simulation' ? '模拟结果' : '人工操作'}（完整记录保留在存档）</p>)}</details>)}</details>}
    {proposal && <Modal title={proposal.title} onCancel={() => setProposal(null)}>
      <p>影响比赛：{proposal.affected.join('、')}。</p>
      <p>重新计算的原比赛记录：{proposal.cleared.join('、') || '无'}。</p>
      <p>此预览尚未保存。确认后整批保存，取消保留现状。原模拟记录会保留在历史中。</p>
      <p>尚未保存的预览：确认保存成功后为 {proposal.next.matches.filter(item => item.status === 'completed').length} / {proposal.next.matches.length} 场。取消或保存失败不会更新当前赛事。</p>
      {store.unsaved && <button className="secondary-button" onClick={() => setProposal(null)}>关闭预览并前往导出未保存操作</button>}
      {proposal.next.simulation?.history.at(-1)?.draws && <details><summary>本次逐局实力与胜率</summary>{proposal.next.simulation.history.at(-1)!.draws!.map((draw, i) => <p key={i}>{drawSummary(draw)}</p>)}</details>}
      {store.error && <p role="alert">{store.error}</p>}
      <div className="dialog-actions"><button className="secondary-button" onClick={() => setProposal(null)}>取消</button><button className="primary-button" disabled={store.blocked} onClick={async () => {
        if (saving.current) return;
        saving.current = true;
        if (savePanel ? await savePanel(proposal.request,baseline.current) : await store.update?.(state => ({ ...state, tournaments: state.tournaments.map(current => current.id === tournament.id ? commitSeriesPreview(current, baseline.current, proposal.next) : current) }), '模拟操作与历史已保存。')) setProposal(null);
        else saving.current = false;
      }}>确认保存</button></div>
    </Modal>}
  </section>;
}
