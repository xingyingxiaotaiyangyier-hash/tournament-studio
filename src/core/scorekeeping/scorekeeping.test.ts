import { describe, expect, it } from 'vitest';
import type { GameInput, ScoreRule } from './types';
import { evaluateGame } from './scoring';
import { adjudicateGame, gameDecision, recordGame, rescoreGame, revokeAdjudication } from './adjudication';
import { aggregateSeries } from './series';

const rule: ScoreRule = { id: 'single-score', version: 1, min: '0', max: '100', decimalPlaces: 0, higherWins: true };
const op = { actor: '本地裁判', reason: '核对原始记录', at: '2026-10-11T12:00:00+08:00' };
function input(left = ['90'], right = ['80'], index = 1, config = rule): GameInput {
  return { id: `g${index}`, seriesId: 's', index, entryIds: ['a', 'b'], rule: config, scores: [left, right] };
}
const game = (side: number, index: number) => recordGame(input([side ? '0' : '1'], [side ? '1' : '0'], index), op);

describe('independent exact scoring', () => {
  it('compares two means first, then smaller population variance', () => {
    const config = { ...rule, id: 'mean-variance' as const };
    expect(evaluateGame(input(['80', '100'], ['90', '90'], 1, config))).toMatchObject({ winnerEntryId: 'b' });
    expect(evaluateGame(input(['99', '100'], ['90', '90'], 1, config))).toMatchObject({ winnerEntryId: 'a' });
    expect(evaluateGame(input(['80', '100'], ['100', '80'], 1, config)).status).toBe('pending');
  });
  it('supports configured negative ranges, decimals and low-score wins exactly', () => {
    const config = { ...rule, min: '-10.00', max: '200.00', decimalPlaces: 2, higherWins: false };
    expect(evaluateGame(input(['-0.10'], ['0.00'], 1, config))).toMatchObject({ winnerEntryId: 'a' });
    expect(evaluateGame(input(['100.01'], ['100.02'], 1, config))).toMatchObject({ winnerEntryId: 'a' });
    expect(evaluateGame(input(['0.10'], ['0.1'], 1, config)).status).toBe('pending');
  });
  it('avoids floating point mean and variance roundoff', () => {
    const config = { ...rule, id: 'mean-variance' as const, decimalPlaces: 2 };
    expect(evaluateGame(input(['0.10', '0.30'], ['0.20', '0.20'], 1, config))).toMatchObject({ winnerEntryId: 'b' });
  });
  it.each(['', ' ', '-1', '101', '1.5', 'NaN', 'Infinity', '1e2', 'abc'])('rejects invalid integer-case score %s', value => {
    expect(() => evaluateGame(input([value]))).toThrow();
  });
  it('validates score count, rule bounds, precision and entrants', () => {
    expect(() => evaluateGame(input([]))).toThrow();
    expect(() => evaluateGame(input(['1', '2']))).toThrow();
    expect(() => evaluateGame(input(['1'], ['0'], 1, { ...rule, min: '101' }))).toThrow();
    expect(() => evaluateGame(input(['1'], ['0'], 1, { ...rule, decimalPlaces: 7 }))).toThrow();
    expect(() => evaluateGame({ ...input(), entryIds: ['a', 'a'] })).toThrow();
    expect(() => evaluateGame(input(['1.001'], ['0'], 1, { ...rule, decimalPlaces: 2 }))).toThrow();
  });
  it('uses BigInt only internally and produces serializable results', () => {
    const config = { ...rule, max: '999999999999999999999999', id: 'mean-variance' as const };
    const result = evaluateGame(input(['999999999999999999999999', '0'], ['499999999999999999999999', '500000000000000000000000'], 1, config));
    expect(result).toMatchObject({ winnerEntryId: 'b' });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
});

describe('reasoned manual adjudication', () => {
  it('records winner, reason, operator, time and before/after without changing scores', () => {
    const original = recordGame(input(['50'], ['50']), op);
    const saved = JSON.stringify(original);
    const next = adjudicateGame(original, 1, 'b', op);
    expect(gameDecision(next)).toMatchObject({ winnerEntryId: 'b', loserEntryId: 'a' });
    expect(next.input.scores).toEqual(original.input.scores);
    expect(next.history).toHaveLength(2);
    expect(next.history[1]).toMatchObject({ action: 'adjudicate', actor: op.actor, reason: op.reason, at: op.at, before: { revision: 1 }, after: { revision: 2, adjudication: { winnerEntryId: 'b' } } });
    expect(JSON.stringify(original)).toBe(saved);
    expect(gameDecision(JSON.parse(JSON.stringify(next)))).toEqual(gameDecision(next));
  });
  it.each(['', '  '])('rejects blank reasons %s', reason => {
    expect(() => adjudicateGame(recordGame(input(['0'], ['0']), op), 1, 'a', { ...op, reason })).toThrow();
  });
  it('rejects invalid winners, stale revisions, missing actor and invalid timestamps', () => {
    const tied = recordGame(input(['0'], ['0']), op);
    expect(() => adjudicateGame(tied, 1, 'other', op)).toThrow();
    expect(() => adjudicateGame(tied, 0, 'a', op)).toThrow();
    expect(() => adjudicateGame(tied, 1, 'a', { ...op, actor: ' ' })).toThrow();
    expect(() => adjudicateGame(tied, 1, 'a', { ...op, at: 'yesterday' })).toThrow();
    expect(() => adjudicateGame(recordGame(input(), op), 1, 'b', op)).toThrow();
  });
  it('allows replacement and revocation with complete immutable history', () => {
    let result = adjudicateGame(recordGame(input(['0'], ['0']), op), 1, 'a', op);
    result = adjudicateGame(result, 2, 'b', { ...op, reason: '复核改判' });
    expect(gameDecision(result)).toMatchObject({ winnerEntryId: 'b' });
    result = revokeAdjudication(result, 3, { ...op, reason: '撤销等待补充材料' });
    expect(gameDecision(result).status).toBe('pending');
    expect(result.history.map(event => event.action)).toEqual(['record', 'adjudicate', 'adjudicate', 'revoke']);
    expect(new Set(result.history.map(event => event.id)).size).toBe(4);
    expect(() => revokeAdjudication(result, 4, op)).toThrow();
  });
  it('invalidates adjudication when scores change, even to another tie', () => {
    const decided = adjudicateGame(recordGame(input(['0'], ['0']), op), 1, 'a', op);
    const rescored = rescoreGame(decided, 2, [['1'], ['1']], op);
    expect(rescored.adjudication).toBeNull();
    expect(gameDecision(rescored).status).toBe('pending');
    expect(rescored.history.at(-1)?.before?.adjudication?.winnerEntryId).toBe('a');
    expect(() => adjudicateGame(rescored, 2, 'b', op)).toThrow();
  });
  it('rejects altered score input or missing audit evidence under an active adjudication', () => {
    const decided = adjudicateGame(recordGame(input(['0'], ['0']), op), 1, 'a', op);
    const tampered = structuredClone(decided);
    tampered.input.scores = [['1'], ['1']];
    expect(() => gameDecision(tampered)).toThrow();
    expect(() => gameDecision({ ...decided, history: [] })).toThrow();
  });
});

describe('best-of aggregation independent of brackets', () => {
  it.each([1, 3, 5] as const)('handles every possible winner sequence in BO%s', bestOf => {
    for (let bits = 0; bits < 2 ** bestOf; bits++) {
      const games = [];
      const wins = [0, 0];
      for (let index = 1; index <= bestOf; index++) {
        const side = (bits >> (index - 1)) & 1;
        games.push(game(side, index)); wins[side]!++;
        const result = aggregateSeries('s', ['a', 'b'], bestOf, games);
        expect(result.wins).toEqual(wins);
        if (wins[side] === Math.floor(bestOf / 2) + 1) {
          expect(result.status).toBe('completed');
          expect(result.decision).toMatchObject({ winnerEntryId: side ? 'b' : 'a' });
          break;
        }
        expect(result.status).toBe('in-progress');
        expect(result.decision).toBeNull();
      }
    }
  });
  it('waits on ties and only counts a game after adjudication', () => {
    const tied = recordGame(input(['0'], ['0'], 2), op);
    const pending = aggregateSeries('s', ['a', 'b'], 3, [game(0, 1), tied]);
    expect(pending).toMatchObject({ status: 'pending', wins: [1, 0], nextGameIndex: null });
    const adjudicated = adjudicateGame(tied, 1, 'a', op);
    expect(aggregateSeries('s', ['a', 'b'], 3, [game(0, 1), adjudicated]).status).toBe('completed');
    expect(aggregateSeries('s', ['a', 'b'], 3, [game(0, 1), revokeAdjudication(adjudicated, 2, op)]).status).toBe('pending');
  });
  it('rejects games after a pending game or after early completion', () => {
    expect(() => aggregateSeries('s', ['a', 'b'], 3, [recordGame(input(['0'], ['0']), op), game(0, 2)])).toThrow();
    expect(() => aggregateSeries('s', ['a', 'b'], 3, [game(0, 1), game(0, 2), game(1, 3)])).toThrow();
  });
  it('rejects duplicate IDs, gaps, wrong series, swapped entrants and invalid BO', () => {
    expect(() => aggregateSeries('s', ['a', 'b'], 3, [game(0, 2)])).toThrow();
    expect(() => aggregateSeries('other', ['a', 'b'], 3, [game(0, 1)])).toThrow();
    expect(() => aggregateSeries('s', ['b', 'a'], 3, [game(0, 1)])).toThrow();
    const duplicate = game(1, 2); duplicate.input.id = 'g1';
    expect(() => aggregateSeries('s', ['a', 'b'], 3, [game(0, 1), duplicate])).toThrow();
    expect(() => aggregateSeries('s', ['a', 'b'], 2 as 3, [])).toThrow();
  });
  it('is repeatable and does not mutate or sum raw point totals', () => {
    const games = [recordGame(input(['100'], ['0'], 1), op), recordGame(input(['0'], ['1'], 2), op), recordGame(input(['0'], ['1'], 3), op)];
    const before = JSON.stringify(games);
    const result = aggregateSeries('s', ['a', 'b'], 3, games);
    expect(result.decision).toMatchObject({ winnerEntryId: 'b' });
    expect(aggregateSeries('s', ['a', 'b'], 3, games)).toEqual(result);
    expect(JSON.stringify(games)).toBe(before);
    expect(aggregateSeries('s', ['a', 'b'], 5, [])).toMatchObject({ status: 'in-progress', wins: [0, 0], nextGameIndex: 1 });
  });
});
