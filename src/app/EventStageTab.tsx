import { useMemo, useState } from 'react';
import type { Tournament } from '../domain/models';
import type { SwissEvent } from '../domain/swissEvent';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { replaySwissEvent } from '../application/swissActions';
import { SidePanel, StageShell } from '../components/stage/StagePanel';
import { BracketStage } from '../components/stage/BracketStage';
import { BracketMatchDetail } from '../components/stage/BracketMatchDetail';
import { BracketStageSide } from '../components/stage/StageSide';
import { SwissStageBoard } from '../components/stage/SwissStageBoard';
import { SwissMatchDetail } from '../components/stage/SwissMatchDetail';
import { PlayoffStage } from '../components/stage/PlayoffStage';
import { PlayoffMatchDetail } from '../components/stage/PlayoffMatchDetail';
import { PlayoffStageSide, SwissStageSide } from '../components/stage/StageSide';
import type { SwissSelection } from '../components/stage/types';

export function EventStageTab({ family, tournament, event, store, swissStore }: {
  family: 'legacy' | 'swiss'; tournament?: Tournament; event?: SwissEvent; store: WorkspaceController; swissStore: MultiStageController;
}) {
  if (family === 'legacy') {
    if (!tournament) return <EmptyStage />;
    return <LegacyStage tournament={tournament} store={store} />;
  }
  if (!event) return <EmptyStage />;
  return <SwissStage event={event} swissStore={swissStore} />;
}

function EmptyStage() {
  return <div className="stage-empty"><strong>尚未选择赛事</strong><p>从“我的赛事”打开一届赛事后，即可进入赛事阶段。</p></div>;
}

function focusSideOnNarrow() {
  return () => {
    if (window.innerWidth >= 1280) return;
    if (window.innerWidth <= 900) {
      requestAnimationFrame(() => {
        const side = document.querySelector('.stage-side');
        if (side?.querySelector('.side-close')) side.scrollTop = 0;
        else side?.scrollIntoView({ block: 'start' });
      });
      return;
    }
    requestAnimationFrame(() => document.querySelector('.stage-side')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
}

function LegacyStage({ tournament, store }: { tournament: Tournament; store: WorkspaceController }) {
  const [selected, setSelected] = useState<string | null>(null);
  const focusSide = focusSideOnNarrow();
  const wideBracket = tournament.template.stages.some(stage => stage.id === 'losers');
  const locked = tournament.lockedAt !== undefined;
  return <StageShell
    main={<BracketStage tournament={tournament} selectedId={selected ?? undefined} onSelect={id => { setSelected(id); focusSide(); }} />}
    side={locked ? <LockedStageSide /> : selected ? <BracketMatchDetail tournament={tournament} matchId={selected} store={store} onClose={() => setSelected(null)} /> : <BracketStageSide tournament={tournament} onSelect={id => { setSelected(id); focusSide(); }} />}
    sidePosition={wideBracket && !selected ? 'below' : 'right'}
  />;
}

function LockedStageSide() {
  return <SidePanel eyebrow="LOCKED" title="赛事已锁定">
    <p className="side-hint">赛事处于只读模式。比分录入、模拟、撤销、历史修改和赛制配置均已停用；对阵图和全部历史仍可查看。</p>
    <div className="locked-side-note"><strong>只读</strong><span>本批不提供普通解锁入口。如需更正已锁定赛事，必须先由存档恢复流程处理。</span></div>
  </SidePanel>;
}

function SwissStage({ event, swissStore }: { event: SwissEvent; swissStore: MultiStageController }) {
  const view = useMemo(() => replaySwissEvent(event), [event]);
  const four = view.event.swiss.rules.qualifiersCount === 4;
  const title = four ? '四强' : '八强';
  const playoffsConfigured = 'tournament' in view.event.playoffs;
  const swissDone = view.event.swiss.status === 'completed';
  const [tab, setTab] = useState<'swiss' | 'playoffs'>(swissDone && playoffsConfigured ? 'playoffs' : 'swiss');
  const [swissSelected, setSwissSelected] = useState<SwissSelection | null>(null);
  const [playoffSelected, setPlayoffSelected] = useState<string | null>(null);
  const locked = event.lockedAt !== undefined;
  const focusSide = focusSideOnNarrow();
  const switchStage = (next: 'swiss' | 'playoffs') => {
    setTab(next);
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  };
  const current = view.event.swiss.rounds.at(-1);
  const playoffTournament = 'tournament' in view.event.playoffs ? view.event.playoffs.tournament : undefined;
  const playoffCompleted = playoffTournament?.matches.filter(match => match.status === 'completed').length ?? 0;
  return <>
    {!event.standalone && <div className="stage-switchbar" role="tablist" aria-label="赛事阶段">
      <button type="button" role="tab" aria-selected={tab === 'swiss'} className={`stage-tab ${tab === 'swiss' ? 'is-active' : ''}`} onClick={() => switchStage('swiss')}>
        <strong>瑞士轮</strong><span>{swissDone ? '已完成' : current ? `第 ${current.number} / ${view.event.swiss.rules.maxRounds} 轮` : '待配置首轮'}</span>
      </button>
      <button type="button" role="tab" aria-selected={tab === 'playoffs'} className={`stage-tab ${tab === 'playoffs' ? 'is-active' : ''}`} disabled={!swissDone} title={swissDone ? undefined : '瑞士轮结束后开放'} onClick={() => switchStage('playoffs')}>
        <strong>{title}淘汰赛</strong><span>{!swissDone ? '瑞士轮结束后开放' : playoffTournament ? `${playoffCompleted} / ${playoffTournament.matches.length} 场` : '待配置'}</span>
      </button>
      <span className="stage-switch-note">切换只改变界面，不会修改比赛数据。</span>
    </div>}
    {event.standalone || tab === 'swiss' ? <StageShell
      main={<SwissStageBoard source={event} view={view} store={swissStore} selected={swissSelected} onSelect={value => { setSwissSelected(value); if (value) focusSide(); }} />}
      side={locked ? <LockedStageSide /> : swissSelected ? <SwissMatchDetail source={event} view={view} roundNumber={swissSelected.round} matchId={swissSelected.matchId} store={swissStore} onClose={() => setSwissSelected(null)} /> : <SwissStageSide source={event} view={view} store={swissStore} />}
    /> : <StageShell
      main={<PlayoffStage source={event} view={view} store={swissStore} locked={locked} selectedId={playoffSelected ?? undefined} onSelect={id => { setPlayoffSelected(id); focusSide(); }} />}
      side={locked ? <LockedStageSide /> : playoffSelected && playoffTournament ? <PlayoffMatchDetail source={event} tournament={playoffTournament} matchId={playoffSelected} store={swissStore} onClose={() => setPlayoffSelected(null)} /> : <PlayoffStageSide source={event} view={view} store={swissStore} />}
      sidePosition={playoffTournament?.template.stages.some(stage => stage.id === 'losers') && !playoffSelected ? 'below' : 'right'}
    />}
  </>;
}
