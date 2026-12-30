import { modifiedDoubleElimination10 } from './modified-double-elimination-10';
import type { TournamentTemplate } from '../domain/models';
import { defaultSeriesConfig, type SeriesConfig } from '../core/scorekeeping/config';

/** Approved A route. Candidate fixtures remain unchanged for historical comparison. */
const candidate = modifiedDoubleElimination10('A');
export const modifiedDoubleElimination10A: TournamentTemplate = {
  ...candidate, id: 'modified-double-elimination-10-a', name: '10 人改良双败淘汰赛（A）',
  stages: [
    { id: 'winners', name: '胜者组（含入围赛）', rounds: candidate.stages[0]!.rounds.slice(0, 4), format: candidate.stages[0]!.format },
    { id: 'losers', name: '败者组', rounds: candidate.stages[0]!.rounds.slice(4, 9), format: candidate.stages[0]!.format },
    { id: 'finals', name: '总决赛', rounds: candidate.stages[0]!.rounds.slice(9), format: candidate.stages[0]!.format },
  ],
};
export const doubleEliminationSeriesConfig: SeriesConfig = {
  ...structuredClone(defaultSeriesConfig), defaultBestOf: 1,
  stageBestOf: { losers: 3, finals: 5 }, matchBestOf: {},
};
