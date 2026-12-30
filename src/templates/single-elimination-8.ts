import type { SlotSource, TournamentTemplate } from '../domain/models';

const seed = (value: number): SlotSource => ({ kind: 'seed', seed: value });
const winner = (matchId: string): SlotSource => ({ kind: 'match-result', matchId, outcome: 'winner' });

/** A neutral configuration fixture, not an implemented advancement algorithm. */
export const singleElimination8: TournamentTemplate = {
  id: 'single-elimination-8',
  version: 1,
  name: '8 人单败淘汰赛',
  entrantCount: 8,
  stages: [{
    id: 'knockout',
    name: '淘汰赛',
    format: { id: 'single-elimination', version: 1, config: { thirdPlaceMatch: false } },
    rounds: [
      { id: 'quarterfinal', name: '四分之一决赛', matchIds: ['M1', 'M2', 'M3', 'M4'] },
      { id: 'semifinal', name: '半决赛', matchIds: ['M5', 'M6'] },
      { id: 'final', name: '决赛', matchIds: ['M7'] },
    ],
  }],
  matches: [
    { id: 'M1', roundId: 'quarterfinal', sources: [seed(1), seed(8)] },
    { id: 'M2', roundId: 'quarterfinal', sources: [seed(4), seed(5)] },
    { id: 'M3', roundId: 'quarterfinal', sources: [seed(3), seed(6)] },
    { id: 'M4', roundId: 'quarterfinal', sources: [seed(2), seed(7)] },
    { id: 'M5', roundId: 'semifinal', sources: [winner('M1'), winner('M2')] },
    { id: 'M6', roundId: 'semifinal', sources: [winner('M3'), winner('M4')] },
    { id: 'M7', roundId: 'final', sources: [winner('M5'), winner('M6')] },
  ],
};
