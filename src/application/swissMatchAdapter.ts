import { carryForm } from '../circuit/form';
import type { Tournament, TournamentTemplate } from '../domain/models';
import type { SwissEvent, SwissEventView } from '../domain/swissEvent';
import { createTournament, rebuildTournament } from '../core/engine';
import { seriesScoreRef } from './seriesActions';
import { swissMatchBo } from './swissBo';
import { applyStageStrength } from './multiStageStrength';

/** Ephemeral view only. No new advancement or scoring engine and no stored copies. */
export function swissRoundTournament(source: SwissEvent, view: SwissEventView, roundNumber: number): Tournament {
  if (view.roundTournaments?.[roundNumber]) return structuredClone(view.roundTournaments[roundNumber]);
  const round = view.event.swiss.rounds.find(r => r.number === roundNumber);
  if (!round) throw new Error('轮次不存在');
  const roundId = `swiss-round-${roundNumber}`;
  const template: TournamentTemplate = {
    id: 'swiss-round-adapter', version: 1, name: `瑞士轮第 ${roundNumber} 轮`, entrantCount: source.entries.length,
    stages: [{ id: 'swiss', name: '瑞士轮', format: { id: 'independent-matches', version: 1, config: {} },
      rounds: [{ id: roundId, name: `第 ${roundNumber} 轮`, matchIds: round.matches.map(m => m.matchId) }] }],
    matches: round.matches.map(match => ({ id: match.matchId, roundId,
      sources: [
        { kind: 'seed', seed: source.entries.find(e => e.id === match.entryIds[0])!.seed },
        { kind: 'seed', seed: source.entries.find(e => e.id === match.entryIds[1])!.seed },
      ] })),
  };
  const tournament = createTournament(`${source.id}:round:${roundNumber}`, source.name, source.entries, seriesScoreRef, source.createdAt, template);
  tournament.scoringMode = source.scoringMode;
  tournament.seriesConfig = structuredClone(source.seriesConfig);
  if (source.swissBo) tournament.seriesConfig.matchBestOf = Object.fromEntries(round.matches.map(m => [m.matchId, swissMatchBo(source, view, roundNumber, m.matchId).bestOf]));
  tournament.history = view.history.filter(h => round.matches.some(m => m.matchId === h.matchId));
  tournament.matches = tournament.matches.map(match => ({ ...match, result: structuredClone(round.matches.find(m => m.matchId === match.id)!.result) }));
  const rebuilt = rebuildTournament(tournament);
  return view.simulationConfig ? applyStageStrength(rebuilt, carryForm(view.simulationConfig, Object.entries(view.roundTournaments??{}).filter(([n])=>Number(n)<roundNumber).map(([,t])=>t)), round.startedAt ?? source.createdAt) : rebuilt;
}
