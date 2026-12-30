import { useEffect, useState } from 'react';
import type { SwissEvent, SwissEventView } from '../../domain/swissEvent';
import type { MultiStageController } from '../../application/useMultiStageWorkspace';
import { swissRoundTournament } from '../../application/swissMatchAdapter';
import { appendSwissAction, replaySwissEvent } from '../../application/swissActions';
import { SeriesForm, SeriesHistory } from '../SeriesConsole';
import { swissMatchBo } from '../../application/swissBo';
import { MultiStageSimulation } from '../MultiStageSimulation';
import { SwissBatchControls } from '../SwissBatchControls';
import { Modal } from '../Modal';
import { SidePanel, SideSection, StatusPill } from './StagePanel';
import { matchStateLabel } from '../matchStatus';

export function SwissMatchDetail({ source, view, roundNumber, matchId, store, onClose }: {
  source: SwissEvent; view: SwissEventView; roundNumber: number; matchId: string; store: MultiStageController; onClose: () => void;
}) {
  const [preview, setPreview] = useState<{ next: SwissEvent; baseline: string } | null>(null);
  useEffect(() => { const side = document.querySelector<HTMLElement>('.stage-side'); if (side) side.scrollTop = 0; }, [roundNumber, matchId]);
  const tournament = swissRoundTournament(source, view, roundNumber);
  const match = tournament.matches.find(item => item.id === matchId);
  if (!match) return <SidePanel eyebrow="瑞士轮" title="比赛已更新" onClose={onClose}><p className="side-hint">对阵已重新生成，请从对阵板重新选择一场比赛。</p></SidePanel>;
  const sealed = view.event.swiss.rounds.find(round => round.number === roundNumber)!.status === 'sealed' || view.event.playoffs.status !== 'unconfigured';
  const swissMatch = view.event.swiss.rounds.find(round => round.number === roundNumber)?.matches.find(item => item.matchId === matchId);
  const matchIndex = view.event.swiss.rounds.find(round => round.number === roundNumber)?.matches.findIndex(item => item.matchId === matchId) ?? -1;
  const rule = swissMatchBo(source, view, roundNumber, matchId);
  const name = (id: string | null) => id ? source.entries.find(entry => entry.id === id)?.displayName ?? '待定' : '待定';
  const [left, right] = match.entryIds;
  const score = match.result ? [String(match.result.payload.left), String(match.result.payload.right)] : ['–', '–'];
  const decided = match.result?.decision.status === 'decided';
  return <SidePanel eyebrow={`瑞士轮 · 第 ${roundNumber} 轮`} title={`${name(left)} vs ${name(right)}`} onClose={onClose}>
    <div className="match-hero">
      <div className={`match-hero-side ${decided && match.result?.decision.status === 'decided' && match.result.decision.winnerEntryId === left ? 'is-win' : ''}`}><span>左方</span><strong title={name(left)}>{name(left)}</strong><b>{score[0]}</b></div>
      <div className="match-hero-divider">:</div>
      <div className={`match-hero-side ${decided && match.result?.decision.status === 'decided' && match.result.decision.winnerEntryId === right ? 'is-win' : ''}`}><span>右方</span><strong title={name(right)}>{name(right)}</strong><b>{score[1]}</b></div>
    </div>
    <div className="match-facts">
      <StatusPill tone={decided ? 'complete' : match.result ? 'active' : 'idle'}>{match.result ? matchStateLabel(match) : '未开始'}</StatusPill>
      <span className="fact-chip">{rule.decisive ? '决定轮' : '普通轮'} · BO{rule.bestOf}</span>
      <span className="fact-chip">第 {matchId.split(':').at(-1) ?? '—'} 场</span>
      {swissMatch?.startedAt && <span className="fact-chip">开始 {new Date(swissMatch.startedAt).toLocaleString('zh-CN')}</span>}
    </div>
    {sealed && <p className="side-note">本轮已封存。修改比分将生成历史重算预览：保留有效人工对阵，重算后续结果{source.standalone?'和晋级名单':'，必要时重建淘汰赛'}。确认前不写入存档。</p>}
    <SideSection title="比分与结果"><SeriesForm label={matchIndex >= 0 ? `第 ${matchIndex + 1} 场` : undefined} key={`${matchId}:${source.actions.length}`} tournament={tournament} match={match} store={{ blocked: store.blocked, error: store.error, reportError: store.reportError }} onCommit={(command, operation, baseline) => {
      if (sealed) {
        try {
          if (JSON.stringify(tournament) !== baseline) throw new Error('比赛已变化，请重新预览');
          const next = appendSwissAction(source, source.actions.length, { type: 'history-change', id: crypto.randomUUID(), roundNumber, matchId, command, operation, seed: crypto.getRandomValues(new Uint32Array(1))[0]! });
          setPreview({ next, baseline: JSON.stringify(source) }); store.reportError(''); return true;
        } catch (error) { store.reportError(error instanceof Error ? error.message : '重算失败，原数据未改变'); return false; }
      }
      return store.update(state => ({
        ...state, events: state.events.map(current => {
          if (current.id !== source.id) return current;
          const live = swissRoundTournament(current, replaySwissEvent(current), roundNumber);
          if (JSON.stringify(live) !== baseline) throw new Error('比赛已经变化，请重新预览');
          return appendSwissAction(current, source.actions.length, { type: 'series', roundNumber, matchId, command, operation });
        }),
      }), '小局和操作历史已保存，瑞士轮战绩已更新。');
    }} /></SideSection>
    <SideSection title="模拟比赛" collapsible defaultOpen>
      <MultiStageSimulation source={source} tournament={tournament} matchId={matchId} roundNumber={roundNumber} store={store} disabled={sealed} />
    </SideSection>
    {!sealed && <SideSection title="批量模拟与目标" collapsible defaultOpen><SwissBatchControls source={source} store={store} selectedTarget={{ matchId, roundNumber }} /></SideSection>}
    <SideSection title="相关历史" collapsible>
      <SeriesHistory tournament={{ ...tournament, history: tournament.history.filter(history => history.matchId === matchId) }} />
    </SideSection>
    {preview && <Modal title="确认历史重算" onCancel={() => setPreview(null)}>
      <p>从第 {roundNumber} 轮开始更新后续进程。原操作历史完整保留；确认后使用新版v5存档，旧版软件不能读取新增操作。</p>
      {(() => { const projected = replaySwissEvent(preview.next), recalculation = projected.recalculation!; return <><p>重新推演 {recalculation.regeneratedMatches} 场；保留人工对阵 {recalculation.retainedManualPairs} 场，失效重建 {recalculation.invalidatedManualPairs} 场；失效人工比赛结果 {recalculation.clearedManualResults} 场。</p><p>{source.standalone ? '晋级名单将按重算后的战绩更新。' : recalculation.playoffsReset ? '淘汰赛参赛者或种子分布改变，对阵及结果将重新计算。' : '淘汰赛配置及仍有效结果保留。'}</p><p>当前模拟配置：{projected.simulationConfig?.mode === 'strength' ? '数值实力' : projected.simulationConfig?.mode === 'grade' ? '等级实力' : '50/50随机'}。发生异常或待裁定时不会擅自推进。</p></>; })()}
      {store.error && <p role="alert">{store.error}</p>}
      <div className="dialog-actions"><button className="secondary-button" onClick={() => setPreview(null)}>取消</button><button className="primary-button" disabled={store.blocked} onClick={async () => {
        if (await store.update(state => { if (!state.events.some(event => event.id === source.id)) throw new Error('赛事不存在'); return { ...state, events: state.events.map(event => { if (event.id !== source.id) return event; if (JSON.stringify(event) !== preview.baseline) throw new Error('赛事已变化，重算预览失效'); return preview.next; }) }; }, '历史重算已保存；可在阶段页面撤销最近重算。')) setPreview(null);
      }}>确认保存历史重算</button></div>
    </Modal>}
  </SidePanel>;
}
