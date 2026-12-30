import { expect, it } from 'vitest';
import { modifiedDoubleElimination10A } from './modified-double-elimination-10-a';

it('approved A never repeats an opponent pair in either of the first two loser rounds', () => {
  const template = modifiedDoubleElimination10A;
  const earlyRounds = template.stages.find(stage => stage.id === 'losers')!.rounds.slice(0, 2);
  expect(earlyRounds.map(round => round.matchIds)).toEqual([['M10', 'M11'], ['M12', 'M13']]);
  const targets = new Set(earlyRounds.flatMap(round => round.matchIds));
  const checked = new Map([...targets].map(id => [id, 0]));
  // Later results cannot change earlier entrants. Cover every M1–M13 outcome prefix.
  // Compare unordered pairs against every earlier match, not just loser matches.
  for (let bits = 0; bits < 2 ** 13; bits++) {
    const results = new Map<string, { winner: number; loser: number }>();
    const previousPairs = new Set<string>();
    for (const [index, match] of template.matches.slice(0, 13).entries()) {
      const entrants = match.sources.map(source => source.kind === 'seed' ? source.seed : results.get(source.matchId)![source.outcome]);
      const [left, right] = entrants as [number, number];
      if (!left || !right || left === right) throw new Error(`Invalid participants at ${match.id}, prefix ${bits}`);
      const pair = [left, right].sort((a, b) => a - b).join(':');
      if (targets.has(match.id)) {
        if (previousPairs.has(pair)) throw new Error(`Early rematch at ${match.id}, prefix ${bits}, pair ${pair}`);
        checked.set(match.id, checked.get(match.id)! + 1);
      }
      previousPairs.add(pair);
      results.set(match.id, (bits >> index) & 1 ? { winner: right, loser: left } : { winner: left, loser: right });
    }
  }
  expect(Object.fromEntries(checked)).toEqual({ M10: 8192, M11: 8192, M12: 8192, M13: 8192 });
});
