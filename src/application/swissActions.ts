import type { Participant } from '../domain/models';
import type { SwissEvent, SwissEventAction, SwissEventView } from '../domain/swissEvent';
import type { SeriesConfig } from '../core/scorekeeping/config';
import { validateBestOf } from '../core/scorekeeping/series';
import { validateRule } from '../core/scorekeeping/scoring';
import { createMultiStageTournament, applySwissDraw, setSwissMatchResult, markSwissMatchStarted } from '../core/swiss/state';
import { requireSwissTime } from '../core/swiss/validation';
import { prepareSwissDraw } from '../core/swiss/pairing';
import { configureSeries, prepareSeriesChange } from './seriesActions';
import { swissRoundTournament } from './swissMatchAdapter';
import { drawRandom, preparePlayoffs } from './playoffDraw';
import { simulateNextGame, prepareSimulation, undoLastSimulatedGame } from './simulation';
import type { Tournament } from '../domain/models';
import { configureSimulation } from './strengthSettings';
import { defaultSimulationConfig, validateSimulationConfig } from '../core/strength';
import { applyStageStrength } from './multiStageStrength';
import { recomputeSwissHistory } from './swissRecalculation';

// Runtime-only projections. Signature checks also catch callers mutating an object in place.
// Weak keys permit old event objects to be collected; no snapshot is added to storage.
interface ReplayContext {
  previous?: SwissEventAction;
  batchIds: Set<string>;
  // Only the immediately preceding batch is undoable. Never persist this checkpoint.
  undo?: { id: string; before: SwissEventView };
  historyUndo?: { id: string; before: SwissEventView };
}
interface Projection { signature: string; view: SwissEventView; runtime: ReplayContext }
const projections = new WeakMap<SwissEvent, Projection>();

export function createSwissEvent(id: string, name: string, participants: Participant[], scoringMode: 'score' | 'winner', seriesConfig: SeriesConfig, at: string, swissBo?: SwissEvent['swissBo'], size?: 8 | 16, region?: Pick<import('../domain/models').Region, 'id' | 'name' | 'archivedAt'> | null, regions: readonly Pick<import('../domain/models').Region, 'id' | 'name'>[] = [], standalone = false): SwissEvent {
  if (region?.archivedAt) throw new Error('赛区已归档，不能创建新赛事。');
  if (region && participants.some(person => person.regionId !== region.id)) throw new Error('赛区赛事只能选择当前所属赛区的战队。');
  const event: SwissEvent = {
    ...(standalone ? { standalone: true as const } : {}),
    kind: 'swiss-event', version: 1, id, name: name.trim(), scoringMode, seriesConfig: structuredClone(seriesConfig), createdAt: at,
    ...(region ? { regionId: region.id, regionName: region.name } : {}),
    entries: participants.map((p, i) => {
      const memberRegion = region ?? regions.find(item => item.id === p.regionId);
      return {
        id: `${id}:entry:${i + 1}`, participantId: p.id, displayName: p.name, seed: i + 1,
        ...(memberRegion ? { regionId: memberRegion.id, regionName: memberRegion.name } : {}),
        ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}),
      };
    }), actions: [] };
  if (swissBo) { event.version = 2; event.swissBo = structuredClone(swissBo); }
  if (size !== undefined) { event.version = 5; event.swissSize = size; event.swissBo ??= { normal: seriesConfig.defaultBestOf, decisive: seriesConfig.defaultBestOf }; }
  replaySwissEvent(event); return event;
}

function simulate(t: Tournament, action: Extract<SwissEventAction, { type: 'simulation' | 'playoff-simulation' }>) {
  requireSwissTime(action.at);
  const random = drawRandom(action.seed);
  if (action.mode === 'next') return simulateNextGame(t, action.matchId, random, action.at);
  if (action.mode === 'match') {
    const base = t.schemaVersion === 2 ? t : configureSimulation(t, defaultSimulationConfig(t), action.at);
    return prepareSimulation(base, action.matchId, false, random, action.at).next;
  }
  if (action.mode === 'undo') return undoLastSimulatedGame(t, action.matchId, action.at);
  throw new Error('未知模拟操作');
}

function applyAction(source: SwissEvent, view: SwissEventView, action: SwissEventAction, runtime: ReplayContext): SwissEventView {
  const stage = view.event.swiss;
  if (source.standalone && (action.type.startsWith('playoff-') ||
      (action.type === 'simulation-batch' && (action.target==='champion' || action.target==='playoffs'))))
    throw new Error('独立瑞士轮只决出晋级队伍');
  if (action.type === 'history-change') {
    if (source.version !== 5 || !action.id.trim() || action.operation.origin === 'simulation') throw new Error('历史重算版本、编号或操作来源无效');
    if (source.actions.some(a => a !== action && a.type === 'history-change' && a.id === action.id)) throw new Error('历史重算编号重复');
    return recomputeSwissHistory(source, view, action, (v, a) => applyAction(source, v, a, runtime));
  }
  if (action.type === 'history-change-undo') {
    requireSwissTime(action.at);
    if (source.version !== 5 || runtime.previous?.type !== 'history-change' || runtime.previous.id !== action.id || runtime.historyUndo?.id !== action.id) throw new Error('重算后已有其他操作，不能安全撤销');
    return structuredClone(runtime.historyUndo.before);
  }
  if (action.type === 'manual-draw') {
    if (source.version !== 5 || action.proposal.method !== 'manual' || action.proposal.algorithm || action.proposal.rematchConfirmation || !action.actor.trim() || !action.reason.trim()) throw new Error('人工配对需要操作者、理由及明确确认');
    if (view.event.playoffs.status !== 'unconfigured') throw new Error('淘汰赛已锁定');
    const next = applySwissDraw(stage, action.proposal, true);
    const roundTournaments = { ...view.roundTournaments }; delete roundTournaments[action.proposal.roundNumber];
    return { ...view, roundTournaments, event: { ...view.event, swiss: next } };
  }
  if (action.type === 'simulation-batch') {
    requireSwissTime(action.at);
    if (source.version < 4 || !action.id?.trim() || runtime.batchIds.has(action.id)) throw new Error('模拟批次版本或编号无效');
    if (!Array.isArray(action.actions) || !action.actions.length || action.actions.length > 64) throw new Error('模拟批次必须包含1–64条操作');
    const roundLimit = action.target === 'current' ? stage.rounds.at(-1)?.number : typeof action.target === 'number' ? action.target : stage.rules.maxRounds;
    if (!['current', 'swiss', 'playoffs', 'champion'].includes(String(action.target)) && !(Number.isInteger(action.target) && Number(action.target) >= 1 && Number(action.target) <= stage.rules.maxRounds)) throw new Error('模拟终点无效');
    if (!roundLimit || (typeof action.target === 'number' && action.target < (stage.rounds.at(-1)?.number ?? 1))) throw new Error('目标早于当前进度或尚无当前轮');
    if (action.target === 'playoffs' && view.event.playoffs.status === 'unconfigured') throw new Error('请先完成八强配置');
    let next = view;
    for (const child of action.actions) {
      if (child.type === 'draw') {
        if (action.target === 'playoffs' || child.proposal.roundNumber === 1 || child.proposal.roundNumber > roundLimit || child.proposal.roundNumber !== (next.event.swiss.rounds.at(-1)?.number ?? 0) + 1) throw new Error('批次抽签超出目标或试图重抽');
        if (child.proposal.rematchConfirmation) throw new Error('异常重赛需要单独人工确认');
      } else if (child.type === 'simulation') {
        if (action.target === 'playoffs' || child.roundNumber > roundLimit || child.mode !== 'match') throw new Error('批次模拟超出目标');
      } else if (child.type === 'playoff-simulation') {
        if (!['champion', 'playoffs'].includes(String(action.target)) || child.mode !== 'match') throw new Error('批次不能跨入八强');
      } else throw new Error('模拟批次包含非法操作');
      next = applyAction(source, next, child, runtime);
    }
    return next;
  }
  if (action.type === 'simulation-batch-undo') {
    requireSwissTime(action.at);
    const batch = runtime.previous;
    if (source.version < 4 || batch?.type !== 'simulation-batch' || batch.id !== action.batchId) throw new Error('模拟后已有其他操作或已撤销，不能安全撤销该批次');
    if (runtime.undo?.id !== batch.id) throw new Error('缺少可安全撤销的批次起始状态');
    const restored = structuredClone(runtime.undo.before);
    // Restore only this batch, retaining the irreversible redraw lock on any pre-existing round.
    for (const child of batch.actions) if (child.type === 'simulation') {
      const round = restored.event.swiss.rounds.find(r => r.number === child.roundNumber);
      const match = round?.matches.find(m => m.matchId === child.matchId);
      if (match && match.startedAt === null) restored.event.swiss = markSwissMatchStarted(restored.event.swiss, match.matchId, restored.event.swiss.revision, child.at);
    }
    return restored;
  }
  if (action.type === 'simulation-configure') {
    requireSwissTime(action.at);
    if(view.simulationConfig?.form && view.history.length)throw Error('系列赛已开赛，基础分和临场规则已冻结。');
    validateSimulationConfig(action.config, source.entries.map(e => e.id));
    const next = structuredClone(view);
    next.simulationConfig = structuredClone(action.config);
    const round = stage.rounds.at(-1);
    if (round && round.status !== 'sealed' && view.event.playoffs.status === 'unconfigured') {
      next.roundTournaments = { ...next.roundTournaments, [round.number]: applyStageStrength(swissRoundTournament(source, view, round.number), action.config, action.at) };
    }
    if ('tournament' in next.event.playoffs) next.event.playoffs.tournament = applyStageStrength(next.event.playoffs.tournament, action.config, action.at);
    return next;
  }
  if (action.type === 'playoff-confirm') {
    requireSwissTime(action.at);
    return { ...view, event: { ...view.event, playoffs: preparePlayoffs(source, view, action.configuration, action.seed, action.seriesConfig, action.at) } };
  }
  if (action.type === 'playoff-configure') {
    requireSwissTime(action.at);
    const playoffs = view.event.playoffs;
    if (!('tournament' in playoffs)) throw new Error('请先确认八强对阵');
    return { ...view, event: { ...view.event, playoffs: { ...playoffs, tournament: configureSeries(playoffs.tournament, action.seriesConfig) } } };
  }
  if (action.type === 'playoff-series' || action.type === 'playoff-simulation') {
    const playoffs = view.event.playoffs;
    if (!('tournament' in playoffs)) throw new Error('请先确认八强对阵');
    const next = action.type === 'playoff-series'
      ? prepareSeriesChange(playoffs.tournament, action.matchId, action.command, action.operation).next
      : simulate(playoffs.tournament, action);
    return { ...view, event: { ...view.event, playoffs: { ...playoffs, tournament: next, status: next.status === 'completed' ? 'completed' : 'active' } } };
  }
  if (view.event.playoffs.status !== 'unconfigured') throw new Error('八强已经确认，瑞士轮结果永久只读');
  if (action.type === 'draft') {
    requireSwissTime(action.at);
    if (stage.rounds.length > 1 || stage.rounds[0]?.startedAt) throw new Error('第一轮已开始，不能修改草稿');
    if (action.selections.length !== source.entries.length || action.selections.some(id => id !== '' && !source.entries.some(e => e.id === id))) throw new Error('首轮草稿队伍无效');
    const filled = action.selections.filter(Boolean);
    if (new Set(filled).size !== filled.length) throw new Error('首轮草稿队伍重复');
    return { ...view, draft: [...action.selections] };
  }
  if (action.type === 'draw') {
    const p = action.proposal;
    if (p.roundNumber === 1) {
      if (p.method !== 'manual' || p.algorithm || p.rematchConfirmation) throw new Error('首轮须手动配置');
    } else {
      const expected = prepareSwissDraw(stage, p.roundNumber, p.id, p.createdAt, Number(p.algorithm?.seed));
      if (JSON.stringify(p.algorithm) !== JSON.stringify(expected.proposal.algorithm)
        || JSON.stringify(p.pairings) !== JSON.stringify(expected.proposal.pairings) || p.method !== 'external') throw new Error('抽签结果与算法记录不一致');
      // The complete solver proves the minimum. A confirmation cannot override a zero-rematch solution.
      if (expected.minimumRematches === 0 && p.rematchConfirmation) throw new Error('存在无重赛方案，不接受异常确认');
    }
    const next = applySwissDraw(stage, p);
    const roundTournaments = { ...view.roundTournaments }; delete roundTournaments[p.roundNumber];
    return { ...view, roundTournaments, event: { ...view.event, swiss: next }, draft: p.roundNumber === 1 ? p.pairings.flatMap(pair => [...pair.entryIds]) : view.draft };
  }
  if (action.type !== 'series' && action.type !== 'simulation') throw new Error('未知瑞士轮操作');
  const round = stage.rounds.find(r => r.number === action.roundNumber);
  if (!round || round.status === 'sealed' || round !== stage.rounds.at(-1)) throw new Error('后续轮次已依赖此结果，不能修改或撤销');
  if (action.type === 'series' && action.operation.origin === 'simulation') throw new Error('人工操作来源无效');
  const tournament = swissRoundTournament(source, view, action.roundNumber);
  if (action.type === 'simulation') {
    const nextTournament = simulate(tournament, action);
    const result = nextTournament.matches.find(m => m.id === action.matchId)?.result;
    if (result === undefined) throw new Error('比赛不存在');
    const next = setSwissMatchResult(stage, action.matchId, result, stage.revision, action.at);
    return { ...view, event: { ...view.event, swiss: next }, history: [...view.history, ...nextTournament.history.slice(tournament.history.length)], roundTournaments: { ...view.roundTournaments, [action.roundNumber]: nextTournament } };
  }
  const change = prepareSeriesChange(tournament, action.matchId, action.command, action.operation);
  if (change.next.history.length === tournament.history.length) throw new Error('没有新的计分变更');
  const result = change.next.matches.find(m => m.id === action.matchId)?.result;
  if (!result) throw new Error('缺少比赛结果');
  const next = setSwissMatchResult(stage, action.matchId, result, stage.revision, action.operation.at);
  return { ...view, event: { ...view.event, swiss: next }, roundTournaments: { ...view.roundTournaments, [action.roundNumber]: change.next }, history: [...view.history, ...change.next.history.slice(tournament.history.length)] };
}

/** Also validates persistence by replaying every command through the original engine. */
export function replaySwissEvent(source: SwissEvent): SwissEventView {
  return structuredClone(projectSwissEvent(source).view);
}

/** Apply each persisted action once. Child actions cannot create nested checkpoints. */
function advanceProjection(source: SwissEvent, view: SwissEventView, action: SwissEventAction, runtime: ReplayContext): SwissEventView {
  const before = action.type === 'simulation-batch' ? structuredClone(view) : undefined;
  const next = applyAction(source, view, action, runtime);
  runtime.undo = action.type === 'simulation-batch' ? { id: action.id, before: before! } : undefined;
  runtime.historyUndo = action.type === 'history-change' ? { id: action.id, before: structuredClone(view) } : undefined;
  if (action.type === 'simulation-batch') runtime.batchIds.add(action.id);
  runtime.previous = action;
  return next;
}

function projectSwissEvent(source: SwissEvent): Projection {
  const signature = JSON.stringify(source), cached = projections.get(source);
  if (cached?.signature === signature) return cached;
  if (source.kind !== 'swiss-event' || ![1, 2, 3, 4, 5].includes(source.version) || !['score', 'winner'].includes(source.scoringMode)) throw new Error('瑞士轮赛事版本或模式不支持');
  if ('standalone' in source && (source.standalone !== true || source.version !== 5 || source.scoringMode !== 'winner'))
    throw new Error('独立瑞士轮配置无效');
  if (source.version < 5 && (source.swissSize !== undefined || source.actions.some(a => ['manual-draw', 'history-change', 'history-change-undo'].includes(a.type)))) throw new Error('需要多阶段存档版本5');
  if (source.version === 5 && ![8, 16].includes(source.swissSize!)) throw new Error('瑞士轮规模无效');
  if (source.version < 4 && source.actions.some(a => a.type === 'simulation-batch' || a.type === 'simulation-batch-undo')) throw new Error('批次模拟需要多阶段版本4');
  if (source.version < 3 && source.actions.some(a => a.type === 'simulation-configure')) throw new Error('实力配置需要多阶段版本3');
  if (source.version >= 2) {
    if (!source.swissBo) throw new Error('缺少瑞士轮双BO配置');
    validateBestOf(source.swissBo.normal); validateBestOf(source.swissBo.decisive);
  } else if (source.swissBo || source.actions.some(a => !['draft', 'draw', 'series'].includes(a.type))) throw new Error('旧版存档包含新版字段');
  if (!source.name.trim() || source.name.length > 80) throw new Error('赛事名称须为1–80个字符');
  validateBestOf(source.seriesConfig.defaultBestOf); validateRule(source.seriesConfig.gameRule);
  if (Object.keys(source.seriesConfig.stageBestOf).length || Object.keys(source.seriesConfig.matchBestOf).length) throw new Error('本阶段瑞士轮仅支持赛事默认BO');
  let view: SwissEventView = { event: createMultiStageTournament(source.id, source.name, source.entries, source.createdAt, source.swissSize ?? 16), draft: Array<string>(source.entries.length).fill(''), history: [] };
  const runtime: ReplayContext = { batchIds: new Set() };
  for (const action of source.actions) {
    view = advanceProjection(source, view, action, runtime);
  }
  const projection = { signature, view, runtime };
  projections.set(source, projection);
  return projection;
}

export function appendSwissAction(source: SwissEvent, expectedRevision: number, action: SwissEventAction): SwissEvent {
  if (expectedRevision !== source.actions.length) throw new Error('赛事已经变化，请重新预览');
  let upgraded: SwissEvent = source.version === 1 && !['draft', 'draw', 'series'].includes(action.type)
    ? { ...source, version: 2, swissBo: { normal: source.seriesConfig.defaultBestOf, decisive: source.seriesConfig.defaultBestOf } } : source;
  if (action.type === 'simulation-configure' && upgraded.version < 3) upgraded = { ...upgraded, version: 3 };
  if (upgraded.version < 4 && (action.type === 'simulation-batch' || action.type === 'simulation-batch-undo')) upgraded = { ...upgraded, version: 4 };
  if (['manual-draw', 'history-change', 'history-change-undo'].includes(action.type) && upgraded.version < 5) upgraded = { ...upgraded, version: 5, swissSize: 16 };
  const projection = projectSwissEvent(upgraded);
  // Never mutate the cache belonging to the caller's original event, even on failure.
  const runtime: ReplayContext = { ...projection.runtime, batchIds: new Set(projection.runtime.batchIds) };
  const nextView = advanceProjection(upgraded, structuredClone(projection.view), action, runtime);
  const next = { ...upgraded, actions: [...upgraded.actions, structuredClone(action)] };
  runtime.previous = next.actions.at(-1);
  projections.set(next, { signature: JSON.stringify(next), view: nextView, runtime });
  return next;
}
