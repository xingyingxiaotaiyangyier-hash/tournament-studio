import { useEffect } from 'react';
import type { Tournament } from '../../domain/models';
import type {PanelSave,PanelStore} from '../../application/panelActions';
import type {ReactNode} from 'react';
import { resolveBestOf } from '../../core/scorekeeping/config';
import { SeriesForm, SeriesHistory } from '../SeriesConsole';
import { SimulationControls } from '../SimulationControls';
import { SidePanel, SideSection, StatusPill } from './StagePanel';
import { matchStateLabel } from '../matchStatus';

export function BracketMatchDetail({ tournament, matchId, store, onClose, savePanel, heading, label, simulation, readOnly }: {
  tournament: Tournament; matchId: string; store: PanelStore; savePanel?:PanelSave; heading?:string;label?:string;simulation?:ReactNode;readOnly?:string; onClose: () => void;
}) {
  const match = tournament.matches.find(item => item.id === matchId);
  useEffect(() => { const side = document.querySelector<HTMLElement>('.stage-side'); if (side) side.scrollTop = 0; }, [matchId]);
  if (!match) return <SidePanel eyebrow="淘汰赛" title="比赛已更新" onClose={onClose}><p className="side-hint">对阵已更新，请从对阵图重新选择一场比赛。</p></SidePanel>;
  const name = (id: string | null) => tournament.entries.find(entry => entry.id === id)?.displayName ?? '等待对手';
  const [left, right] = match.entryIds;
  const stage = tournament.template.stages.find(item => item.rounds.some(round => round.id === match.roundId));
  const round = stage?.rounds.find(item => item.id === match.roundId);
  const bestOf = tournament.seriesConfig ? resolveBestOf(tournament.seriesConfig, tournament.template, match.id) : null;
  const score = match.result ? [String(match.result.payload.left), String(match.result.payload.right)] : ['–', '–'];
  const decided = match.result?.decision.status === 'decided';
  const destinations = tournament.template.matches.filter(item => item.sources.some(source => source.kind === 'match-result' && source.matchId === match.id)).map(item => ({ id: item.id, outcome: item.sources.some(source => source.kind === 'match-result' && source.matchId === match.id && source.outcome === 'winner') ? '胜者' : '败者' }));
  const history = tournament.history.filter(revision => revision.matchId === match.id || revision.clearedResults.some(result => result.matchId === match.id));
  return <SidePanel eyebrow={heading??`${stage?.name ?? '淘汰赛'} · ${round?.name ?? match.id}`} title={`${name(left)} vs ${name(right)}`} onClose={onClose}>
    <div className="match-hero">
      <div className={`match-hero-side ${decided && match.result?.decision.status === 'decided' && match.result.decision.winnerEntryId === left ? 'is-win' : ''}`}><span>左方</span><strong title={name(left)}>{name(left)}</strong><b>{score[0]}</b></div>
      <div className="match-hero-divider">:</div>
      <div className={`match-hero-side ${decided && match.result?.decision.status === 'decided' && match.result.decision.winnerEntryId === right ? 'is-win' : ''}`}><span>右方</span><strong title={name(right)}>{name(right)}</strong><b>{score[1]}</b></div>
    </div>
    <div className="match-facts">
      <StatusPill tone={decided ? 'complete' : match.result ? 'active' : 'idle'}>{matchStateLabel(match)}</StatusPill>
      {bestOf && <span className="fact-chip">BO{bestOf}</span>}
      <span className="fact-chip">{label??match.id}</span>
      {match.result && <span className="fact-chip">{new Date(match.result.recordedAt).toLocaleString('zh-CN')}</span>}
    </div>
    {destinations.length > 0 && <p className="match-route-line">{destinations.map(item => `${item.outcome} → ${item.id}`).join(' · ')}</p>}
    {readOnly&&<p className="side-note">{readOnly}</p>}
    <SideSection title="比分与结果"><SeriesForm label={label} onCommit={savePanel?((command,operation,baseline)=>{
      if(command.kind!=='select-winner'&&command.kind!=='record-winner')return false;
      return savePanel({kind:'score',command,actor:operation.actor,reason:operation.reason,at:operation.at},baseline);
    }):undefined} key={`${match.id}:${sourceRevision(match.result)}`} tournament={tournament} match={match} store={store} /></SideSection>
    <SideSection title="模拟与撤销" collapsible defaultOpen>{simulation??<SimulationControls tournament={tournament} matchId={match.id} store={store} savePanel={savePanel} />}</SideSection>
    <SideSection title="相关历史" collapsible>
      {tournament.seriesConfig ? <SeriesHistory tournament={{ ...tournament, history }} /> : <div className="series-history">
        {history.length ? history.slice().reverse().map((revision, index) => <p key={`${revision.replacement.id}:${index}`}><strong>{revision.matchId}</strong> · {revision.replacement.origin === 'simulation' ? '模拟' : '人工操作'} · {revision.previous ? '修改' : '首次录入'} {String(revision.replacement.payload.left)} : {String(revision.replacement.payload.right)}{revision.clearedResults.length ? ` · 重置 ${revision.clearedResults.map(result => result.matchId).join('、')}` : ''}<small> {new Date(revision.recordedAt).toLocaleString('zh-CN')}</small></p>) : <p>尚无记录。</p>}
      </div>}
    </SideSection>
  </SidePanel>;
}

function sourceRevision(result: Tournament['matches'][number]['result']) {
  return result ? `${result.id}:${result.revision}:${result.recordedAt}` : 'empty';
}
