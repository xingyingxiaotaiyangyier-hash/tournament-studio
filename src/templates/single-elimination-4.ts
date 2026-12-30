import type { TournamentTemplate } from '../domain/models';

/** Four qualified Swiss entries; seating is assigned by the confirmed random draw. */
export const singleElimination4: TournamentTemplate = {
  id: 'single-elimination-4', version: 1, name: '4 人单败淘汰赛', entrantCount: 4,
  stages: [{ id: 'knockout', name: '淘汰赛',
    format: { id: 'single-elimination', version: 1, config: { thirdPlaceMatch: false } },
    rounds: [
      { id: 'semifinal', name: '半决赛', matchIds: ['M1', 'M2'] },
      { id: 'final', name: '决赛', matchIds: ['M3'] },
    ],
  }],
  matches: [
    { id: 'M1', roundId: 'semifinal', sources: [{ kind: 'seed', seed: 1 }, { kind: 'seed', seed: 4 }] },
    { id: 'M2', roundId: 'semifinal', sources: [{ kind: 'seed', seed: 2 }, { kind: 'seed', seed: 3 }] },
    { id: 'M3', roundId: 'final', sources: [{ kind: 'match-result', matchId: 'M1', outcome: 'winner' }, { kind: 'match-result', matchId: 'M2', outcome: 'winner' }] },
  ],
};
