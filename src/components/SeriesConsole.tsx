import { useRef, useState } from 'react';
import {useDraftFields} from './draftFields';
import type { Match, Tournament } from '../domain/models';
import type { WorkspaceController } from './ParticipantsPanel';
import { aggregateSeries } from '../core/scorekeeping/series';
import { resolveBestOf } from '../core/scorekeeping/config';
import { commitSeriesPreview, configureSeries, prepareSeriesChange, seriesPayload, type SeriesCommand } from '../application/seriesActions';
import { SeriesConfigEditor } from './SeriesConfigEditor';
import { Modal } from './Modal';
import type { Operation, ScoredGame } from '../core/scorekeeping/types';
import { gameDecision } from '../core/scorekeeping/adjudication';

export function SeriesSettings({ tournament, store }: { tournament: Tournament; store: WorkspaceController }) {
  const [config, setConfig] = useState(() => structuredClone(tournament.seriesConfig!));
  const baseline = useRef(JSON.stringify(tournament.seriesConfig));
  return <form className="settings-form" onSubmit={event => {
    event.preventDefault();
    store.update(state => ({ ...state, tournaments: state.tournaments.map(current => {
      if (current.id !== tournament.id) return current;
      if (JSON.stringify(current.seriesConfig) !== baseline.current) throw new Error('配置已变化，请重新打开设置。');
      return configureSeries(current, config);
    }) }), '计分配置已保存。');
  }}><SeriesConfigEditor config={config} onChange={setConfig} template={tournament.template} /><p className="form-help">已录入过局记录的比赛锁定生效 BO 和每局规则；未开赛比赛仍可调整。阶段由赛制模板定义，轮次不等于阶段。</p><button className="primary-button" disabled={store.blocked}>保存计分配置</button></form>;
}

type SeriesStore = Pick<WorkspaceController, 'blocked' | 'error' | 'reportError'> & { update?: WorkspaceController['update'] };
export type SeriesCommit = (command: SeriesCommand, operation: Operation, baseline: string) => boolean | Promise<boolean>;

export function SeriesForm({ tournament, match, store, onCommit, label }: { tournament: Tournament; match: Match; store: SeriesStore; onCommit?: SeriesCommit; label?: string }) {
  const [selected, setSelected] = useState('new');
  const games = match.result ? seriesPayload(match.result).games : [];
  const bestOf = resolveBestOf(tournament.seriesConfig!, tournament.template, match.id);
  const summary = match.entryIds[0] && match.entryIds[1] ? aggregateSeries(match.id, [match.entryIds[0], match.entryIds[1]], bestOf, games) : null;
  const game = selected === 'new' ? undefined : games[Number(selected) - 1];
  return <div className="score-form" data-draft-context={tournament.name+" · "+match.id+" · "+selected}><p className="form-help">BO赛制</p><h2>{label ?? match.id} · BO{bestOf} · 先赢 {Math.floor(bestOf / 2) + 1} 局</h2>
    <div className="series-scoreboard" aria-label="双方当前局胜">{match.entryIds.map((id, side) => <div key={side} className={summary?.status === 'completed' && match.result?.decision.status === 'decided' && match.result.decision.winnerEntryId === id ? 'scoreboard-side scoreboard-winner' : 'scoreboard-side'}><span>{side === 0 ? '左方' : '右方'}</span><strong>{tournament.entries.find(e => e.id === id)?.displayName ?? '等待对手'}</strong><b>{summary?.wins[side] ?? 0}</b></div>)}</div>
    <p className="series-status">当前局胜 {summary?.wins.join(' : ') ?? '0 : 0'} · {summary?.status === 'completed' ? '已完成' : summary?.status === 'pending' ? '待裁定，不晋级' : '未完成，不晋级'}</p>
    {match.status === 'blocked' ? <p className="notice">{match.entryIds.every(Boolean) ? '请按执行顺序先完成前序比赛。' : '等待前序比赛确定双方。'}</p> : <>
      <label className="field">选择局<select aria-label="选择局" value={selected} onChange={event => setSelected(event.target.value)}><option value="new">新增下一局{summary?.nextGameIndex === null ? '（当前不可追加）' : ` · 第 ${summary?.nextGameIndex} 局`}</option>{games.map(item => <option key={item.input.id} value={item.input.index}>第 {item.input.index} 局 · {gameCaption(item, id => tournament.entries.find(entry => entry.id === id)?.displayName ?? id)}</option>)}</select></label>
      <GameEditor key={selected} tournament={tournament} match={match} store={store} onCommit={onCommit} game={game} canAppend={summary?.nextGameIndex !== null} />
    </>}
  </div>;
}

function GameEditor({ tournament, match, store, onCommit, game, canAppend }: { tournament: Tournament; match: Match; store: SeriesStore; onCommit?: SeriesCommit; game?: ScoredGame; canAppend: boolean }) {
  const [actor, setActor] = useState('本机操作人');
  const [reason, setReason] = useState(!game ? '录入小局胜者' : '');
  const [preview, setPreview] = useState<ReturnType<typeof prepareSeriesChange> | null>(null);
  const baseline = useRef('');
  const saving = useRef(false);
  const proposedCommand = useRef<{ command: SeriesCommand; operation: Operation } | null>(null);
  const name = (id: string | null) => tournament.entries.find(entry => entry.id === id)?.displayName ?? '等待对手';
  const propose = (command: SeriesCommand) => {
    try {
      const operation = { actor, reason, at: new Date().toISOString() };
      const change = prepareSeriesChange(tournament, match.id, command, operation);
      proposedCommand.current = { command, operation };
      baseline.current = JSON.stringify(tournament); saving.current = false;
      store.reportError(''); setPreview(change);
    } catch (error) { store.reportError(error instanceof Error ? error.message : '操作无效。'); }
  };
  const draft=useDraftFields(JSON.stringify(['BO',tournament.id,match.id,match.entryIds,match.result?.revision,game?.input.index]),
    {actor,reason},v=>{
      setActor(v.actor!);setReason(v.reason!);setPreview(null);
    });
  const proposedResult = preview?.next.matches.find(item => item.id === match.id)?.result;
  const proposedGame = proposedResult ? seriesPayload(proposedResult).games[game ? game.input.index - 1 : seriesPayload(proposedResult).games.length - 1] : undefined;
  return <>
    <form {...draft} onSubmit={event => event.preventDefault()}>
      <label className="field">操作人<input aria-label="操作人" required value={actor} onChange={event => setActor(event.target.value)} /></label>
      <label className="field">操作理由（所有修改和裁定均记录）<input aria-label="操作理由" required value={reason} onChange={event => setReason(event.target.value)} /></label>
      <div className="dialog-actions">{match.entryIds.map(id => <button key={id} type="button" className="primary-button" disabled={store.blocked || (!game && !canAppend)} onClick={() => propose(game ? { kind: 'select-winner', index: game.input.index, expectedRevision: game.revision, winnerEntryId: id! } : { kind: 'record-winner', winnerEntryId: id!, expectedMatchRevision: match.result?.revision ?? 0 })}>{name(id)} 本局获胜</button>)}{game && gameDecision(game).status === 'decided' && <button type="button" className="secondary-button" disabled={store.blocked} onClick={() => propose({ kind: 'select-winner', index: game.input.index, expectedRevision: game.revision, winnerEntryId: null })}>预览撤销小局胜者</button>}</div>
    </form>
    {preview && proposedResult && <Modal title="确认逐局计分变更" onCancel={() => setPreview(null)}>
      {proposedGame && <p>第 {proposedGame.input.index} 局：{gameCaption(proposedGame, id => name(id))}</p>}
      <p>新局胜：{String(proposedResult.payload.left)} : {String(proposedResult.payload.right)}。{proposedResult.decision.status === 'decided' ? `胜者：${name(proposedResult.decision.winnerEntryId)}` : proposedResult.decision.reason}</p>
      <p>本场将移出后续局：{preview.removedGames.map(item => `第${item.input.index}局`).join('、') || '无'}。</p>
      <p>需重新计算后续比赛：{preview.invalidatedMatchIds.join('、') || '无'}。</p>
      <p>将清除后续已录记录：{tournament.matches.filter(item => preview.invalidatedMatchIds.includes(item.id) && item.result).map(item => item.id).join('、') || '无'}。原比分、局记录及裁定历史保留在修订记录中。</p>
      {store.error && <p role="alert">{store.error}</p>}
      <div className="dialog-actions"><button className="secondary-button" onClick={() => setPreview(null)}>取消</button><button className="primary-button" disabled={store.blocked} onClick={async () => {
        if (saving.current) return; saving.current = true;
        const saved = onCommit && proposedCommand.current
          ? await onCommit(proposedCommand.current.command, proposedCommand.current.operation, baseline.current)
          : await store.update?.(state => ({ ...state, tournaments: state.tournaments.map(current => current.id === tournament.id ? commitSeriesPreview(current, baseline.current, preview.next) : current) }), '局记录、裁定历史与晋级已保存。');
        if (saved) setPreview(null);
        else saving.current = false;
      }}>确认保存</button></div>
    </Modal>}
  </>;
}

export function SeriesHistory({ tournament }: { tournament: Tournament }) {
  const name = (id: string) => tournament.entries.find(entry => entry.id === id)?.displayName ?? id;
  const describe = (games: ScoredGame[]) => games.map(game => <div key={game.input.id}><strong>第 {game.input.index} 局 · {gameCaption(game, name)}</strong>{game.history.map(event => <p key={event.id}>{({ record: '录入', rescore: '改分', adjudicate: '人工裁定', revoke: '撤销裁定', 'select-winner': '选择胜者', 'clear-winner': '撤销小局胜者' })[event.action]} · {event.origin === 'simulation' ? (event.actor === '等级实力模拟' ? '等级实力模拟' : event.actor === '数值实力模拟' ? '数值实力模拟' : '随机模拟') : '人工操作'} · {event.actor} · {event.reason}{event.after.input.mode === 'winner' && event.after.input.winnerEntryId ? ` · 胜者：${name(event.after.input.winnerEntryId)}` : ''}{event.after.adjudication ? ` · 胜者：${name(event.after.adjudication.winnerEntryId)}` : ''} · {new Date(event.at).toLocaleString('zh-CN')}</p>)}</div>);
  return <section className="info-panel series-history"><h3>逐局计分与裁定历史</h3>{tournament.history.slice().reverse().map(change => <details key={change.replacement.id}><summary>{change.matchId} · 第 {change.replacement.revision} 版 · {new Date(change.recordedAt).toLocaleString('zh-CN')}</summary>{describe(seriesPayload(change.replacement).games)}{change.previous && <details><summary>修改前的完整局记录</summary>{describe(seriesPayload(change.previous).games)}</details>}{change.clearedResults.map(result => <details key={result.id}><summary>已清除 {result.matchId} 的历史记录</summary>{describe(seriesPayload(result).games)}</details>)}</details>)}{!tournament.history.length && <p>尚无记录。</p>}</section>;
}

function gameCaption(game: ScoredGame, name: (id: string) => string): string {
  if (game.input.mode !== 'winner') return game.input.scores.map(side => side.join(' / ')).join(' 对 ');
  const decision = gameDecision(game);
  return decision.status === 'decided' ? '胜者：' + name(decision.winnerEntryId) : '待裁定';
}
