import type { Extensions, MatchResult, Pair, Tournament } from '../domain/models';
import type { GameInput, Operation, ScoredGame } from '../core/scorekeeping/types';
import { adjudicateGame, recordGame, rescoreGame, revokeAdjudication, selectGameWinner } from '../core/scorekeeping/adjudication';
import { aggregateSeries } from '../core/scorekeeping/series';
import { resolveBestOf, validateSeriesConfig, type SeriesConfig } from '../core/scorekeeping/config';
import { nextResultRevision, previewResultChange } from '../core/engine';

export const seriesScoreRef = { id: 'game-series', version: 1, config: {} } as const;
export interface SeriesPayload { bestOf: number; games: ScoredGame[]; left: number; right: number }
export function seriesPayload(result: MatchResult): SeriesPayload {
  return result.payload as unknown as SeriesPayload;
}
export function seriesDecision(matchId: string, entryIds: Pair<string>, payload: SeriesPayload) {
  if (!Array.isArray(payload.games) || !payload.games.length) throw new Error('系列比分缺少局记录。');
  const summary = aggregateSeries(matchId, entryIds, payload.bestOf, payload.games);
  if (payload.left !== summary.wins[0] || payload.right !== summary.wins[1]) throw new Error('系列局胜统计不一致。');
  return summary.decision ?? { status: 'pending' as const, reason: '系列尚未完成，不晋级。' };
}

export function configureSeries(tournament: Tournament, config: SeriesConfig): Tournament {
  if (!tournament.seriesConfig) throw new Error('旧赛事保持原计分规则，请新建逐局计分赛事。');
  validateSeriesConfig(config, tournament.template);
  // Include cleared historical results: previously played matches cannot silently change rules.
  const played = new Set([...tournament.matches.filter(match => match.result).map(match => match.id),
    ...tournament.history.map(change => change.matchId),
    ...(tournament.simulation?.history ?? []).flatMap(operation => operation.archivedResults.map(result => result.matchId))]);
  for (const id of played) {
    if (resolveBestOf(config, tournament.template, id) !== resolveBestOf(tournament.seriesConfig, tournament.template, id)
      || JSON.stringify(config.gameRule) !== JSON.stringify(tournament.seriesConfig.gameRule)) {
      throw new Error('已录入过局记录的比赛不能改变生效 BO 或每局规则；可调整尚未开赛的比赛。');
    }
  }
  return { ...structuredClone(tournament), seriesConfig: structuredClone(config) };
}

export type SeriesCommand =
  | { kind: 'record-winner'; winnerEntryId: string; expectedMatchRevision: number }
  | { kind: 'select-winner'; index: number; expectedRevision: number; winnerEntryId: string | null }
  | { kind: 'record'; scores: GameInput['scores'] }
  | { kind: 'rescore'; index: number; expectedRevision: number; scores: GameInput['scores'] }
  | { kind: 'adjudicate'; index: number; expectedRevision: number; winnerEntryId: string }
  | { kind: 'revoke'; index: number; expectedRevision: number };

/** Returns a proposal only: the console must confirm and compare its baseline before saving. */
export function prepareSeriesChange(tournament: Tournament, matchId: string, command: SeriesCommand, op: Operation, copy:'deep'|'batch'='deep') {
  if (!tournament.seriesConfig) throw new Error('本赛事使用旧版计分。');
  const winnerMode = tournament.scoringMode === 'winner';
  if ((command.kind === 'record' || command.kind === 'rescore') && winnerMode) throw new Error('本赛事为胜者模式，不接受分数。');
  if ((command.kind === 'record-winner' || command.kind === 'select-winner') && !winnerMode) throw new Error('本赛事为分数模式。');
  const match = tournament.matches.find(item => item.id === matchId);
  if (!match || !match.entryIds[0] || !match.entryIds[1]) throw new Error('比赛双方尚未确定。');
  const entryIds = match.entryIds as Pair<string>;
  const bestOf = resolveBestOf(tournament.seriesConfig, tournament.template, matchId);
  const games = structuredClone(match.result ? seriesPayload(match.result).games : []);
  const revision = nextResultRevision(tournament, matchId);
  const before = aggregateSeries(matchId, entryIds, bestOf, games);
  let removedGames: ScoredGame[] = [];
  if (command.kind === 'record' || command.kind === 'record-winner') {
    if (before.nextGameIndex === null) throw new Error('比赛已结束或存在待裁定局，不能追加局。');
    if (command.kind === 'record-winner') {
      if (command.expectedMatchRevision !== (match.result?.revision ?? 0)) throw new Error('比赛记录已变化，请勿重复提交。');
      if (!entryIds.includes(command.winnerEntryId)) throw new Error('请选择本局的一位参赛者作为胜者。');
      games.push(recordGame({ mode: 'winner', id: `${tournament.id}:${matchId}:r${revision}:g${before.nextGameIndex}`, seriesId: matchId,
        index: before.nextGameIndex, entryIds, winnerEntryId: command.winnerEntryId }, op));
    } else {
    games.push(recordGame({ id: `${tournament.id}:${matchId}:r${revision}:g${before.nextGameIndex}`, seriesId: matchId,
      index: before.nextGameIndex, entryIds, rule: tournament.seriesConfig.gameRule, scores: command.scores }, op));
    }
  } else {
    const game = games[command.index - 1];
    if (!Number.isInteger(command.index) || !game) throw new Error('局不存在。');
    const replacement = command.kind === 'select-winner' ? selectGameWinner(game, command.expectedRevision, command.winnerEntryId, op)
      : command.kind === 'rescore' ? rescoreGame(game, command.expectedRevision, command.scores, op)
      : command.kind === 'adjudicate' ? adjudicateGame(game, command.expectedRevision, command.winnerEntryId, op)
      : revokeAdjudication(game, command.expectedRevision, op);
    games[command.index - 1] = replacement;
    // Retain later games only while the earlier prefix still legally permits them.
    for (let length = 1; length <= games.length; length++) {
      if (aggregateSeries(matchId, entryIds, bestOf, games.slice(0, length)).nextGameIndex === null) {
        removedGames = games.splice(length);
        break;
      }
    }
  }
  const summary = aggregateSeries(matchId, entryIds, bestOf, games);
  const payload: SeriesPayload = { bestOf, games, left: summary.wins[0], right: summary.wins[1] };
  const result: MatchResult = { id: `${tournament.id}:${matchId}:${revision}`, matchId, entryIds,
    scoring: seriesScoreRef, payload: payload as unknown as Extensions, decision: seriesDecision(matchId, entryIds, payload),
    origin: op.origin ?? 'manual', recordedAt: op.at, revision };
  return { ...previewResultChange(tournament, result,copy), removedGames };
}

export function commitSeriesPreview(current: Tournament, baseline: string, next: Tournament): Tournament {
  if ((current.scoringMode ?? 'score') !== (next.scoringMode ?? 'score')) throw new Error('赛事创建后不能切换计分模式。');
  if (JSON.stringify(current) !== baseline) throw new Error('赛事已经变化，请重新预览后确认。');
  return structuredClone(next);
}
