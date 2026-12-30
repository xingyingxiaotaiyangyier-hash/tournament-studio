import { describe, expect, it } from 'vitest';
import type { Extensions } from '../../domain/models';
import { recordGame } from '../scorekeeping/adjudication';
import { aggregateSeries } from '../scorekeeping/series';
import { applySwissDraw, setSwissMatchResult } from './state';
import { calculateSwissStandings } from './standings';
import { at, drawFixture, resultFixture, stageFixture } from './testFixtures';

describe('Swiss standings from series outcomes', () => {
  it('starts with sixteen active zero-record entries without mutating snapshots', () => {
    const stage = stageFixture();
    const before = JSON.stringify(stage);
    const rows = calculateSwissStandings(stage.entries, stage.rounds, stage.rules);
    expect(rows).toHaveLength(16);
    expect(rows.every(row => row.wins === 0 && row.losses === 0 && row.status === 'active')).toBe(true);
    rows[0]!.wins = 100;
    expect(JSON.stringify(stage)).toBe(before);
  });

  it.each([1, 3, 5])('reuses BO%s aggregation and counts one series win only', bestOf => {
    let stage = stageFixture();
    stage = applySwissDraw(stage, drawFixture(stage));
    const match = stage.rounds[0]!.matches[0]!;
    const games = [];
    for (let index = 1; index <= Math.floor(bestOf / 2) + 1; index++) {
      games.push(recordGame({ mode: 'winner', id: `game-${index}`, seriesId: match.matchId, index,
        entryIds: match.entryIds, winnerEntryId: match.entryIds[0] }, { actor: 'test', reason: '测试', at }));
      const summary = aggregateSeries(match.matchId, match.entryIds, bestOf, games);
      const result = { ...resultFixture(match), revision: index,
        payload: { games, bestOf, left: summary.wins[0], right: summary.wins[1] } as unknown as Extensions,
        decision: summary.decision ?? { status: 'pending' as const, reason: '尚未完成' } };
      stage = setSwissMatchResult(stage, match.matchId, result, stage.revision, at);
      const row = calculateSwissStandings(stage.entries, stage.rounds, stage.rules)[0]!;
      expect(row.wins).toBe(summary.status === 'completed' ? 1 : 0);
    }
    expect(calculateSwissStandings(stage.entries, stage.rounds, stage.rules)[1]!.losses).toBe(1);
  });

  it('does not count a pending decision, and recalculates after correction and undo', () => {
    let stage = stageFixture();
    stage = applySwissDraw(stage, drawFixture(stage));
    const match = stage.rounds[0]!.matches[0]!;
    stage = setSwissMatchResult(stage, match.matchId, { ...resultFixture(match), decision: { status: 'pending', reason: '待裁定' } }, stage.revision, at);
    expect(calculateSwissStandings(stage.entries, stage.rounds, stage.rules).every(row => !row.wins && !row.losses)).toBe(true);
    stage = setSwissMatchResult(stage, match.matchId, { ...resultFixture(match, 1), revision: 2 }, stage.revision, at);
    expect(calculateSwissStandings(stage.entries, stage.rounds, stage.rules)[1]!.wins).toBe(1);
    stage = setSwissMatchResult(stage, match.matchId, { ...resultFixture(match), revision: 3 }, stage.revision, at);
    const corrected = calculateSwissStandings(stage.entries, stage.rounds, stage.rules);
    expect(corrected[0]!.wins).toBe(1);
    expect(corrected[1]!.wins).toBe(0);
    stage = setSwissMatchResult(stage, match.matchId, null, stage.revision, at);
    expect(calculateSwissStandings(stage.entries, stage.rounds, stage.rules)[0]!.wins).toBe(0);
  });

  it.each(['duplicate-match', 'duplicate-entry', 'missing-entry', 'unknown-entry', 'invalid-winner', 'wrong-match', 'round-gap', 'unfinished-previous'])(
    'rejects malformed standings input: %s', problem => {
      const initial = stageFixture();
      const stage = applySwissDraw(initial, drawFixture(initial));
      const round = stage.rounds[0]!;
      const match = round.matches[0]!;
      if (problem === 'duplicate-match') round.matches[1]!.matchId = match.matchId;
      if (problem === 'duplicate-entry') round.matches[1]!.entryIds = match.entryIds;
      if (problem === 'missing-entry') round.matches.pop();
      if (problem === 'unknown-entry') match.entryIds = ['missing', match.entryIds[1]];
      if (problem === 'invalid-winner') match.result = { ...resultFixture(match), decision: { status: 'decided', winnerEntryId: 'missing', loserEntryId: match.entryIds[1] } };
      if (problem === 'wrong-match') match.result = { ...resultFixture(match), matchId: 'wrong' };
      if (problem === 'round-gap') round.number = 2;
      if (problem === 'unfinished-previous') stage.rounds.push({ ...structuredClone(round), number: 2 });
      expect(() => calculateSwissStandings(stage.entries, stage.rounds, stage.rules)).toThrow();
    });
});
