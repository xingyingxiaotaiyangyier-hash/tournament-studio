import type { Decision } from '../../domain/models';
import type { Adjudication, AnyGameInput, AuditEvent, GameInput, GameSnapshot, Operation, ScoredGame } from './types';
import { evaluateGame, requireText } from './scoring';

function operation(value: Operation): Operation {
  const actor = requireText(value.actor, '操作人'), reason = requireText(value.reason, '操作理由');
  if (typeof value.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value.at) || !Number.isFinite(Date.parse(value.at))) throw new Error('操作时间须为含时区的有效时间。');
  if (value.origin !== undefined && !['manual', 'simulation'].includes(value.origin)) throw new Error('操作来源无效。');
  return { actor, reason, at: value.at, ...(value.origin === undefined ? {} : { origin: value.origin }) };
}

function snapshot(game: GameSnapshot): GameSnapshot {
  return structuredClone({ input: game.input, revision: game.revision, adjudication: game.adjudication });
}

function append(previous: ScoredGame | null, after: GameSnapshot, action: AuditEvent['action'], op: Operation): ScoredGame {
  const meta = operation(op);
  return { ...snapshot(after), history: [...structuredClone(previous?.history ?? []), {
    ...meta, id: `${after.input.seriesId}:${after.input.id}:v${after.revision}`, action,
    before: previous ? snapshot(previous) : null, after: snapshot(after),
  }] };
}

export function gameDecision(game: ScoredGame): Decision {
  const computed = evaluateGame(game.input);
  if (!Number.isSafeInteger(game.revision) || game.revision < 1) throw new Error('局版本无效。');
  const adjudication = game.adjudication;
  if (!adjudication) return computed;
  operation(adjudication);
  if (computed.status !== 'pending' || adjudication.gameRevision !== game.revision || adjudication.inputFingerprint !== JSON.stringify(game.input)) throw new Error('裁定已过期，须重新核对输入和裁定。');
  if (!game.input.entryIds.includes(adjudication.winnerEntryId)) throw new Error('裁定胜者不是本局参赛者。');
  const last = game.history.at(-1);
  if (last?.action !== 'adjudicate' || JSON.stringify(last.after) !== JSON.stringify(snapshot(game))) throw new Error('裁定缺少对应操作历史。');
  return { status: 'decided', winnerEntryId: adjudication.winnerEntryId, loserEntryId: game.input.entryIds.find(id => id !== adjudication.winnerEntryId)! };
}

function expectRevision(game: ScoredGame, expected: number) {
  if (expected !== game.revision) throw new Error('局版本已变化，请重新核对。');
  gameDecision(game);
}

export function recordGame(input: AnyGameInput, op: Operation): ScoredGame {
  evaluateGame(input);
  return append(null, { input, revision: 1, adjudication: null }, 'record', op);
}

/** Changing scores always invalidates any prior manual decision, even a new tie. */
export function rescoreGame(game: ScoredGame, expected: number, scores: GameInput['scores'], op: Operation): ScoredGame {
  expectRevision(game, expected);
  if (game.input.mode === 'winner') throw new Error('胜者模式不能录入分数。');
  const input = { ...structuredClone(game.input), scores: structuredClone(scores) };
  evaluateGame(input);
  return append(game, { input, revision: game.revision + 1, adjudication: null }, 'rescore', op);
}

export function selectGameWinner(game: ScoredGame, expected: number, winnerEntryId: string | null, op: Operation): ScoredGame {
  expectRevision(game, expected);
  if (game.input.mode !== 'winner') throw new Error('分数模式不能直接改选小局胜者。');
  if (winnerEntryId === null && gameDecision(game).status === 'pending') throw new Error('本局已待裁定，不能重复撤销。');
  const input = { ...structuredClone(game.input), winnerEntryId };
  evaluateGame(input);
  return append(game, { input, revision: game.revision + 1, adjudication: null }, winnerEntryId === null ? 'clear-winner' : 'select-winner', op);
}

/** Also handles a reasoned replacement of an earlier manual adjudication. */
export function adjudicateGame(game: ScoredGame, expected: number, winnerEntryId: string, op: Operation): ScoredGame {
  expectRevision(game, expected);
  if (evaluateGame(game.input).status !== 'pending') throw new Error('已能按规则判胜的局不能人工覆盖。');
  if (!game.input.entryIds.includes(winnerEntryId)) throw new Error('裁定胜者不是本局参赛者。');
  const revision = game.revision + 1;
  const adjudication: Adjudication = { ...operation(op), winnerEntryId, gameRevision: revision, inputFingerprint: JSON.stringify(game.input) };
  return append(game, { input: game.input, revision, adjudication }, 'adjudicate', op);
}

export function revokeAdjudication(game: ScoredGame, expected: number, op: Operation): ScoredGame {
  expectRevision(game, expected);
  if (!game.adjudication) throw new Error('本局没有可撤销的人工裁定。');
  return append(game, { input: game.input, revision: game.revision + 1, adjudication: null }, 'revoke', op);
}

/** Validate persisted audit chains by replaying the same public operations. */
export function validateGameHistory(game: ScoredGame): void {
  if (!Array.isArray(game.history) || !game.history.length) throw new Error('缺少局操作历史。');
  let replay: ScoredGame | null = null;
  for (const event of game.history) {
    if (!replay) {
      if (event.action !== 'record' || event.before !== null) throw new Error('局历史起点无效。');
      replay = recordGame(event.after.input, event);
    } else {
      if (JSON.stringify(event.before) !== JSON.stringify(snapshot(replay))) throw new Error('局历史不连续。');
      if (event.action === 'rescore') {
        if (event.after.input.mode === 'winner') throw new Error('错误的改分历史。');
        replay = rescoreGame(replay, replay.revision, event.after.input.scores, event);
      }
      else if (event.action === 'select-winner' || event.action === 'clear-winner') {
        if (event.after.input.mode !== 'winner') throw new Error('错误的胜者历史。');
        replay = selectGameWinner(replay, replay.revision, event.after.input.winnerEntryId, event);
      }
      else if (event.action === 'adjudicate') replay = adjudicateGame(replay, replay.revision, event.after.adjudication!.winnerEntryId, event);
      else if (event.action === 'revoke') replay = revokeAdjudication(replay, replay.revision, event);
      else throw new Error('局历史操作无效。');
    }
    if (JSON.stringify(replay.history.at(-1)) !== JSON.stringify(event)) throw new Error('局历史内容不一致。');
  }
  if (JSON.stringify(replay) !== JSON.stringify(game)) throw new Error('局记录与历史不一致。');
}
