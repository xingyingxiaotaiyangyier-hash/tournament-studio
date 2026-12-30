import { useEffect } from 'react';
import type { SwissEvent } from '../../domain/swissEvent';
import type { Tournament } from '../../domain/models';
import type { MultiStageController } from '../../application/useMultiStageWorkspace';
import { appendSwissAction, replaySwissEvent } from '../../application/swissActions';
import { resolveBestOf } from '../../core/scorekeeping/config';
import { SeriesForm, SeriesHistory } from '../SeriesConsole';
import { MultiStageSimulation } from '../MultiStageSimulation';
import { SwissBatchControls } from '../SwissBatchControls';
import { SidePanel, SideSection, StatusPill } from './StagePanel';
import { matchStateLabel } from '../matchStatus';

export function PlayoffMatchDetail({ source, tournament, store, matchId, onClose }: {
  source: SwissEvent; tournament: Tournament; matchId: string; store: MultiStageController; onClose: () => void;
}) {
  const match = tournament.matches.find(item => item.id === matchId);
  useEffect(() => { const side = document.querySelector<HTMLElement>('.stage-side'); if (side) side.scrollTop = 0; }, [matchId]);
  if (!match) return <SidePanel eyebrow="淘汰赛" title="比赛已更新" onClose={onClose}><p className="side-hint">对阵已重新生成，请从对阵图重新选择一场比赛。</p></SidePanel>;
  const name = (id: string | null) => tournament.entries.find(entry => entry.id === id)?.displayName ?? '待定';
  const [left, right] = match.entryIds;
  const stage = tournament.template.stages.find(item => item.rounds.some(round => round.id === match.roundId));
  const round = stage?.rounds.find(item => item.id === match.roundId);
  const bestOf = resolveBestOf(tournament.seriesConfig!, tournament.template, match.id);
  const score = match.result ? [String(match.result.payload.left), String(match.result.payload.right)] : ['–', '–'];
  const decided = match.result?.decision.status === 'decided';
  const state = matchStateLabel(match);
  const apply = (action: Parameters<typeof appendSwissAction>[2], revision = source.actions.length) => store.update(state => {
    if (!state.events.some(event => event.id === source.id)) throw new Error('赛事已不存在');
    return { ...state, events: state.events.map(event => event.id === source.id ? appendSwissAction(event, revision, action) : event) };
  }, '淘汰赛结果已保存。');
  return <SidePanel eyebrow={`${stage?.name ?? '淘汰赛'} · ${round?.name ?? match.id}`} title={`${name(left)} vs ${name(right)}`} onClose={onClose}>
    <div className="match-hero">
      <div className={`match-hero-side ${decided && match.result?.decision.status === 'decided' && match.result.decision.winnerEntryId === left ? 'is-win' : ''}`}><span>左方</span><strong title={name(left)}>{name(left)}</strong><b>{score[0]}</b></div>
      <div className="match-hero-divider">:</div>
      <div className={`match-hero-side ${decided && match.result?.decision.status === 'decided' && match.result.decision.winnerEntryId === right ? 'is-win' : ''}`}><span>右方</span><strong title={name(right)}>{name(right)}</strong><b>{score[1]}</b></div>
    </div>
    <div className="match-facts">
      <StatusPill tone={decided ? 'complete' : match.result ? 'active' : 'idle'}>{state}</StatusPill>
      <span className="fact-chip">BO{bestOf}</span>
      <span className="fact-chip">{match.id}</span>
      {match.result && <span className="fact-chip">{new Date(match.result.recordedAt).toLocaleString('zh-CN')}</span>}
    </div>
    <SideSection title="比分与结果"><SeriesForm key={`${match.id}:${source.actions.length}`} tournament={tournament} match={match} store={{ blocked: store.blocked, error: store.error, reportError: store.reportError }} onCommit={(command, operation, baseline) => {
      const live = replaySwissEvent(source).event.playoffs;
      if (!('tournament' in live) || JSON.stringify(live.tournament) !== baseline) { store.reportError('赛事已变化，请重新预览'); return false; }
      return apply({ type: 'playoff-series', matchId: match.id, command, operation });
    }} /></SideSection>
    <SideSection title="模拟比赛" collapsible defaultOpen>
      <MultiStageSimulation source={source} tournament={tournament} matchId={match.id} store={store} />
    </SideSection>
    <SideSection title="批量模拟与目标" collapsible defaultOpen><SwissBatchControls source={source} store={store} playoffsOnly selectedTarget={{ matchId }} /></SideSection>
    <SideSection title="相关历史" collapsible>
      <SeriesHistory tournament={{ ...tournament, history: tournament.history.filter(history => history.matchId === match.id) }} />
    </SideSection>
  </SidePanel>;
}
