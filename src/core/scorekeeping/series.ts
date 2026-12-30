import type { Pair } from '../../domain/models';
import type { ScoredGame, SeriesResult } from './types';
import { gameDecision } from './adjudication';
import { requireText } from './scoring';

/** Consumes game outcomes only; never adds raw scores or knows bracket paths. */
export function validateBestOf(bestOf: number): number {
  if (!Number.isSafeInteger(bestOf) || bestOf <= 0 || bestOf % 2 !== 1) throw new Error('BO 须为安全整数范围内的正奇数。');
  return bestOf;
}

export function aggregateSeries(seriesId: string, entryIds: Pair<string>, bestOf: number, games: readonly ScoredGame[]): SeriesResult {
  requireText(seriesId, '系列 ID');
  if (!Array.isArray(entryIds) || entryIds.length !== 2 || entryIds.some(id => !id || id !== requireText(id, '队伍 ID')) || entryIds[0] === entryIds[1]) throw new Error('系列双方无效。');
  validateBestOf(bestOf);
  if (games.length > bestOf) throw new Error('局数超过系列上限。');
  const wins: [number, number] = [0, 0];
  const needed = Math.floor(bestOf / 2) + 1;
  const ids = new Set<string>();
  for (let i = 0; i < games.length; i++) {
    const game = games[i]!;
    if (game.input.seriesId !== seriesId || game.input.index !== i + 1 || game.input.entryIds[0] !== entryIds[0] || game.input.entryIds[1] !== entryIds[1] || ids.has(game.input.id)) throw new Error('局顺序、系列、双方或局 ID 不一致。');
    ids.add(game.input.id);
    const decision = gameDecision(game);
    if (decision.status === 'pending') {
      if (i !== games.length - 1) throw new Error('待裁定局之后不能计入新局，请先撤销失效的后续局。');
      return { status: 'pending', wins, decision, nextGameIndex: null };
    }
    const side = decision.winnerEntryId === entryIds[0] ? 0 : 1;
    wins[side]++;
    if (wins[side] === needed) {
      if (i !== games.length - 1) throw new Error('系列已经结束，多余局须先归档撤销。');
      return { status: 'completed', wins, decision: { status: 'decided', winnerEntryId: entryIds[side], loserEntryId: entryIds[1 - side]! }, nextGameIndex: null };
    }
  }
  return { status: 'in-progress', wins, decision: null, nextGameIndex: games.length + 1 };
}
