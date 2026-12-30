import { describe, expect, it } from 'vitest';
import type { SwissStanding } from '../../domain/swiss';
import { completeMatching } from './pairing';

const policy = { recordMatching: 'same-record', rematches: 'require-confirmation' } as const;
const rows = (): SwissStanding[] => ['a', 'b', 'c', 'd'].map(entryId => ({ entryId, wins: 1, losses: 1, status: 'active', opponentIds: [] }));
describe('complete Swiss pairing search', () => {
  it('finds a non-greedy perfect matching', () => {
    const input = rows();
    input[0]!.opponentIds = ['d']; input[1]!.opponentIds = ['c']; input[2]!.opponentIds = ['b', 'd']; input[3]!.opponentIds = ['a', 'c'];
    const result = completeMatching(input, policy, 42);
    expect(result.minimumRematches).toBe(0);
    expect(result.pairs.map(p => [...p].sort().join('')).sort()).toEqual(['ac', 'bd']);
  });
  it('matches an independent oracle for all 64 four-entry repeat graphs', () => {
    const edges = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
    const all = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
    for (let mask = 0; mask < 64; mask++) {
      const input = rows();
      edges.forEach(([a, b], i) => { if (mask & (1 << i)) { input[a!]!.opponentIds.push(input[b!]!.entryId); input[b!]!.opponentIds.push(input[a!]!.entryId); } });
      const expected = Math.min(...all.map(pairs => pairs.reduce((n, [a, b]) => n + Number(input[a!]!.opponentIds.includes(input[b!]!.entryId)), 0)));
      expect(completeMatching(input, policy, mask).minimumRematches).toBe(expected);
    }
  });
  it('replays a seed deterministically without mutating standings', () => {
    const input = rows(), before = JSON.stringify(input);
    expect(completeMatching(input, policy, 1)).toEqual(completeMatching(input, policy, 1));
    expect(JSON.stringify(input)).toBe(before);
  });
  it('reports the minimum necessary repeats, never an unconfirmed fallback', () => {
    const input = rows(); input.forEach(row => { row.opponentIds = input.filter(r => r !== row).map(r => r.entryId); });
    expect(completeMatching(input, policy, 0).minimumRematches).toBe(2);
    expect(() => completeMatching(input, { ...policy, rematches: 'forbid' }, 0)).toThrow('不存在完整配对');
  });
  it('does not silently cross record groups and retains explicit alternate policy', () => {
    const input = rows(); input[0]!.wins = 2;
    expect(() => completeMatching(input, policy, 1)).toThrow('不会自动跨战绩');
    expect(completeMatching(input, { ...policy, recordMatching: 'any-record' }, 1).pairs).toHaveLength(2);
  });
  it.each([-1, 1.5, NaN, Infinity, 4294967296])('rejects invalid seed %s', seed => expect(() => completeMatching(rows(), policy, seed)).toThrow());
});
