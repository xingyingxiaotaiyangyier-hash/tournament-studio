import { describe, expect, it } from 'vitest';
import { singleElimination8 as template } from './single-elimination-8';

describe('eight entrant single elimination configuration', () => {
  it('contains seven distinct matches and each entrant seed exactly once', () => {
    expect(template.matches).toHaveLength(7);
    expect(new Set(template.matches.map(match => match.id)).size).toBe(7);
    const seeds = template.matches.flatMap(match => match.sources)
      .flatMap(source => source.kind === 'seed' ? [source.seed] : []);
    expect(seeds.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('places every match in exactly one matching round', () => {
    const rounds = template.stages.flatMap(stage => stage.rounds);
    expect(rounds.map(round => round.matchIds.length)).toEqual([4, 2, 1]);
    for (const match of template.matches) {
      const owners = rounds.filter(round => round.matchIds.includes(match.id));
      expect(owners).toHaveLength(1);
      expect(owners[0]?.id).toBe(match.roundId);
    }
  });

  it('has no missing dependencies, cycles or duplicated advancement routes', () => {
    const visited = new Set<string>();
    const consumed = new Set<string>();
    for (const match of template.matches) {
      for (const source of match.sources) {
        if (source.kind !== 'match-result') continue;
        expect(source.outcome).toBe('winner');
        expect(visited.has(source.matchId)).toBe(true);
        expect(consumed.has(source.matchId)).toBe(false);
        consumed.add(source.matchId);
      }
      visited.add(match.id);
    }
    expect([...visited].filter(id => !consumed.has(id))).toEqual(['M7']);
  });

  it('can produce one champion for all 128 possible match outcomes', () => {
    // Configuration traversal only; this is not a production advancement engine.
    for (let outcomes = 0; outcomes < 128; outcomes++) {
      const winners = new Map<string, number>();
      const eliminated = new Set<number>();
      template.matches.forEach((match, index) => {
        const entrants = match.sources.map(source => source.kind === 'seed'
          ? source.seed : winners.get(source.matchId));
        expect(entrants[0]).toBeDefined();
        expect(entrants[1]).toBeDefined();
        expect(entrants[0]).not.toBe(entrants[1]);
        entrants.forEach(entrant => expect(eliminated.has(entrant!)).toBe(false));
        const winningSide = (outcomes >> index) & 1;
        winners.set(match.id, entrants[winningSide]!);
        eliminated.add(entrants[1 - winningSide]!);
      });
      expect(eliminated.size).toBe(7);
      expect(eliminated.has(winners.get('M7')!)).toBe(false);
    }
  });
});
