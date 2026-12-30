import {formatName} from './formatName';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Tournament, TournamentEntry } from '../domain/models';
import type { SwissEvent, SwissEventAction } from '../domain/swissEvent';
import { replaySwissEvent } from '../application/swissActions';
import { calculateSwissStandings } from '../core/swiss/standings';
import { TournamentStats } from '../components/TournamentStats';
import { SeriesHistory } from '../components/SeriesConsole';
import { ProgressBar, StatusPill } from '../components/stage/StagePanel';

export function EventDataTab({ family, tournament, event }: { family: 'legacy' | 'swiss'; tournament?: Tournament; event?: SwissEvent }) {
  if (family === 'legacy' && tournament) return <LegacyData tournament={tournament} />;
  if (event) return <SwissData event={event} />;
  return <div className="stage-empty"><strong>赛事不存在</strong><p>请返回“我的赛事”重新选择。</p></div>;
}

function LegacyData({ tournament }: { tournament: Tournament }) {
  const completed = tournament.matches.filter(match => match.status === 'completed').length;
  return <div className="data-layout">
    <div className="data-main">
      <section className="panel-card">
        <header><div><p className="panel-eyebrow">DATA</p><h2>整体战绩</h2></div><StatusPill tone={completed === tournament.matches.length ? 'complete' : completed ? 'active' : 'idle'}>{completed} / {tournament.matches.length} 场</StatusPill></header>
        <TournamentStats tournament={tournament} />
      </section>
      <section className="panel-card">
        <header><h2>参赛队伍快照</h2><span className="panel-note">历史值，不使用当前档案补全</span></header>
        <EntrySnapshotTable entries={tournament.entries} />
      </section>
      <section className="panel-card">
        <header><h2>逐局计分与裁定历史</h2><span className="panel-note">{tournament.history.length} 条修订</span></header>
        {tournament.history.length ? (tournament.seriesConfig ? <DetailsWrapper label="展开计分与裁定历史"><SeriesHistory tournament={tournament} /></DetailsWrapper> : <div className="series-history">{tournament.history.slice().reverse().map((revision, index) => <p key={`${revision.replacement.id}:${index}`}><strong>{revision.matchId}</strong> · {revision.replacement.origin === 'simulation' ? '模拟' : '人工操作'} · {revision.previous ? '修改' : '首次录入'} {String(revision.replacement.payload.left)} : {String(revision.replacement.payload.right)}{revision.clearedResults.length ? ` · 重置 ${revision.clearedResults.map(result => result.matchId).join('、')}` : ''}<small> {new Date(revision.recordedAt).toLocaleString('zh-CN')}</small></p>)}</div>) : <p className="empty-line">还没有比赛结果。进入赛事阶段录入第一场比赛。</p>}
      </section>
    </div>
    <aside className="data-side">
      <section className="panel-card"><header><h2>赛事信息</h2></header><dl className="summary-list"><div><dt>赛制</dt><dd>{formatName(tournament.template.name)}</dd></div><div><dt>参赛队伍</dt><dd>{tournament.entries.length} 支</dd></div><div><dt>比赛场次</dt><dd>{tournament.matches.length} 场</dd></div><div><dt>计分模式</dt><dd>{tournament.scoringMode === 'winner' ? 'BO赛制' : tournament.seriesConfig ? '逐局计分' : '整场比分'}</dd></div><div><dt>模拟记录</dt><dd>{tournament.simulation?.history.length ?? 0} 次</dd></div><div><dt>创建时间</dt><dd>{new Date(tournament.createdAt).toLocaleString('zh-CN')}</dd></div></dl></section>
      {tournament.simulation?.history.length ? <section className="panel-card"><header><h2>模拟操作</h2></header><div className="audit-list">{tournament.simulation.history.slice().reverse().slice(0, 12).map(item => <div key={item.id}><strong>{item.kind === 'undo' ? '撤销模拟' : item.kind === 'resimulate' ? '重新模拟' : '模拟比赛'}</strong><span>{item.scope === 'all' ? '整届赛事' : item.scope} · {item.affectedMatchIds.length} 场 · {new Date(item.at).toLocaleString('zh-CN')}</span></div>)}</div></section> : null}
    </aside>
  </div>;
}

function DetailsWrapper({ label, children }: { label: string; children: ReactNode }) {
  return <details className="data-details"><summary>{label}</summary>{children}</details>;
}

function SwissData({ event }: { event: SwissEvent }) {
  const view = useMemo(() => replaySwissEvent(event), [event]);
  const stage = view.event.swiss;
  const rows = calculateSwissStandings(stage.entries, stage.rounds, stage.rules);
  const [filter, setFilter] = useState<'all' | 'qualified' | 'active' | 'eliminated'>('all');
  const name = (id: string) => event.entries.find(entry => entry.id === id)?.displayName ?? id;
  const playoff = 'tournament' in view.event.playoffs ? view.event.playoffs.tournament : undefined;
  const completed = stage.rounds.flatMap(round => round.matches).filter(match => match.result?.decision.status === 'decided').length;
  return <div className="data-layout">
    <div className="data-main">
      <section className="panel-card">
        <header><div><p className="panel-eyebrow">DATA</p><h2>瑞士轮战绩</h2></div><StatusPill tone={stage.status === 'completed' ? 'complete' : stage.status === 'active' ? 'active' : 'idle'}>{completed} 场已完成</StatusPill></header>
        <ProgressBar label="瑞士轮进度" value={completed} total={stage.rounds.reduce((sum, round) => sum + round.matches.length, 0)} />
        <div className="table-toolbar"><label className="field">显示队伍<select aria-label="战绩状态筛选" value={filter} onChange={change => setFilter(change.target.value as typeof filter)}><option value="all">全部队伍</option><option value="qualified">已晋级</option><option value="active">比赛中</option><option value="eliminated">已淘汰</option></select></label></div>
        <div className="swiss-table-scroll" role="region" aria-label="瑞士轮战绩表，可横向滚动" tabIndex={0}><table className="swiss-table"><thead><tr><th scope="col">队伍</th><th scope="col">大场胜</th><th scope="col">大场负</th><th scope="col">状态</th><th scope="col">已进行轮次</th></tr></thead><tbody>{rows.filter(row => filter === 'all' || row.status === filter).map(row => <tr key={row.entryId}><th scope="row">{name(row.entryId)}</th><td>{row.wins}</td><td>{row.losses}</td><td><span className={`swiss-status-${row.status}`}>{({ active: '比赛中', qualified: '已晋级', eliminated: '已淘汰' })[row.status]}</span></td><td>{row.wins + row.losses}</td></tr>)}</tbody></table></div>
        {!rows.some(row => filter === 'all' || row.status === filter) && <p className="empty-line">当前没有符合此状态的队伍。</p>}
      </section>
      <section className="panel-card">
        <header><h2>参赛队伍快照</h2><span className="panel-note">历史值，不使用当前档案补全</span></header>
        <EntrySnapshotTable entries={event.entries} />
      </section>
      <section className="panel-card">
        <header><h2>轮次进度</h2><span className="panel-note">共 {stage.rounds.length} 轮已生成</span></header>
        <div className="round-table">{stage.rounds.map(round => {
          const decided = round.matches.filter(match => match.result?.decision.status === 'decided').length;
          return <div key={round.number}><span>第 {round.number} 轮</span><div><ProgressBar label={`第${round.number}轮`} value={decided} total={round.matches.length} /></div><em>{({ paired: '待开始', 'in-progress': '进行中', completed: '已完成', sealed: '已封存' })[round.status]}</em></div>;
        })}{!stage.rounds.length && <p className="empty-line">尚未生成对阵。</p>}</div>
      </section>
      <section className="panel-card">
        <header><h2>抽签记录</h2><span className="panel-note">{stage.drawHistory.length} 次</span></header>
        {stage.drawHistory.length ? <div className="audit-list">{stage.drawHistory.slice().reverse().map(record => <div key={record.id}><strong>第 {record.roundNumber} 轮 · {record.method === 'manual' ? '人工配置' : '完整匹配抽签'}{record.replacesDrawId ? ' · 重抽' : ''}</strong><span>{record.pairings.map(pair => `${name(pair.entryIds[0])} vs ${name(pair.entryIds[1])}`).join('；')}</span><em>{new Date(record.createdAt).toLocaleString('zh-CN')}</em></div>)}</div> : <p className="empty-line">尚无已确认抽签。</p>}
      </section>
      {playoff && <section className="panel-card">
        <header><h2>淘汰赛数据</h2><span className="panel-note">{formatName(playoff.template.name)}</span></header>
        <TournamentStats tournament={playoff} />
        <DetailsWrapper label="逐局计分与裁定历史"><SeriesHistory tournament={playoff} /></DetailsWrapper>
      </section>}
    </div>
    <aside className="data-side">
      <section className="panel-card"><header><h2>瑞士轮信息</h2></header><dl className="summary-list"><div><dt>规模</dt><dd>{stage.rules.entrantCount} 支队伍</dd></div><div><dt>规则</dt><dd>{stage.rules.winsToQualify} 胜晋级 · {stage.rules.lossesToEliminate} 负淘汰</dd></div><div><dt>轮次上限</dt><dd>{stage.rules.maxRounds} 轮</dd></div><div><dt>晋级名额</dt><dd>{stage.rules.qualifiersCount} 支</dd></div><div><dt>BO</dt><dd>普通轮 {event.swissBo?.normal ?? event.seriesConfig.defaultBestOf} · 决定轮 {event.swissBo?.decisive ?? event.seriesConfig.defaultBestOf}</dd></div><div><dt>计分</dt><dd>BO赛制</dd></div></dl></section>
      <section className="panel-card"><header><h2>晋级 / 淘汰</h2></header><div className="summary-stats"><div><span>已晋级</span><strong className="tone-win">{rows.filter(row => row.status === 'qualified').length}</strong></div><div><span>已淘汰</span><strong className="tone-loss">{rows.filter(row => row.status === 'eliminated').length}</strong></div><div><span>比赛中</span><strong>{rows.filter(row => row.status === 'active').length}</strong></div></div></section>
      <section className="panel-card"><header><h2>操作记录</h2><span className="panel-note">最近 20 条</span></header><div className="audit-list">{event.actions.slice(-20).reverse().map((action, index) => <div key={`${action.type}:${index}`}><strong>{actionLabel(action)}</strong><span>{actionTime(action)}</span></div>)}</div></section>
    </aside>
  </div>;
}

function actionLabel(action: SwissEventAction): string {
  return ({
    'manual-draw': '人工确认对阵', 'history-change': '修改历史并重算', 'history-change-undo': '撤销历史重算',
    'simulation-batch': '批量模拟', 'simulation-batch-undo': '撤销批量模拟', 'simulation-configure': '修改模拟设置',
    draft: '保存首轮草稿', draw: '确认抽签', series: '录入比赛结果', simulation: '单场模拟',
    'playoff-confirm': '确认淘汰赛', 'playoff-configure': '调整淘汰赛 BO', 'playoff-series': '淘汰赛比分', 'playoff-simulation': '淘汰赛模拟',
  } as Record<string, string>)[action.type] ?? action.type;
}
function actionTime(action: SwissEventAction): string {
  if ('at' in action && typeof action.at === 'string') return new Date(action.at).toLocaleString('zh-CN');
  if ('proposal' in action && action.proposal?.createdAt) return new Date(action.proposal.createdAt).toLocaleString('zh-CN');
  if ('operation' in action && action.operation?.at) return new Date(action.operation.at).toLocaleString('zh-CN');
  return '';
}

/** Snapshot-only table: never falls back to a current participant profile. */
function EntrySnapshotTable({ entries }: { entries: TournamentEntry[] }) {
  return <div className="table-scroll"><table className="snapshot-table" aria-label="参赛队伍历史快照"><thead><tr><th scope="col">种子</th><th scope="col">战队名称</th><th scope="col">赛区</th><th scope="col">队标</th><th scope="col">参赛身份</th></tr></thead><tbody>
    {entries.slice().sort((left, right) => left.seed - right.seed).map(entry => <tr key={entry.id}>
      <td>{entry.seed}</td>
      <td>{entry.displayName}</td>
      <td>{entry.regionName ?? '未记录'}</td>
      <td>{entry.avatarUrl ? <img className="snapshot-avatar" src={entry.avatarUrl} alt={`${entry.displayName} 队标快照`} /> : '未记录'}</td>
      <td><code title={entry.participantId}>{entry.participantId.slice(0, 8)}…</code></td>
    </tr>)}
  </tbody></table></div>;
}
