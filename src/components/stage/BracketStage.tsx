import type { Tournament } from '../../domain/models';
import { champion } from '../../core/engine';
import { BracketPreview } from '../BracketPreview';
import { championshipResult, finalMatch } from '../championshipResult';
import { EventPodium, StatusPill } from './StagePanel';

export function BracketStage({ tournament, onSelect, selectedId }: { tournament: Tournament; onSelect: (matchId: string) => void; selectedId?: string }) {
  const winner = champion(tournament);
  const final = finalMatch(tournament);
  const loserId = final?.result?.decision.status === 'decided' ? final.result.decision.loserEntryId : undefined;
  const second = loserId ? tournament.entries.find(entry => entry.id === loserId) : undefined;
  const completed = tournament.matches.filter(match => match.status === 'completed').length;
  const double = tournament.template.stages.some(stage => stage.id === 'losers');
  return <>
    <header className="stage-header">
      <div className="stage-heading">
        <p className="stage-eyebrow">{double ? 'DOUBLE ELIMINATION' : 'SINGLE ELIMINATION'}</p>
        <h2>{double ? '双败淘汰赛' : '单败淘汰赛'} <span className="stage-heading-sub">{tournament.entries.length} 支队伍</span></h2>
        <p className="stage-summary">{tournament.entries.length} 支队伍 · {tournament.matches.length} 场比赛 · {completed} 场已完成 · {double ? '胜者组 / 败者组 / 总决赛分区展示' : '中央晋级树，胜者自动晋级'}</p>
      </div>
      <div className="stage-toolbar">
        <StatusPill tone={winner ? 'complete' : completed ? 'active' : 'idle'}>{winner ? '已完成' : completed ? '进行中' : '未开始'}</StatusPill>
        {winner && <span className="stage-champion-inline">冠军 · <strong>{winner.displayName}</strong></span>}
      </div>
    </header>
    {winner && <EventPodium winner={winner.displayName} runnerUp={second?.displayName} score={championshipResult(tournament)} />}
    <div className="stage-card bracket-stage"><BracketPreview tournament={tournament} onSelect={onSelect} selectedId={selectedId} /></div>
    <div className="stage-meta-row">
      {tournament.template.stages.map(stage => <span className="meta-chip" key={stage.id}>{stage.name} · {stage.rounds.flatMap(round => round.matchIds).length} 场</span>)}
      <span className="meta-chip">创建 {new Date(tournament.createdAt).toLocaleDateString('zh-CN')}</span>
      <span className="meta-chip">{tournament.scoringMode === 'winner' ? 'BO赛制' : tournament.seriesConfig ? '逐局计分' : '整场比分'}</span>
    </div>
    <p className="stage-footnote">点击对阵图中的比赛，在右侧面板录入或修改比分、模拟与查看历史。{double ? '悬停比赛可突出晋级与下放路线；可在图上方切换跨组连线。' : '修改历史比分时会先显示后续影响预览。'}</p>
  </>;
}
