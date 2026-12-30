import {formatName} from './formatName';
import { SwissQualifiers } from '../components/SwissQualifiers';
import { useMemo } from 'react';
import type { Tournament } from '../domain/models';
import type { SwissEvent } from '../domain/swissEvent';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import { swissFinished, swissFormat } from '../application/swissStage';
import { replaySwissEvent } from '../application/swissActions';
import { champion } from '../core/engine';
import { finalMatch, championshipResult } from '../components/championshipResult';
import { EventPodium, ProgressBar, StatusPill } from '../components/stage/StagePanel';

interface RecentResult { key: string; label: string; left: string; right: string; leftScore: string; rightScore: string; winner: 'left' | 'right' | 'none'; at: string; order: number }
interface StageProgress { key: string; label: string; done: number; total: number }

export function EventOverviewTab({ family, tournament, event, store, onStage, onRegions, onData, onSettings }: {
  family: 'legacy' | 'swiss'; tournament?: Tournament; event?: SwissEvent; store: WorkspaceController;
  onStage: () => void; onRegions: () => void; onData: () => void; onSettings: () => void;
}) {
  const view = useMemo(() => event ? replaySwissEvent(event) : null, [event]);
  const data = family === 'legacy' && tournament ? legacyOverview(tournament) : event && view ? swissOverview(event, view) : null;
  if (!data) return <div className="stage-empty"><strong>赛事不存在</strong><p>请返回“我的赛事”重新选择。</p></div>;
  const locked = family === 'legacy' ? !!tournament!.lockedAt : !!event!.lockedAt;
  const regionId = family === 'legacy' ? tournament!.regionId : event!.regionId;
  const region = regionId ? (store.state.regions ?? []).find(item => item.id === regionId) : undefined;
  const regions = region ? [region] : [];
  const regionMemberCount = region ? store.state.participants.filter(person => person.regionId === region.id).length : 0;
  return <div className="overview-layout">
    <div className="overview-main">
      <section className="panel-card stage-overview-card">
        <header><div><p className="panel-eyebrow">NEXT ACTION</p><h2>{data.headline}</h2></div><StatusPill tone={data.status === '已完成' ? 'complete' : data.status === '进行中' ? 'active' : 'idle'}>{data.status}</StatusPill></header>
        <p>{data.description}</p>
        {locked && <p className="locked-inline-note" role="status"><strong>已锁定 · 只读：</strong>比分、模拟、撤销、赛制、参赛名单和历史均不可修改。</p>}
        <div className="cta-row"><button type="button" className="wb-button primary" onClick={onStage}>{locked ? '只读查看赛事阶段' : '进入赛事阶段'} →</button><button type="button" className="wb-button" onClick={onData}>查看赛事数据</button></div>
      </section>
      {event?.standalone && view && <SwissQualifiers stage={view.event.swiss}/>}
      {data.winner && <EventPodium winner={data.winner} runnerUp={data.runnerUp} score={data.finalScore} />}
      <section className="panel-card">
        <header><h2>阶段进度</h2><span className="panel-note">只读概览</span></header>
        <div className="stage-progress-list">{data.progress.length ? data.progress.map(item => <div key={item.key}><span>{item.label}</span><div className="mini-progress"><ProgressBar label={item.label} value={item.done} total={item.total} /></div><strong>{item.done} / {item.total}</strong></div>) : <p className="empty-line">尚未生成对阵。</p>}</div>
      </section>
      <section className="panel-card">
        <header><h2>最近比赛</h2><button type="button" className="link-button" onClick={onData}>查看全部 →</button></header>
        {data.recent.length ? <div className="recent-list">{data.recent.map(result => <div className="recent-row" key={result.key}>
          <span className="recent-stage">{result.label}</span>
          <span className={`recent-team ${result.winner === 'left' ? 'is-win' : ''}`}>{result.left}</span>
          <b className={result.winner === 'none' ? 'is-pending' : ''}>{result.leftScore} : {result.rightScore}</b>
          <span className={`recent-team is-right ${result.winner === 'right' ? 'is-win' : ''}`}>{result.right}</span>
          <em>{new Date(result.at).toLocaleString('zh-CN')}</em>
        </div>)}</div> : <p className="empty-line">还没有已保存的比赛结果。</p>}
      </section>
    </div>
    <aside className="overview-side">
      <section className="panel-card">
        <header><h2>赛事信息</h2></header>
        <dl className="summary-list">{data.info.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
      </section>
      <section className="panel-card">
        <header><h2>赛区 <span className="panel-count">{regions.length}</span></h2><button type="button" className="link-button" onClick={onRegions}>管理 →</button></header>
        {regions.length ? <div className="region-mini-list">{regions.map(item => <div key={item.id}><strong>{item.name}</strong><span>{regionMemberCount} 支队伍</span></div>)}</div> : <p className="empty-line">该赛事目前为独立赛事，未指定赛区。</p>}
        <button type="button" className="wb-button ghost full" onClick={onRegions}>查看全部赛区</button>
      </section>
      <section className="panel-card">
        <header><h2>快捷操作</h2></header>
        <div className="quick-actions"><button type="button" className="wb-button full" onClick={onStage}>{locked ? '只读查看赛事阶段' : '录入比分 / 模拟比赛'}</button><button type="button" className="wb-button full" onClick={onSettings}>{locked ? '查看锁定状态与设置' : '赛事与计分设置'}</button></div>
        <p className="panel-footnote">赛事数据会自动保存在本机浏览器；重要节点建议先到“存档管理”导出统一备份。</p>
      </section>
    </aside>
  </div>;
}

function legacyOverview(tournament: Tournament) {
  const final = finalMatch(tournament);
  const loserId = final?.result?.decision.status === 'decided' ? final.result.decision.loserEntryId : undefined;
  const second = loserId ? tournament.entries.find(entry => entry.id === loserId) : undefined;
  const winner = champion(tournament);
  const completed = tournament.matches.filter(match => match.status === 'completed').length;
  const started = tournament.matches.some(match => match.result);
  const progress = tournament.template.stages.flatMap(stage => stage.rounds.map(round => ({ key: `${stage.id}:${round.id}`, label: `${stage.name} · ${round.name}`, done: round.matchIds.filter(id => tournament.matches.find(match => match.id === id)?.status === 'completed').length, total: round.matchIds.length })));
  const recent: RecentResult[] = tournament.matches.map((match, order) => ({ match, order })).filter(item => item.match.result).sort((a, b) => Date.parse(b.match.result!.recordedAt) - Date.parse(a.match.result!.recordedAt) || b.order - a.order).slice(0, 6).map(({ match, order }) => {
    const result = match.result!;
    const decision = result.decision.status === 'decided' ? result.decision : null;
    return { key: match.id, order, label: `${match.id} · ${roundName(tournament, match.roundId)}`, left: nameOf(tournament, match.entryIds[0]), right: nameOf(tournament, match.entryIds[1]), leftScore: String(result.payload.left), rightScore: String(result.payload.right), winner: !decision ? 'none' : decision.winnerEntryId === match.entryIds[0] ? 'left' : 'right', at: result.recordedAt };
  });
  const status = winner ? '已完成' : started ? '进行中' : '未开始';
  return {
    headline: winner ? `赛事已完成 · 冠军 ${winner.displayName}` : completed ? `已进行 ${completed} / ${tournament.matches.length} 场` : '等待开始第一场比赛',
    description: winner ? '赛事的全部比赛已经结束。可回顾对阵与数据，或先在“存档管理”导出本届赛事备份。' : `当前赛制为 ${formatName(tournament.template.name)}。进入赛事阶段选择对阵图中的比赛即可录入比分、模拟和修改历史。`,
    status,
    winner: winner?.displayName,
    runnerUp: second?.displayName,
    finalScore: championshipResult(tournament),
    progress,
    recent,
    info: [
      { label: '赛制', value: formatName(tournament.template.name) },
      { label: '参赛队伍', value: `${tournament.entries.length} 支` },
      { label: '场次', value: `${completed} / ${tournament.matches.length} 完成` },
      { label: '计分', value: tournament.scoringMode === 'winner' ? 'BO赛制' : tournament.seriesConfig ? `逐局计分 · 默认 BO${tournament.seriesConfig.defaultBestOf}` : '整场比分' },
      { label: '创建时间', value: new Date(tournament.createdAt).toLocaleString('zh-CN') },
    ],
  };
}

function swissOverview(event: SwissEvent, view: ReturnType<typeof replaySwissEvent>) {
  const swiss = view.event.swiss;
  const playoffs = view.event.playoffs;
  const child = 'tournament' in playoffs ? playoffs.tournament : undefined;
  const four = swiss.rules.qualifiersCount === 4;
  const winner = child ? champion(child) : undefined;
  const final = child ? finalMatch(child) : undefined;
  const loserId = final?.result?.decision.status === 'decided' ? final.result.decision.loserEntryId : undefined;
  const second = child && loserId ? child.entries.find(entry => entry.id === loserId) : undefined;
  const current = swiss.rounds.at(-1);
  const progress: StageProgress[] = swiss.rounds.map(round => ({ key: `swiss:${round.number}`, label: `瑞士轮 · 第 ${round.number} 轮`, done: round.matches.filter(match => match.result?.decision.status === 'decided').length, total: round.matches.length }));
  if (child) child.template.stages.forEach(stage => stage.rounds.forEach(round => progress.push({ key: `${stage.id}:${round.id}`, label: `${four ? '四强' : '八强'} · ${round.name}`, done: round.matchIds.filter(id => child.matches.find(match => match.id === id)?.status === 'completed').length, total: round.matchIds.length })));
  const recent: RecentResult[] = [];
  let recentOrder = 0;
  swiss.rounds.forEach(round => round.matches.forEach(match => {
    if (!match.result) return;
    const decision = match.result.decision;
    recent.push({ key: match.matchId, order: recentOrder++, label: `瑞士轮 R${round.number}`, left: nameOfEvent(event, match.entryIds[0]), right: nameOfEvent(event, match.entryIds[1]), leftScore: String(match.result.payload.left), rightScore: String(match.result.payload.right), winner: decision.status === 'decided' ? decision.winnerEntryId === match.entryIds[0] ? 'left' : 'right' : 'none', at: match.result.recordedAt });
  }));
  child?.matches.forEach(match => {
    if (!match.result) return;
    const decision = match.result.decision;
    recent.push({ key: match.id, order: recentOrder++, label: `${four ? '四强' : '八强'} ${match.id}`, left: nameOf(child, match.entryIds[0]), right: nameOf(child, match.entryIds[1]), leftScore: String(match.result.payload.left), rightScore: String(match.result.payload.right), winner: decision.status === 'decided' ? decision.winnerEntryId === match.entryIds[0] ? 'left' : 'right' : 'none', at: match.result.recordedAt });
  });
  recent.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.order - a.order);
  const completed = progress.reduce((sum, item) => sum + item.done, 0);
  const total = progress.reduce((sum, item) => sum + item.total, 0);
  const qualified = event.standalone && swiss.status==='completed';
  const status = swissFinished(event,view.event) ? '已完成' : swiss.status === 'active' || child ? '进行中' : '未开始';
  return {
    headline: qualified ? '瑞士轮已结束 · '+swiss.rules.qualifiersCount+' 支队伍晋级' : winner ? `本届冠军 · ${winner.displayName}` : swiss.status === 'completed' ? (child ? `${four ? '四强' : '八强'}淘汰赛进行中` : `瑞士轮已完成 · 待配置${four ? '四强' : '八强'}`) : current ? `瑞士轮第 ${current.number} / ${swiss.rules.maxRounds} 轮` : '等待配置第一轮对阵',
    description: qualified ? '晋级名单已确定。可在赛事阶段回顾各轮对阵和比赛记录。' : winner ? '整届赛事已经结束。可回到概览查看冠军，或在赛事阶段回顾每一轮结果。' : swiss.status === 'completed' ? (child ? '淘汰赛已生成，进入赛事阶段选择比赛即可继续。' : '瑞士轮已经结束，进入赛事阶段完成淘汰赛配置。') : '瑞士轮采用同战绩配对，逐轮产生晋级与淘汰队伍。进入赛事阶段查看各轮对阵并录入比分。',
    status,
    winner: winner?.displayName,
    runnerUp: second?.displayName,
    finalScore: child ? championshipResult(child) : null,
    progress,
    recent: recent.slice(0, 6),
    info: [
      { label: '赛制', value: swissFormat(event) },
      { label: '参赛队伍', value: `${event.entries.length} 支` },
      { label: '晋级 / 淘汰', value: `${swiss.rules.qualifiersCount} 队晋级 · ${swiss.rules.winsToQualify} 胜 / ${swiss.rules.lossesToEliminate} 负` },
      { label: 'BO', value: `普通轮 BO${event.swissBo?.normal ?? event.seriesConfig.defaultBestOf} · 决定轮 BO${event.swissBo?.decisive ?? event.seriesConfig.defaultBestOf}` },
      { label: '当前进度', value: `${completed} / ${total} 场` },
      { label: '创建时间', value: new Date(event.createdAt).toLocaleString('zh-CN') },
    ],
  };
}

function roundName(tournament: Tournament, roundId: string) {
  return tournament.template.stages.flatMap(stage => stage.rounds).find(round => round.id === roundId)?.name ?? roundId;
}
function nameOf(tournament: Tournament, id: string | null) {
  return tournament.entries.find(entry => entry.id === id)?.displayName ?? '待定';
}
function nameOfEvent(event: SwissEvent, id: string | null) {
  return event.entries.find(entry => entry.id === id)?.displayName ?? '待定';
}
