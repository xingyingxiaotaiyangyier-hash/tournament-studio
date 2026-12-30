import { describe, expect, it } from 'vitest';
import type { Tournament } from '../domain/models';
import { champion, rebuildTournament } from '../core/engine';
import { integerScoreRef } from '../core/scoring';
import { prepareScore } from '../application/actions';
import { modifiedDoubleElimination10 } from './modified-double-elimination-10';

const now = '2026-10-11T00:00:00.000Z';
function fixture(candidate: 'A' | 'B'): Tournament {
  const template = modifiedDoubleElimination10(candidate);
  return rebuildTournament({ schemaVersion: 1, id: 'isolated-test', name: '测试', status: 'active',
    entries: Array.from({ length: 10 }, (_, i) => ({ id: `opaque-${100 - i}`, participantId: `p${i}`,
      displayName: '相同显示名', seed: i + 1 })), template, scoring: integerScoreRef,
    matches: template.matches.map(match => ({ ...match, entryIds: [null, null], status: 'blocked', games: [], result: null })),
    history: [], createdAt: now, updatedAt: now });
}
const orders = [Array.from({ length: 18 }, (_, i) => i + 1), [2, 1, 5, 4, 6, 3, 11, 10, 8, 7, 13, 12, 9, 15, 14, 16, 17, 18]];

describe.each(['A', 'B'] as const)('ten-entry candidate %s (not enabled)', candidate => {
  it('uses each seed and result outlet once, with forward-only dependencies and no reset', () => {
    const template = modifiedDoubleElimination10(candidate);
    const outlets: string[] = [];
    template.matches.forEach((match, index) => {
      expect(match.id).toBe(`M${index + 1}`);
      match.sources.forEach(source => {
        if (source.kind === 'seed') outlets.push(`S${source.seed}`);
        else {
          expect(Number(source.matchId.slice(1))).toBeLessThan(index + 1);
          outlets.push(`${source.outcome === 'winner' ? 'W' : 'L'}${source.matchId.slice(1)}`);
        }
      });
    });
    expect(outlets.sort()).toEqual([
      ...Array.from({ length: 10 }, (_, i) => `S${i + 1}`),
      ...Array.from({ length: 17 }, (_, i) => `W${i + 1}`),
      ...Array.from({ length: 9 }, (_, i) => `L${i + 1}`),
    ].sort());
    expect(template.matches).toHaveLength(18);
    expect(template.stages[0]!.format.config.grandFinalReset).toBe(false);
  });

  it('always drops M3/M6 losers into round two, regardless of high seed or play-in winner identity', () => {
    for (let bits = 0; bits < 64; bits++) {
      let tournament = fixture(candidate);
      for (let n = 1; n <= 6; n++) {
        const side = (bits >> (n - 1)) & 1;
        tournament = prepareScore(tournament, `M${n}`, side ? '0' : '1', side ? '1' : '0', now).next;
      }
      for (const [source, target] of [[3, candidate === 'A' ? 13 : 12], [6, candidate === 'A' ? 12 : 13]]) {
        const decision = tournament.matches[source! - 1]!.result!.decision;
        if (decision.status !== 'decided') throw new Error('missing decision');
        expect(tournament.matches[target! - 1]!.entryIds[1]).toBe(decision.loserEntryId);
        expect(tournament.matches[target! - 1]!.roundId).toBe('lb-2');
        expect(tournament.matches.slice(9, 11).flatMap(match => match.entryIds)).not.toContain(decision.loserEntryId);
      }
    }
  });

  it('runs all 262144 outcomes in two legal schedules, preserving loss eligibility and unique live seats', () => {
    const template = modifiedDoubleElimination10(candidate);
    const sources = template.matches.map(match => match.sources.map(source => source.kind === 'seed'
      ? { seed: source.seed, match: -1, side: 0 }
      : { seed: 0, match: Number(source.matchId.slice(1)) - 1, side: source.outcome === 'winner' ? 0 : 1 }));
    let earliestRematch = 19;
    for (const order of orders) for (let bits = 0; bits < 262144; bits++) {
      const results = new Int8Array(36);
      const losses = new Int8Array(11);
      const played = new Uint8Array(121);
      const completed = new Uint8Array(18);
      for (const n of order) {
        const index = n - 1;
        const [a, b] = sources[index]!.map(source => source.seed || results[source.match * 2 + source.side]!);
        if (!a || !b || a === b) throw new Error(`invalid seats ${candidate}/${bits}/M${n}`);
        if (n <= 9 ? losses[a] !== 0 || losses[b] !== 0 : n <= 17
          ? losses[a] !== 1 || losses[b] !== 1 : losses[a] !== 0 || losses[b] !== 1) throw new Error('invalid loss eligibility');
        const pair = Math.min(a, b) * 11 + Math.max(a, b);
        if (played[pair]) earliestRematch = Math.min(earliestRematch, n);
        played[pair] = 1;
        const side = (bits >> index) & 1;
        const winner = side ? b : a;
        const loser = side ? a : b;
        results[index * 2] = winner;
        results[index * 2 + 1] = loser;
        losses[loser] = losses[loser]! + 1;
        completed[index] = 1;
        // A known participant must not occupy two unfinished matches, even if blocked.
        const occupied = new Uint8Array(11);
        sources.forEach((pair, matchIndex) => {
          if (completed[matchIndex]) return;
          pair.forEach(source => {
            const entry = source.seed || results[source.match * 2 + source.side]!;
            if (entry && (occupied[entry] || losses[entry]! >= 2)) throw new Error('duplicate or eliminated live seat');
            if (entry) occupied[entry] = 1;
          });
        });
      }
      const winner = results[34]!;
      const runnerUp = results[35]!;
      for (let seed = 1; seed <= 10; seed++) {
        const expected = seed === winner ? ((bits >> 17) & 1) : seed === runnerUp ? 2 - ((bits >> 17) & 1) : 2;
        if (losses[seed] !== expected) throw new Error('invalid final losses');
      }
    }
    expect(earliestRematch).toBe(candidate === 'A' ? 14 : 12);
  }, 60000);

  it('executes complete events through the existing engine and restores JSON snapshots', () => {
    for (let bits = 0; bits < 32; bits++) {
      let tournament = fixture(candidate);
      for (const n of orders[bits % 2]!) {
        const side = (bits >> ((n - 1) % 5)) & 1;
        tournament = prepareScore(tournament, `M${n}`, side ? '0' : '1', side ? '1' : '0', now).next;
      }
      expect(tournament.status).toBe('completed');
      expect(champion(tournament)?.id).toBeDefined();
      expect(rebuildTournament(JSON.parse(JSON.stringify(tournament)))).toEqual(tournament);
    }
  });

  it('invalidates both winner and loser descendants when M3 changes or becomes pending', () => {
    let tournament = fixture(candidate);
    for (let n = 1; n <= 18; n++) tournament = prepareScore(tournament, `M${n}`, '1', '0', now).next;
    const saved = JSON.stringify(tournament);
    for (const right of ['2', '1']) {
      const change = prepareScore(tournament, 'M3', '1', right, now);
      const target = candidate === 'A' ? 'M13' : 'M12';
      expect(change.invalidatedMatchIds).toContain(target);
      expect(change.invalidatedMatchIds).toContain('M7');
      expect(change.invalidatedMatchIds).toContain('M18');
      expect(change.next.matches.find(match => match.id === target)!.result).toBeNull();
      expect(change.next.matches[9]!.result).toEqual(tournament.matches[9]!.result);
      expect(champion(change.next)).toBeUndefined();
      if (right === '1') expect(change.next.matches.find(match => match.id === target)!.entryIds[1]).toBeNull();
    }
    expect(JSON.stringify(tournament)).toBe(saved);
  });
});
