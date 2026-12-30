import type { Pair, Tournament, TournamentTemplate } from '../domain/models';
import { createTournament, rebuildTournament } from '../core/engine';
import { integerScoreRef } from '../core/scoring';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { validateBestOf } from '../core/scorekeeping/series';
import { validateSimulationConfig } from '../core/strength';
import { prepareScore } from '../application/actions';
import { prepareSeriesChange } from '../application/seriesActions';
import { simulateStageMatch, simulateNextGame, undoLastSimulatedGame } from '../application/simulation';
import { configureSimulation } from '../application/strengthSettings';
import { drawRandom } from '../application/playoffDraw';
import { roundRobinSchedule } from './schedule';
import type { GroupAction, GroupStage, GroupStageView } from './model';

function text(value: unknown) { if (typeof value !== 'string' || !value.trim()) throw new Error('小组阶段文本不能为空。'); }
function time(value: unknown) { text(value); if (!Number.isFinite(Date.parse(value as string))) throw new Error('小组阶段时间无效。'); }
function exact(value: unknown, required: string, optional = ''): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('小组阶段对象无效。');
  const keys = required.split(' ').filter(Boolean), allowed = [...keys, ...optional.split(' ')];
  if (keys.some(k => !Object.hasOwn(value, k)) || Object.keys(value).some(k => !allowed.includes(k))) throw new Error('小组阶段缺少字段或包含未知字段。');
}
function validateAction(action: GroupAction) {
  const fields = { 'undo-game': 'matchId at', score: 'matchId scores at actor reason', series: 'matchId command operation', simulate: 'matchId seed at', 'simulate-next': 'matchId seed at', 'configure-simulation': 'config at', undo: 'targetAction at actor reason' };
  if (!action || !Object.hasOwn(fields, action.type)) throw new Error('未知小组阶段操作。');
  exact(action, 'type ' + fields[action.type]);
  if ('matchId' in action) text(action.matchId);
  if (action.type === 'series') {
    exact(action.operation, 'actor reason at', 'origin'); text(action.operation.actor); text(action.operation.reason); time(action.operation.at);
    if (action.operation.origin !== undefined && action.operation.origin !== 'manual') throw new Error('人工操作来源无效。');
    const commandFields = { 'record-winner': 'winnerEntryId expectedMatchRevision', 'select-winner': 'index expectedRevision winnerEntryId', record: 'scores', rescore: 'index expectedRevision scores', adjudicate: 'index expectedRevision winnerEntryId', revoke: 'index expectedRevision' };
    if (!action.command || !Object.hasOwn(commandFields, action.command.kind)) throw new Error('未知小局操作。');
    exact(action.command, 'kind ' + commandFields[action.command.kind]);
  } else { time(action.at); }
  if (action.type === 'score' || action.type === 'undo') { text(action.actor); text(action.reason); }
  if (action.type === 'score' && (!Array.isArray(action.scores) || action.scores.length !== 2 || action.scores.some(s => !Number.isSafeInteger(s) || s < 0))) throw new Error('比分必须为非负安全整数。');
}

interface GroupProjection extends GroupStageView {
  previous?: { index: number; before: Tournament; matchId: string };
}
/** Strict schema + semantic replay. A verified runtime prefix can be extended once. */
function projectGroupStage(stage: GroupStage, prefix?: GroupProjection): GroupProjection {
  exact(stage, 'kind version dataOrigin id parentEventId name createdAt entries groups scoring simulationConfig actions', 'lockedAt format priority cutoffOnly');
  if (stage.kind !== 'round-robin-stage' || stage.version !== 1 || !['registered', 'demo'].includes(stage.dataOrigin)) throw new Error('不支持的小组阶段版本或数据来源。');
  [stage.id, stage.parentEventId, stage.name].forEach(text); time(stage.createdAt); if (stage.lockedAt !== undefined) time(stage.lockedAt);
  if (!Array.isArray(stage.entries) || !Array.isArray(stage.groups) || !Array.isArray(stage.actions)) throw new Error('小组阶段列表无效。');
  stage.entries.forEach(entry => {
    exact(entry, 'id participantId displayName seed', 'regionId regionName avatarUrl regionSeed');
    [entry.id, entry.participantId, entry.displayName].forEach(text);
    if (entry.regionId !== undefined) { text(entry.regionId); text(entry.regionName); }
    if (entry.regionName !== undefined && entry.regionId === undefined) throw new Error('赛区快照缺少编号。');
    if (entry.avatarUrl !== undefined) text(entry.avatarUrl);
    if (entry.regionSeed !== undefined && (!Number.isSafeInteger(entry.regionSeed) || entry.regionSeed < 1 || !entry.regionId)) throw new Error('赛区种子快照无效。');
  });
  stage.groups.forEach(g => { exact(g, 'id entryIds'); text(g.id); if (!Array.isArray(g.entryIds)) throw new Error('小组报名无效。'); g.entryIds.forEach(text); });
  const ids = stage.entries.map(e => e.id), assigned = stage.groups.flatMap(g => g.entryIds);
  if (assigned.length !== ids.length || assigned.some(id => !ids.includes(id))) throw new Error('小组报名与参赛快照不一致。');
  const { fixtures, rounds } = roundRobinSchedule(stage.groups,stage.format);
  if(stage.format!==undefined&&!['gsl','double'].includes(stage.format)||stage.priority!==undefined&&(!/^[WDH]{3}$/.test(stage.priority)||new Set(stage.priority).size!==3)||stage.cutoffOnly!==undefined&&typeof stage.cutoffOnly!=='boolean')throw Error('分组规则无效');
  if (stage.scoring?.mode === 'score') { exact(stage.scoring, 'mode draws'); if (stage.scoring.draws !== 'allowed') throw new Error('小组分数模式必须显式允许平局。'); }
  else if (stage.scoring?.mode === 'bo') { exact(stage.scoring, 'mode bestOf'); validateBestOf(stage.scoring.bestOf); }
  else throw new Error('小组计分模式无效。');
  validateSimulationConfig(stage.simulationConfig, ids);
  const template: TournamentTemplate = {
    id: 'internal-round-robin-stage', version: 1, name: '内部单循环阶段', entrantCount: ids.length,
    stages: stage.groups.map(g => ({ id: g.id, name: g.id + '组', format: { id: 'independent-matches', version: 1, config: {} }, rounds: Array.from({ length: rounds[g.id]! }, (_, i) => ({ id: g.id + ':round:' + (i + 1), name: '第' + (i + 1) + '轮', matchIds: fixtures.filter(m => m.groupId === g.id && m.round === i + 1).map(m => m.id) })) })),
    matches: fixtures.map(m => ({ id: m.id, roundId: m.groupId + ':round:' + m.round, sources: m.entryIds.map(id => ({ kind: 'seed' as const, seed: stage.entries.find(e => e.id === id)!.seed })) as unknown as TournamentTemplate['matches'][number]['sources'] })),
  };
  if(stage.format==='gsl'){
    template.name='GSL 小组赛';
    for(const g of stage.groups){
      const ref=(match:number,outcome:'winner'|'loser')=>({kind:'match-result' as const,matchId:g.id+'-'+match,outcome});
      const match=(n:number)=>template.matches.find(m=>m.id===g.id+'-'+n)!;
      match(3).sources=[ref(1,'winner'),ref(2,'winner')];
      match(4).sources=[ref(1,'loser'),ref(2,'loser')];
      match(5).sources=[ref(3,'loser'),ref(4,'winner')];
    }
  }
  let tournament: Tournament;
  if (prefix) tournament = prefix.tournament;
  else {
    tournament = createTournament(stage.id, stage.name, stage.entries, integerScoreRef, stage.createdAt, template);
    if (stage.scoring.mode === 'bo') { tournament.scoringMode = 'winner'; tournament.seriesConfig = { ...structuredClone(defaultSeriesConfig), defaultBestOf: stage.scoring.bestOf }; }
    tournament = configureSimulation(tournament, stage.simulationConfig, stage.createdAt);
  }
  let previous = prefix?.previous;
  stage.actions.forEach((action, index) => {
    if (prefix && index < stage.actions.length - 1) return;
    validateAction(action);
    const before = tournament;
    if (action.type === 'score') {
      if (stage.scoring.mode !== 'score') throw new Error('BO 模式请使用逐局结果。');
      tournament = prepareScore(tournament, action.matchId, String(action.scores[0]), String(action.scores[1]), action.at).next;
    } else if (action.type === 'series') {
      if (stage.scoring.mode !== 'bo') throw new Error('分数模式不接受 BO 小局。');
      tournament = prepareSeriesChange(tournament, action.matchId, action.command, action.operation).next;
    } else if (action.type === 'simulate' || action.type === 'simulate-next') {
      if (groupMatchCompleted(stage, tournament, action.matchId)) throw new Error('比赛已完成，不能重复模拟；请先撤销结果。');
      tournament = action.type === 'simulate-next' ? simulateNextGame(tournament, action.matchId, drawRandom(action.seed), action.at) : simulateStageMatch(tournament, action.matchId, drawRandom(action.seed), action.at);
      // Only commands are persisted; do not retain the batch's whole-event undo strings.
      tournament.simulation = { history: tournament.simulation!.history };
    } else if (action.type === 'undo-game') {
      tournament = undoLastSimulatedGame(tournament, action.matchId, action.at);
    } else if (action.type === 'configure-simulation') {
      tournament = configureSimulation(tournament, action.config, action.at);
    } else {
      if (!previous || action.targetAction !== index - 1 || previous.index !== action.targetAction) throw new Error('撤销目标之后已有其他操作，不能覆盖新数据。');
      const current = tournament.matches.find(m => m.id === previous!.matchId)!.result;
      tournament = rebuildTournament({ ...previous.before, updatedAt: action.at, history: tournament.history,
        simulation: { history: [...(tournament.simulation?.history ?? []), { id: 'group-undo:' + index, kind: 'undo', at: action.at, scope: previous.matchId, affectedMatchIds: [previous.matchId], archivedResults: current ? [structuredClone(current)] : [] }] } });
    }
    previous = 'matchId' in action ? { index, before, matchId: action.matchId } : undefined;
  });
  const completed = tournament.matches.filter(m => isFinished(stage, m)).length;
  return { tournament, fixtures, status: completed === fixtures.length ? 'completed' : stage.actions.length ? 'active' : 'ready', previous };
}

/** The legacy engine's pending tie is a completed draw ONLY in this explicitly opted-in stage. */
export function groupMatchCompleted(stage: GroupStage, tournament: Tournament, matchId: string) {
  const match = tournament.matches.find(m => m.id === matchId);
  return !!match && isFinished(stage,match);
}
function isFinished(stage:GroupStage,match:Tournament['matches'][number]){
  return !!match.result && (stage.scoring.mode === 'score' || match.status === 'completed');
}
// Read-only projection cache; return a private copy so callers cannot corrupt
// another operation. Signature checks detect an in-place caller mutation.
const projections = new WeakMap<GroupStage, { signature: string; view: GroupProjection }>();
const contentProjections = new Map<string, GroupProjection>();
function projection(stage: GroupStage): GroupProjection {
  const signature = JSON.stringify(stage), cached = projections.get(stage);
  if (cached?.signature === signature) return cached.view;
  const equivalent = contentProjections.get(signature);
  if (equivalent) return equivalent;
  const view = projectGroupStage(stage);
  projections.set(stage, { signature, view });
  if (contentProjections.size >= 8) contentProjections.delete(contentProjections.keys().next().value!);
  contentProjections.set(signature, view);
  return view;
}
// Batch simulation only needs the next ID, never a writable copy of all results.
export function nextGroupMatch(stage:GroupStage) {
  return projection(stage).tournament.matches.find(m=>!isFinished(stage,m))?.id;
}
export function replayGroupStage(stage: GroupStage): GroupStageView {
  const { tournament, fixtures, status } = projection(stage);
  return structuredClone({ tournament, fixtures, status });
}
export function appendGroupAction(stage: GroupStage, expectedRevision: number, action: GroupAction): GroupStage {
  if (stage.lockedAt) throw new Error('小组阶段已锁定。');
  if (stage.actions.length !== expectedRevision) throw new Error('小组阶段已变化，请重新操作。');
  const next = { ...stage, actions: [...stage.actions, structuredClone(action)] };
  // Private verified prefix; all public projections are copies and all match
  // operations preserve inputs. Persisted data still receives full cold replay.
  const view = projectGroupStage(next, projection(stage));
  const signature = JSON.stringify(next);
  projections.set(next, { signature, view });
  // Composed projections clone the stage before presenting it to consumers.
  // Preserve this validated projection across those ownership boundaries.
  if (contentProjections.size >= 8) contentProjections.delete(contentProjections.keys().next().value!);
  contentProjections.set(signature, view);
  return next;
}
/** No points, ranks, tiebreaks or advancement rule is imposed by the internal stage. */
export function groupTotals(stage: GroupStage, view = replayGroupStage(stage)) {
  return stage.entries.map(entry => {
    let wins = 0, draws = 0, losses = 0, scored = 0, conceded = 0;
    for (const m of view.tournament.matches) {
      if (!m.entryIds.includes(entry.id) || !isFinished(stage,m)) continue;
      const pair = [Number(m.result!.payload.left), Number(m.result!.payload.right)] as Pair<number>;
      const [a, b] = m.entryIds[0] === entry.id ? pair : [pair[1], pair[0]];
      scored += a; conceded += b; if (a > b) wins++; else if (a < b) losses++; else draws++;
    }
    return { entryId: entry.id, wins, draws, losses, scored, conceded, difference: scored - conceded };
  });
}
