import type { SlotSource, TournamentTemplate } from '../domain/models';

const seed = (value: number): SlotSource => ({ kind: 'seed', seed: value });
const winner = (n: number): SlotSource => ({ kind: 'match-result', matchId: `M${n}`, outcome: 'winner' });
const loser = (n: number): SlotSource => ({ kind: 'match-result', matchId: `M${n}`, outcome: 'loser' });

/** Unapproved candidates only. Not registered in the application or storage.
 * Sources define fixed edges; neither current entrants nor scores select a route.
 * Callers must explicitly choose a candidate. There is intentionally no default.
 */
export function modifiedDoubleElimination10(candidate: 'A' | 'B'): TournamentTemplate {
  if (candidate !== 'A' && candidate !== 'B') throw new Error('必须明确选择候选 A 或 B。');
  const rounds = [
    { id: 'play-in', name: '入围赛', matchIds: ['M1', 'M2'] },
    { id: 'wb-1', name: '胜者组八强', matchIds: ['M3', 'M4', 'M5', 'M6'] },
    { id: 'wb-2', name: '胜者组四强', matchIds: ['M7', 'M8'] },
    { id: 'wb-3', name: '胜者组决赛', matchIds: ['M9'] },
    { id: 'lb-1', name: '败者组第一轮', matchIds: ['M10', 'M11'] },
    { id: 'lb-2', name: '败者组第二轮', matchIds: ['M12', 'M13'] },
    { id: 'lb-3', name: '败者组第三轮', matchIds: ['M14', 'M15'] },
    { id: 'lb-4', name: '败者组合流', matchIds: ['M16'] },
    { id: 'lb-5', name: '败者组决赛', matchIds: ['M17'] },
    { id: 'grand-final', name: '总决赛（无重置，总决赛例外）', matchIds: ['M18'] },
  ];
  const sources: TournamentTemplate['matches'][number]['sources'][] = [
    [seed(8), seed(9)], [seed(7), seed(10)],
    [seed(1), winner(1)], [seed(4), seed(5)], [seed(3), seed(6)], [seed(2), winner(2)],
    [winner(3), winner(4)], [winner(5), winner(6)], [winner(7), winner(8)],
    [loser(1), loser(candidate === 'A' ? 5 : 4)],
    [loser(2), loser(candidate === 'A' ? 4 : 5)],
    [winner(10), loser(candidate === 'A' ? 6 : 3)],
    [winner(11), loser(candidate === 'A' ? 3 : 6)],
    [winner(12), loser(7)], [winner(13), loser(8)],
    [winner(14), winner(15)], [winner(16), loser(9)], [winner(9), winner(17)],
  ];
  return {
    id: `modified-double-elimination-10-candidate-${candidate.toLowerCase()}`,
    version: 1, name: `10 人改良双败（候选 ${candidate}，未启用）`, entrantCount: 10,
    stages: [{ id: 'knockout', name: '改良双败', rounds,
      format: { id: 'modified-double-elimination', version: 1,
        config: { grandFinalReset: false, grandFinalException: true } } }],
    matches: sources.map((pair, index) => {
      const id = `M${index + 1}`;
      return { id, roundId: rounds.find(round => round.matchIds.includes(id))!.id, sources: pair };
    }),
  };
}
