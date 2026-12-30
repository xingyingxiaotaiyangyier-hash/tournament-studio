/** Deterministic test data only; not imported by application/state code. */
import type { MatchResult, TournamentEntry } from '../../domain/models';
import type { SwissDrawProposal, SwissMatch, SwissStage, SwissStanding } from '../../domain/swiss';
import { calculateSwissStandings } from './standings';
import { applySwissDraw, createSwissStage, setSwissMatchResult } from './state';

export const at = '2026-10-14T08:00:00.000Z';
export const entries = (): TournamentEntry[] => Array.from({ length: 16 }, (_, index) => ({
  id: `e${index + 1}`, participantId: `p${index + 1}`, displayName: `选手 ${index + 1}`, seed: index + 1,
}));
export const stageFixture = () => createSwissStage('swiss', entries(), at);

// Test-only search supplies valid fixtures; production pairing is explicitly deferred.
function fixturePairs(rows: SwissStanding[]): [string, string][] | null {
  if (!rows.length) return [];
  const [first, ...rest] = rows;
  for (const other of rest) {
    if (first!.opponentIds.includes(other.entryId)) continue;
    const tail = fixturePairs(rest.filter(row => row !== other));
    if (tail) return [[first!.entryId, other.entryId], ...tail];
  }
  return null;
}

export function drawFixture(stage: SwissStage, roundNumber = stage.rounds.length + 1): SwissDrawProposal {
  const rounds = stage.rounds.filter(round => round.number < roundNumber);
  const rows = calculateSwissStandings(stage.entries, rounds, stage.rules).filter(row => row.status === 'active');
  const groups = new Map<string, SwissStanding[]>();
  for (const row of rows) {
    const key = `${row.wins}:${row.losses}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const id = `draw-${stage.revision}-${roundNumber}`;
  return {
    id, roundNumber, baseRevision: stage.revision, createdAt: at, method: 'manual',
    pairings: [...groups.values()].flatMap(group => {
      const pairs = fixturePairs(group);
      if (!pairs) throw new Error('测试夹具没有无重赛配对');
      return pairs;
    }).map((entryIds, index) => ({ matchId: `${id}:M${index + 1}`, entryIds })),
  };
}

export function resultFixture(match: SwissMatch, side: 0 | 1 = 0): MatchResult {
  const revision = (match.result?.revision ?? 0) + 1;
  return {
    id: `${match.matchId}:r${revision}`, matchId: match.matchId, entryIds: match.entryIds,
    scoring: { id: 'integer-score', version: 1, config: {} }, payload: { left: side ? 0 : 1, right: side ? 1 : 0 },
    decision: { status: 'decided', winnerEntryId: match.entryIds[side], loserEntryId: match.entryIds[1 - side]! },
    origin: 'manual', recordedAt: at, revision,
  };
}

export function finishRound(stage: SwissStage, side: 0 | 1 = 0): SwissStage {
  for (const match of stage.rounds.at(-1)!.matches) {
    stage = setSwissMatchResult(stage, match.matchId, resultFixture(match, side), stage.revision, at);
  }
  return stage;
}

export const completedFirstRound = () => finishRound(applySwissDraw(stageFixture(), drawFixture(stageFixture())));
