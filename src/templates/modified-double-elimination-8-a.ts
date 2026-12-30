import type { SlotSource, TournamentTemplate } from '../domain/models';
import { defaultSeriesConfig, type SeriesConfig } from '../core/scorekeeping/config';

const seed = (seed: number): SlotSource => ({ kind: 'seed', seed });
const win = (matchId: string): SlotSource => ({ kind: 'match-result', matchId, outcome: 'winner' });
const lose = (matchId: string): SlotSource => ({ kind: 'match-result', matchId, outcome: 'loser' });
const format = { id: 'modified-double-elimination', version: 1,
  config: { grandFinalReset: false, grandFinalException: true, sequentialExecution: true } };

/** matches is the execution order; stage rounds independently define visual order. */
export const modifiedDoubleElimination8A: TournamentTemplate = {
  id: 'modified-double-elimination-8-a', version: 1, name: '8 人改良双败淘汰赛（A）', entrantCount: 8,
  stages: [
    { id: 'winners', name: '胜者组', format, rounds: [
      { id: 'wb-1', name: '胜者组第一轮', matchIds: ['W1', 'W2', 'W3', 'W4'] },
      { id: 'wb-2', name: '胜者组半决赛', matchIds: ['W5', 'W6'] },
      { id: 'wb-3', name: '胜者组决赛', matchIds: ['W7'] },
    ] },
    { id: 'losers', name: '败者组', format, rounds: [
      { id: 'lb-1', name: '败者组第一轮', matchIds: ['L1', 'L2'] },
      { id: 'lb-2', name: '败者组第二轮', matchIds: ['L3', 'L4'] },
      { id: 'lb-3', name: '败者组第三轮', matchIds: ['L5'] },
      { id: 'lb-4', name: '败者组决赛', matchIds: ['L6'] },
    ] },
    { id: 'finals', name: '总决赛', format, rounds: [
      { id: 'grand-final', name: '总决赛（无重置，总决赛例外）', matchIds: ['GF'] },
    ] },
  ],
  matches: [
    { id: 'W1', roundId: 'wb-1', sources: [seed(1), seed(8)] },
    { id: 'W2', roundId: 'wb-1', sources: [seed(4), seed(5)] },
    { id: 'W3', roundId: 'wb-1', sources: [seed(3), seed(6)] },
    { id: 'W4', roundId: 'wb-1', sources: [seed(2), seed(7)] },
    { id: 'W5', roundId: 'wb-2', sources: [win('W1'), win('W2')] },
    { id: 'W6', roundId: 'wb-2', sources: [win('W3'), win('W4')] },
    { id: 'L1', roundId: 'lb-1', sources: [lose('W1'), lose('W2')] },
    { id: 'L2', roundId: 'lb-1', sources: [lose('W3'), lose('W4')] },
    { id: 'L3', roundId: 'lb-2', sources: [lose('W5'), win('L2')] },
    { id: 'L4', roundId: 'lb-2', sources: [lose('W6'), win('L1')] },
    { id: 'W7', roundId: 'wb-3', sources: [win('W5'), win('W6')] },
    { id: 'L5', roundId: 'lb-3', sources: [win('L3'), win('L4')] },
    { id: 'L6', roundId: 'lb-4', sources: [lose('W7'), win('L5')] },
    { id: 'GF', roundId: 'grand-final', sources: [win('W7'), win('L6')] },
  ],
};

export const eightDoubleSeriesConfig: SeriesConfig = {
  ...structuredClone(defaultSeriesConfig), defaultBestOf: 1, stageBestOf: { losers: 3, finals: 5 }, matchBestOf: {},
};
