import {formatName} from '../../app/formatName';
import type { SwissEvent, SwissEventView } from '../../domain/swissEvent';
import type { Tournament } from '../../domain/models';
import type { MultiStageController } from '../../application/useMultiStageWorkspace';
import { calculateSwissStandings } from '../../core/swiss/standings';
import { swissExpectedMatches } from '../../core/swiss/state';
import { champion } from '../../core/engine';
import { championshipResult } from '../championshipResult';
import { SwissBatchControls } from '../SwissBatchControls';
import { SwissHistoryUndo } from '../SwissHistoryUndo';
import { ProgressBar, SidePanel, SideSection, StatusPill } from './StagePanel';

export function SwissStageSide({ source, view, store }: { source: SwissEvent; view: SwissEventView; store: MultiStageController }) {
  const stage = view.event.swiss;
  const current = stage.rounds.at(-1);
  const rows = calculateSwissStandings(stage.entries, stage.rounds, stage.rules);
  const qualified = rows.filter(row => row.status === 'qualified').length;
  const eliminated = rows.filter(row => row.status === 'eliminated').length;
  const completed = stage.rounds.flatMap(round => round.matches).filter(match => match.result?.decision.status === 'decided').length;
  const total = swissExpectedMatches(source.entries.length);
  return <SidePanel eyebrow="STAGE OVERVIEW" title="瑞士轮概况">
    <div className="side-status-row"><StatusPill tone={stage.status === 'completed' ? 'complete' : stage.status === 'active' ? 'active' : 'idle'}>{stage.status === 'completed' ? '已完成' : stage.status === 'active' ? '进行中' : '待开始'}</StatusPill><span className="fact-chip">{stage.rules.entrantCount} 支队伍</span><span className="fact-chip">{stage.rules.maxRounds} 轮上限</span></div>
    <ProgressBar label="比赛进度" value={completed} total={total} />
    <div className="summary-stats"><div><span>当前轮次</span><strong>{current ? `${current.number} / ${stage.rules.maxRounds}` : '—'}</strong></div><div><span>已晋级</span><strong className="tone-win">{qualified} <small>/ {stage.rules.qualifiersCount}</small></strong></div><div><span>已淘汰</span><strong className="tone-loss">{eliminated}</strong></div></div>
    <p className="side-hint">在左侧对阵板选择一场比赛，即可在这里录入比分、模拟比赛并查看相关历史。抽签与重抽入口位于阶段标题栏。</p>
    <SideSection title="批量模拟" collapsible defaultOpen><SwissBatchControls key={source.id} source={source} store={store} /></SideSection>
    <SideSection title="历史重算记录" collapsible><SwissHistoryUndo source={source} store={store} /></SideSection>
    <SideSection title="阶段规则"><dl className="summary-list"><div><dt>晋级条件</dt><dd>{stage.rules.winsToQualify} 胜</dd></div><div><dt>淘汰条件</dt><dd>{stage.rules.lossesToEliminate} 负</dd></div><div><dt>配对方式</dt><dd>同战绩配对</dd></div><div><dt>普通轮 BO</dt><dd>{source.swissBo?.normal ?? source.seriesConfig.defaultBestOf}</dd></div><div><dt>决定轮 BO</dt><dd>{source.swissBo?.decisive ?? source.seriesConfig.defaultBestOf}</dd></div><div><dt>赛制</dt><dd>BO赛制</dd></div></dl></SideSection>
  </SidePanel>;
}

export function PlayoffStageSide({ source, view, store }: { source: SwissEvent; view: SwissEventView; store: MultiStageController }) {
  const four = view.event.swiss.rules.qualifiersCount === 4;
  const title = four ? '四强' : '八强';
  const playoffs = view.event.playoffs;
  if (!('tournament' in playoffs)) return <SidePanel eyebrow="STAGE OVERVIEW" title={`${title}淘汰赛待配置`}>
    <p className="side-hint">瑞士轮已经结束。请在左侧选择赛制与抽签方式，生成首轮对阵预览后确认。确认后赛制、抽签方式和对阵将锁定。</p>
    <SideSection title="当前状态"><dl className="summary-list"><div><dt>瑞士轮</dt><dd>已完成</dd></div><div><dt>晋级队伍</dt><dd>{view.event.swiss.rules.qualifiersCount} 支</dd></div><div><dt>淘汰赛</dt><dd>待配置</dd></div></dl></SideSection>
    <SideSection title="接下来"><ol className="step-list"><li>选择单败 / 双败与抽签方式</li><li>生成首轮对阵预览</li><li>确认后锁定并开始录入</li></ol></SideSection>
  </SidePanel>;
  const tournament = playoffs.tournament;
  const winner = champion(tournament);
  const completed = tournament.matches.filter(match => match.status === 'completed').length;
  return <SidePanel eyebrow="STAGE OVERVIEW" title={`${title}淘汰赛概况`}>
    <div className="side-status-row"><StatusPill tone={winner ? 'complete' : completed ? 'active' : 'idle'}>{winner ? '已完成' : completed ? '进行中' : '待开始'}</StatusPill><span className="fact-chip">{formatName(tournament.template.name)}</span></div>
    <ProgressBar label="比赛进度" value={completed} total={tournament.matches.length} />
    {winner && <div className="side-champion"><span>冠军</span><strong>{winner.displayName}</strong>{championshipResult(tournament) && <small>{championshipResult(tournament)}</small>}</div>}
    <p className="side-hint">在对阵图中选择一场比赛，即可在右侧面板录入比分、模拟与查看历史；未选择时显示本阶段概况。</p>
    <SideSection title={`${title}模拟`} collapsible defaultOpen><SwissBatchControls key={`${source.id}:playoffs`} source={source} store={store} playoffsOnly /></SideSection>
    <SideSection title="历史重算记录" collapsible><SwissHistoryUndo source={source} store={store} /></SideSection>
    <SideSection title="阶段规则"><dl className="summary-list"><div><dt>赛制</dt><dd>{formatName(tournament.template.name)}</dd></div><div><dt>抽签方式</dt><dd>{playoffs.configuration.drawMethod === 'random' ? '完全随机' : '瑞士轮种子'}</dd></div><div><dt>场次</dt><dd>{tournament.matches.length} 场</dd></div><div><dt>BO 配置</dt><dd>在阶段页调整</dd></div></dl></SideSection>
  </SidePanel>;
}

export function BracketStageSide({ tournament, onSelect }: { tournament: Tournament; onSelect: (matchId: string) => void }) {
  const winner = champion(tournament);
  const completed = tournament.matches.filter(match => match.status === 'completed').length;
  const available = tournament.matches.filter(match => match.status === 'ready' || match.status === 'pending');
  return <SidePanel eyebrow="STAGE OVERVIEW" title="淘汰赛概况">
    <div className="side-status-row"><StatusPill tone={winner ? 'complete' : completed ? 'active' : 'idle'}>{winner ? '已完成' : completed ? '进行中' : '未开始'}</StatusPill><span className="fact-chip">{formatName(tournament.template.name)}</span></div>
    <ProgressBar label="比赛进度" value={completed} total={tournament.matches.length} />
    {winner && <div className="side-champion"><span>冠军</span><strong>{winner.displayName}</strong>{championshipResult(tournament) && <small>{championshipResult(tournament)}</small>}</div>}
    <p className="side-hint">在对阵图中选择一场比赛，即可在这里录入或修改比分、模拟比赛并查看相关历史。</p>
    {available.length > 0 && <SideSection title="待处理比赛"><div className="quick-match-list">{available.slice(0, 8).map(match => <button type="button" key={match.id} onClick={() => onSelect(match.id)}><strong>{match.id}</strong><span>{match.entryIds.map(id => tournament.entries.find(entry => entry.id === id)?.displayName ?? '待定').join(' vs ')}</span></button>)}</div></SideSection>}
    <SideSection title="阶段进度"><div className="stage-progress-list">{tournament.template.stages.flatMap(stage => stage.rounds.map(round => {
      const matches = round.matchIds.map(id => tournament.matches.find(match => match.id === id)).filter(Boolean);
      const done = matches.filter(match => match!.status === 'completed').length;
      return <div key={round.id}><span>{stage.name} · {round.name}</span><strong>{done} / {matches.length}</strong></div>;
    }))}</div></SideSection>
    <SideSection title="赛事规则"><dl className="summary-list"><div><dt>队伍</dt><dd>{tournament.entries.length} 支</dd></div><div><dt>场次</dt><dd>{tournament.matches.length} 场</dd></div><div><dt>计分</dt><dd>{tournament.scoringMode === 'winner' ? 'BO赛制' : tournament.seriesConfig ? '逐局计分' : '整场比分'}</dd></div><div><dt>创建</dt><dd>{new Date(tournament.createdAt).toLocaleString('zh-CN')}</dd></div></dl></SideSection>
  </SidePanel>;
}
