import {formatName} from './formatName';
import type { CombinedEvent } from '../composed/model';
import { composedSummary,combinedSummary,combinedFormat } from '../composed/summary';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import type { Tournament } from '../domain/models';
import type { SwissEvent } from '../domain/swissEvent';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { swissFinished, swissFormat } from '../application/swissStage';
import { replaySwissEvent } from '../application/swissActions';
import { swissExpectedMatches } from '../core/swiss/state';
import { champion } from '../core/engine';
import { eventOverview } from '../components/eventOverview';
import { ProgressBar, StatusPill } from '../components/stage/StagePanel';
import { EVENT_TABS, type EventFamily, type EventTab } from './eventTypes';

export interface EventSwitchOption { value: string; label: string }

export function EventWorkspace({ family, tournament, event, store, swissStore, tab, onTab, onBack, onSwitch, onArchive, children, composed }: {
  composed?: CombinedEvent; family: EventFamily; tournament?: Tournament; event?: SwissEvent; store: WorkspaceController; swissStore: MultiStageController;
  tab: EventTab; onTab: (tab: EventTab) => void; onBack: () => void; onSwitch: (value: string) => void; onArchive: () => void; children: ReactNode;
}) {
  const view = useMemo(() => event ? replaySwissEvent(event) : null, [event]);
  const combo = composed ? combinedSummary(composed) : null;
  const summary = composed && combo ? { name: composed.name, format: combinedFormat(composed), status: combo.done ? '已完成' : combo.started ? '进行中' : '未开始', stage: combo.stage, teams: composed.kind==='flow-event'?composed.entries.length:composed.group.entries.length, completed: combo.completed, total: combo.total, champion: combo.winner?.displayName, createdAt: composed.createdAt } : family === 'legacy' && tournament ? legacySummary(tournament) : event ? swissSummary(event, view!) : null;
  const locked = composed ? !!composed.lockedAt : family === 'legacy' ? !!tournament?.lockedAt : !!event?.lockedAt;
  const classicView=composed?.kind==='composed-event'?composedSummary(composed).view:undefined;
  const legacyMode = classicView ? classicView.group.scoring.mode !== 'bo' || classicView.group.simulationConfig.mode === 'random' || (classicView.settings && (classicView.settings.scoring !== 'winner' || classicView.settings.simulation.mode === 'random')) : event ? event.scoringMode !== 'winner' || (view?.simulationConfig?.mode ?? 'random') === 'random' : tournament && (tournament.scoringMode !== 'winner' || !tournament.seriesConfig || (tournament.simulationConfig?.mode ?? 'random') === 'random');
  if (!summary) return <div className="stage-empty"><strong>赛事不存在</strong><p>该赛事可能已被删除，请返回“我的赛事”。</p><button className="wb-button" onClick={onBack}>返回我的赛事</button></div>;
  const options: EventSwitchOption[] = [
    ...store.state.tournaments.map(item => ({ value: `legacy:${item.id}`, label: `${item.name} · ${formatName(item.template.name)}` })),
    ...swissStore.state.events.map(item => ({ value: `swiss:${item.id}`, label: `${item.name} · ${item.standalone ? '独立瑞士轮' : item.swissSize === 8 ? '瑞士轮+四强' : '瑞士轮+八强'}` })),
    ...(swissStore.state.composedEvents ?? []).map(item => ({ value: 'composed:' + item.id, label: item.name + ' · '+combinedFormat(item) })),
  ];
  const currentValue = composed ? 'composed:' + composed.id : family === 'legacy' ? `legacy:${tournament!.id}` : `swiss:${event!.id}`;
  return <section className={`event-workspace tab-${tab}`}>
    <header className="event-banner">
      <div className="event-banner-top">
        <button type="button" className="back-link" onClick={onBack}><span aria-hidden="true">←</span> 我的赛事</button>
        <div className="event-banner-actions">
          <label className="switch-select">切换赛事<select aria-label="切换赛事" value={currentValue} onChange={change => onSwitch(change.target.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <button type="button" className="wb-button ghost" onClick={onArchive}>存档管理</button>
        </div>
      </div>
      <div className="event-banner-body">
        <div className="event-emblem" aria-hidden="true">{summary.name.trim().slice(0, 1) || 'T'}</div>
        <div className="event-identity">
          <div className="event-badges">
            <StatusPill tone={summary.status === '已完成' ? 'complete' : summary.status === '进行中' ? 'active' : 'idle'}>{summary.status}</StatusPill>
            <span className="event-format-chip">{summary.format}</span>
            {summary.champion && <span className="champion-badge">冠军 · {summary.champion}</span>}
            {locked && <span className="lock-badge">已锁定</span>}
          </div>
          <h1>{summary.name}</h1>
          <p>{summary.teams} 支队伍 · {summary.completed} / {summary.total} 场比赛 · 创建于 {new Date(summary.createdAt).toLocaleDateString('zh-CN')}</p>
        </div>
        <div className="event-banner-progress">
          <div className="event-stage-now"><span>当前阶段</span><strong>{summary.stage}</strong></div>
          <ProgressBar label="赛事进度" value={summary.completed} total={summary.total} />
        </div>
      </div>
    </header>
    {locked && <div className="locked-banner" role="status"><strong>赛事已锁定 · 只读</strong><span>比分、模拟、撤销、赛制配置和参赛名单均不可修改；本批不提供普通解锁入口。</span></div>}
    <nav className="event-tabs" role="tablist" aria-label="赛事导航">
      {EVENT_TABS.map(item => <button type="button" role="tab" key={item.id} aria-selected={tab === item.id} className={`event-tab ${tab === item.id ? 'is-active' : ''}`} onClick={() => onTab(item.id)}>
        {item.label}
      </button>)}
    </nav>
    <div className="event-tab-body">{legacyMode ? <p role="status">这届赛事使用已停用的旧版模式，历史存档已保留。可在存档管理中导出备份。</p> : children}</div>
  </section>;
}

function legacySummary(tournament: Tournament) {
  const completed = tournament.matches.filter(match => match.status === 'completed').length;
  const started = tournament.matches.some(match => match.result !== null);
  const winner = champion(tournament);
  return {
    name: tournament.name,
    format: formatName(tournament.template.name),
    status: winner ? '已完成' : started ? '进行中' : '未开始' as const,
    stage: winner ? '赛事结束' : eventOverview(tournament).stage,
    teams: tournament.entries.length,
    completed,
    total: tournament.matches.length,
    champion: winner?.displayName,
    createdAt: tournament.createdAt,
  };
}

function swissSummary(event: SwissEvent, view: ReturnType<typeof replaySwissEvent>) {
  const swiss = view.event.swiss;
  const playoffs = view.event.playoffs;
  const child = 'tournament' in playoffs ? playoffs.tournament : undefined;
  const swissCompleted = swiss.rounds.flatMap(round => round.matches).filter(match => match.result?.decision.status === 'decided').length;
  const childCompleted = child?.matches.filter(match => match.status === 'completed').length ?? 0;
  const winner = child ? champion(child) : undefined;
  const four = swiss.rules.qualifiersCount === 4;
  const current = swiss.rounds.at(-1);
  const started = swiss.rounds.some(round => round.startedAt !== null) || !!child;
  return {
    name: event.name,
    format: `${swissFormat(event)}${child ? `（${formatName(child.template.name)}）` : ''}`,
    status: swissFinished(event,view.event) ? '已完成' : started || swiss.status === 'active' ? '进行中' : '未开始' as const,
    stage: swissFinished(event,view.event) ? '赛事结束' : child ? `${four ? '四强' : '八强'} · ${childCompleted} / ${child.matches.length} 场` : swiss.status === 'completed' ? `待配置${four ? '四强' : '八强'}` : current ? `瑞士轮 · 第 ${current.number} / ${swiss.rules.maxRounds} 轮` : '瑞士轮 · 待配置首轮',
    teams: event.entries.length,
    completed: swissCompleted + childCompleted,
    total: swissExpectedMatches(event.entries.length) + (child?.matches.length ?? 0),
    champion: winner?.displayName,
    createdAt: event.createdAt,
  };
}
