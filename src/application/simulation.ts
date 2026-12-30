import type { Extensions, MatchResult, Pair, Tournament } from '../domain/models';
import type { ScoredGame, ScoreRule } from '../core/scorekeeping/types';
import { aggregateSeries } from '../core/scorekeeping/series';
import { resolveBestOf } from '../core/scorekeeping/config';
import { validateRule } from '../core/scorekeeping/scoring';
import { descendantMatchIds, nextResultRevision, previewResultChange, rebuildTournament } from '../core/engine';
import { prepareSeriesChange, seriesDecision, seriesPayload, seriesScoreRef } from './seriesActions';
import { prepareScore } from './actions';
import { configureSimulation } from './strengthSettings';
import { simulationEndpointMatches } from './simulationEndpoint';
import { defaultSimulationConfig, matchupProbability, type SimulationDraw } from '../core/strength';

export function simulationSnapshot(event: Tournament): string {
  // Serialization does not mutate these JSON-only fields. Omit the transaction
  // before traversing it instead of cloning a large undo/history tree to discard it.
  const { simulation: _simulation, ...snapshot } = event;
  return JSON.stringify(snapshot);
}
const randomGame = (game: ScoredGame) => game.history.at(-1)?.origin === 'simulation';
export function hasRandomResult(event: Tournament, id?: string): boolean {
  return event.matches.some(match => (!id || match.id === id) && match.result && (event.seriesConfig
    ? seriesPayload(match.result).games.some(randomGame) : match.result.origin === 'simulation'));
}
// A later manual game relies on the earlier prefix. Preserve that prefix verbatim.
function protectedGames(result: MatchResult): ScoredGame[] {
  const games = seriesPayload(result).games;
  let lastManual = -1;
  games.forEach((game, index) => { if (!randomGame(game)) lastManual = index; });
  return structuredClone(games.slice(0, lastManual + 1));
}
function draw(random: () => number): number {
  const value = random();
  if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error('随机数必须在 [0, 1) 范围内。');
  return value;
}
function decimal(value: bigint, places: number): string {
  const sign = value < 0n ? '-' : '';
  const digits = (value < 0n ? -value : value).toString().padStart(places + 1, '0');
  return sign + (places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits);
}
/** Draw a winner fairly, then synthesize two distinct legal scores using exact integers. */
export function randomScores(rule: ScoreRule, side: number, random: () => number): Pair<string[]> {
  const { min, max } = validateRule(rule);
  if (min === max) throw new Error('评分范围只有一个值，无法随机判胜；请人工裁定。');
  const span = max - min;
  const low = min + BigInt(Math.floor(draw(random) * 0x100000000)) * span / 0x100000000n;
  const high = low + 1n + BigInt(Math.floor(draw(random) * 0x100000000)) * (max - low - 1n) / 0x100000000n;
  const win = decimal(rule.higherWins ? high : low, rule.decimalPlaces);
  const lose = decimal(rule.higherWins ? low : high, rule.decimalPlaces);
  const count = rule.id === 'mean-variance' ? 2 : 1;
  return [Array(count).fill(side === 0 ? win : lose), Array(count).fill(side === 1 ? win : lose)];
}
function finish(event: Tournament, id: string, at: string, random: () => number, draws: SimulationDraw[], limit = Infinity): Tournament {
  let next = event;
  const start = draws.length;
  let frozenOdds:ReturnType<typeof matchupProbability>|undefined;
  while (draws.length - start < limit) {
    const match = next.matches.find(item => item.id === id)!;
    if (match.status === 'completed') return next;
    if (match.status === 'blocked') throw new Error(`${id} 尚未确定双方，不能模拟。`);
    if (next.seriesConfig) {
      const games = match.result ? seriesPayload(match.result).games : [];
      if (aggregateSeries(match.id, match.entryIds as Pair<string>, resolveBestOf(next.seriesConfig, next.template, id), games).nextGameIndex === null) {
        throw new Error(`${id} 存在待裁定小局，请先人工处理。`);
      }
      const odds = frozenOdds ??= matchupProbability(next, match.entryIds as Pair<string>, match.id);
      const roll = draw(random), side = roll < odds.probability ? 0 : 1;
      next = prepareSeriesChange(next, id, next.scoringMode === 'winner'
        ? { kind: 'record-winner', winnerEntryId: match.entryIds[side]!, expectedMatchRevision: match.result?.revision ?? 0 }
        : { kind: 'record', scores: randomScores(next.seriesConfig.gameRule, side, random) },
      { actor: odds.mode === 'grade' ? '等级实力模拟' : odds.mode === 'strength' ? '数值实力模拟' : '随机模拟', reason: odds.mode === 'grade' ? `grade-gap-v1；等级 ${odds.grades!.join('/')}；左方胜率 ${odds.probability}` : odds.mode === 'strength' ? `${odds.algorithm}；实力 ${odds.ratings.join('/')}；左方胜率 ${odds.probability}` : '双方等概率随机模拟', at, origin: 'simulation' },limit===Infinity?'batch':'deep').next;
      draws.push({ ...odds, matchId: id, gameIndex: games.length + 1, resultId: next.matches.find(m => m.id === id)!.result!.id,
        gameId: seriesPayload(next.matches.find(m => m.id === id)!.result!).games.at(-1)!.input.id,
        entryIds: match.entryIds as Pair<string>, roll, winnerEntryId: match.entryIds[side]! });
    } else {
      if (match.result) throw new Error(`${id} 存在人工待裁定比分，请先处理。`);
      const odds = matchupProbability(next, match.entryIds as Pair<string>, match.id);
      const roll = draw(random), side = roll < odds.probability ? 0 : 1;
      const preview = prepareScore(next, id, side === 0 ? '1' : '0', side === 1 ? '1' : '0', at,true);
      next=preview.next;
      const result = next.matches.find(item => item.id === id)!.result!;
      draws.push({ ...odds, matchId: id, gameIndex: 1, gameId: null, resultId: result.id, entryIds: match.entryIds as Pair<string>, roll, winnerEntryId: match.entryIds[side]! });
    }
  }
  return next;
}

export interface SimulationPreview { next: Tournament; affectedMatchIds: string[]; clearedMatchIds: string[] }

/** One game, no tournament before/after snapshot. Existing result history provides the audit. */
export function simulateNextGame(event: Tournament, matchId: string, random = Math.random, at = new Date().toISOString()): Tournament {
  const match = event.matches.find(m => m.id === matchId);
  if (!event.seriesConfig) throw new Error('旧版整场比分赛事不支持逐局模拟，请使用整场模拟。');
  if (!match || match.status === 'blocked' || match.status === 'completed') throw new Error('比赛未就绪或已完成，不能模拟下一局。');
  if (!Number.isFinite(Date.parse(at))) throw new Error('模拟时间无效。');
  const base = event.schemaVersion === 2 ? event : configureSimulation(event, defaultSimulationConfig(event), at);
  const draws: SimulationDraw[] = [];
  const next = finish(base, matchId, at, random, draws, 1);
  next.simulation = { history: [...structuredClone(event.simulation?.history ?? []), {
    id: `simulation:${(event.simulation?.history.length ?? 0) + 1}`, kind: 'simulate', at, scope: matchId,
    affectedMatchIds: [matchId], archivedResults: [], draws,
  }] };
  return next;
}

export function lastGameUndoError(event: Tournament, matchId: string): string | null {
  const match = event.matches.find(m => m.id === matchId);
  if (!event.seriesConfig || !match?.result) return '没有可撤销的模拟小局。';
  const game = seriesPayload(match.result).games.at(-1);
  if (!game || !randomGame(game)) return '上一局不是模拟结果，不能在此撤销人工记录。';
  if (descendantMatchIds(event, matchId).some(id => event.matches.find(m => m.id === id)?.result)) return '后续比赛已有记录并依赖本场，不能撤销上一局。';
  return null;
}

export function undoLastSimulatedGame(event: Tournament, matchId: string, at = new Date().toISOString()): Tournament {
  const error = lastGameUndoError(event, matchId);
  if (error) throw new Error(error);
  if (!Number.isFinite(Date.parse(at))) throw new Error('撤销时间无效。');
  const match = event.matches.find(m => m.id === matchId)!;
  const previous = match.result!, old = seriesPayload(previous), games = structuredClone(old.games.slice(0, -1));
  let next: Tournament;
  if (games.length) {
    const summary = aggregateSeries(matchId, previous.entryIds, old.bestOf, games);
    const payload = { bestOf: old.bestOf, games, left: summary.wins[0], right: summary.wins[1] };
    const revision = nextResultRevision(event, matchId);
    next = previewResultChange(event, { ...previous, id: `${event.id}:${matchId}:${revision}`, revision, recordedAt: at,
      payload: payload as unknown as Extensions, decision: seriesDecision(matchId, previous.entryIds, payload) }).next;
  } else {
    next = structuredClone(event);
    next.matches.find(m => m.id === matchId)!.result = null;
    next.updatedAt = at;
    next = rebuildTournament(next);
  }
  next.simulation = { history: [...structuredClone(event.simulation?.history ?? []), {
    id: `simulation:${(event.simulation?.history.length ?? 0) + 1}`, kind: 'undo', at, scope: matchId,
    affectedMatchIds: [matchId], archivedResults: [structuredClone(previous)],
  }] };
  return next;
}
/** Pure transaction: intermediate games never reach storage. The caller confirms one immutable proposal. */
export function prepareSimulation(event: Tournament, scope: string | 'all', resimulate = false, random = Math.random, at = new Date().toISOString()): SimulationPreview {
  return prepareSimulationSelection(event, scope, resimulate, random, at);
}

/** One ordinary simulation transaction, bounded by the actual dependency closure. */
export function prepareSimulationToMatch(event: Tournament, matchId: string, random = Math.random, at = new Date().toISOString()): SimulationPreview {
  return prepareSimulationSelection(event, matchId, false, random, at, simulationEndpointMatches(event, matchId, 'round-through-target'));
}

// Composed/group stages persist their own command journal and undo points.
export function simulateStageMatch(event:Tournament,matchId:string,random:()=>number,at:string){
  return prepareSimulationSelection(event,matchId,false,random,at,undefined,true).next;
}

function prepareSimulationSelection(event: Tournament, scope: string, resimulate: boolean, random: () => number, at: string, required?: string[],journal=false): SimulationPreview {
  if (scope !== 'all' && !event.matches.some(match => match.id === scope)) throw new Error('比赛不存在。');
  if (!Number.isFinite(Date.parse(at))) throw new Error('模拟时间无效。');
  const before=journal?'':simulationSnapshot(event);
  let next:Tournament=journal?{...event}:JSON.parse(before);
  // Revision allocation must still see results archived by a previous undo.
  if(event.simulation)next.simulation={history:event.simulation.history};
  const clearedMatchIds: string[] = [];
  const draws: SimulationDraw[] = [];
  const affected = new Set<string>();
  if (resimulate) {
    const roots = event.matches.filter(match => (scope === 'all' || match.id === scope) && hasRandomResult(event, match.id));
    if (!roots.length) throw new Error('没有可重新模拟的随机结果。');
    for (const match of roots) for (const id of [match.id, ...descendantMatchIds(event, match.id)]) affected.add(id);
    for (const match of next.matches) if (affected.has(match.id)) {
      if (match.result) clearedMatchIds.push(match.id);
      match.result = null;
    }
    next = rebuildTournament(next);
  }
  const targets = event.matches.filter(match => required ? required.includes(match.id) : scope === 'all' || match.id === scope || (resimulate && affected.has(match.id) && match.result));
  for (const original of targets) {
    let match = next.matches.find(item => item.id === original.id)!;
    if (resimulate && affected.has(original.id) && original.result) {
      const keep = event.seriesConfig ? protectedGames(original.result) : [];
      const manual = event.seriesConfig ? keep.length > 0 : original.result.origin !== 'simulation';
      if (manual) {
        if (JSON.stringify(match.entryIds) !== JSON.stringify(original.entryIds)) throw new Error(`${match.id} 的新对阵会影响人工结果，已阻止重新模拟；原存档未改变。`);
        if (!event.seriesConfig || keep.length === seriesPayload(original.result).games.length) {
          match.result = structuredClone(original.result);
          next = rebuildTournament(next);
        } else {
          const summary = aggregateSeries(match.id, match.entryIds as Pair<string>, seriesPayload(original.result).bestOf, keep);
          const payload = { bestOf: seriesPayload(original.result).bestOf, games: keep, left: summary.wins[0], right: summary.wins[1] };
          const revision = nextResultRevision(next, match.id);
          const result: MatchResult = { id: `${next.id}:${match.id}:${revision}`, matchId: match.id, entryIds: match.entryIds as Pair<string>,
            scoring: seriesScoreRef, payload: payload as unknown as Extensions, decision: seriesDecision(match.id, match.entryIds as Pair<string>, payload), revision, origin: 'simulation', recordedAt: at };
          next = previewResultChange(next, result).next;
        }
        match = next.matches.find(item => item.id === original.id)!;
      }
    }
    if (match.status === 'completed') {
      if (!resimulate && scope !== 'all') throw new Error('比赛已完成，不能重复模拟；可使用重新模拟。');
      continue;
    }
    next = finish(next, match.id, at, random, draws);
  }
  const affectedMatchIds = event.matches.filter(match => JSON.stringify(match) !== JSON.stringify(next.matches.find(item => item.id === match.id))).map(match => match.id);
  if (!affectedMatchIds.length) throw new Error('没有可模拟的小局；人工记录及其依赖保留不变。');
  const id = `simulation:${(event.simulation?.history.length ?? 0) + 1}`;
  const after = journal?'':simulationSnapshot(next);
  next.simulation = {
    history: [...(journal?(event.simulation?.history??[]):structuredClone(event.simulation?.history ?? [])), { id, kind: resimulate ? 'resimulate' : 'simulate', at, scope, affectedMatchIds,
      ...(event.schemaVersion === 2 ? { draws } : {}),
      archivedResults: event.matches.filter(match => clearedMatchIds.includes(match.id) && match.result).map(match => structuredClone(match.result!)) }],
    ...(journal?{}:{undo:{operationId:id,before,after}}),
  };
  return { next, affectedMatchIds, clearedMatchIds };
}
export function canUndoSimulation(event: Tournament): boolean {
  return !!event.simulation?.undo && simulationSnapshot(event) === event.simulation.undo.after;
}
export function undoSimulation(event: Tournament, at = new Date().toISOString()): Tournament {
  if (!canUndoSimulation(event)) throw new Error('模拟后赛事已被修改，不能撤销覆盖后续操作。');
  const undo = event.simulation!.undo!;
  const next = JSON.parse(undo.before) as Tournament;
  const operation = event.simulation!.history.find(item => item.id === undo.operationId)!;
  next.simulation = { history: [...structuredClone(event.simulation!.history), {
    id: `simulation:${event.simulation!.history.length + 1}`, kind: 'undo', at, scope: operation.scope,
    affectedMatchIds: operation.affectedMatchIds,
    archivedResults: event.matches.filter(match => operation.affectedMatchIds.includes(match.id) && match.result).map(match => structuredClone(match.result!)),
  }] };
  return next;
}
