import type { Pair } from '../../domain/models';
import type { SwissPairingPolicy, SwissStage, SwissStanding, SwissDrawProposal } from '../../domain/swiss';
import { calculateSwissStandings } from './standings';

export const PAIRING_ALGORITHM = { id: 'swiss-complete-matching', version: '1' } as const;

/** Exhaustive subset DP: minimum rematches over ALL legal perfect matchings.
 * At most 16 entries. Seed randomizes search order, not the safety constraints.
 * This is not a claim of a uniform distribution over all matchings.
 */
export function completeMatching(rows: SwissStanding[], policy: SwissPairingPolicy, seed: number) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('抽签种子无效');
  if (!rows.length || rows.length > 16 || rows.length % 2 || new Set(rows.map(r => r.entryId)).size !== rows.length) throw new Error('无法完整配对');
  const ordered = [...rows];
  let random = seed >>> 0;
  for (let i = ordered.length - 1; i > 0; i--) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(random / 0x100000000 * (i + 1));
    [ordered[i], ordered[j]] = [ordered[j]!, ordered[i]!];
  }
  const memo = new Map<number, { cost: number; pairs: Pair<string>[] }>();
  function solve(mask: number): { cost: number; pairs: Pair<string>[] } {
    if (!mask) return { cost: 0, pairs: [] };
    const cached = memo.get(mask); if (cached) return cached;
    const i = ordered.findIndex((_, index) => Boolean(mask & (1 << index)));
    const a = ordered[i]!;
    let best = { cost: Infinity, pairs: [] as Pair<string>[] };
    for (let j = i + 1; j < ordered.length; j++) {
      if (!(mask & (1 << j))) continue;
      const b = ordered[j]!;
      if (policy.recordMatching === 'same-record' && (a.wins !== b.wins || a.losses !== b.losses)) continue;
      const repeat = a.opponentIds.includes(b.entryId) || b.opponentIds.includes(a.entryId);
      if (repeat && policy.rematches === 'forbid') continue;
      const tail = solve(mask & ~(1 << i) & ~(1 << j));
      const cost = tail.cost + Number(repeat);
      if (cost < best.cost) best = { cost, pairs: [[a.entryId, b.entryId], ...tail.pairs] };
    }
    memo.set(mask, best); return best;
  }
  const result = solve((1 << ordered.length) - 1);
  if (!Number.isFinite(result.cost)) throw new Error('当前配对规则下不存在完整配对，不会自动跨战绩或放宽规则');
  const repeatedPairs = result.pairs.filter(([a, b]) => rows.find(r => r.entryId === a)!.opponentIds.includes(b)
    || rows.find(r => r.entryId === b)!.opponentIds.includes(a));
  return { pairs: result.pairs, repeatedPairs, minimumRematches: result.cost };
}

export function prepareSwissDraw(stage: SwissStage, roundNumber: number, id: string, at: string, seed: number) {
  if (roundNumber < 2) throw new Error('第一轮请手动配置');
  const previous = stage.rounds.filter(round => round.number < roundNumber);
  const rows = calculateSwissStandings(stage.entries, previous, stage.rules).filter(row => row.status === 'active');
  const matching = completeMatching(rows, stage.rules.pairing, seed);
  const proposal: SwissDrawProposal = {
    id, roundNumber, baseRevision: stage.revision, createdAt: at, method: 'external',
    algorithm: { ...PAIRING_ALGORITHM, seed: String(seed) },
    pairings: matching.pairs.map((entryIds, i) => ({ matchId: `${id}:R${roundNumber}M${i + 1}`, entryIds })),
  };
  return { proposal, ...matching };
}
