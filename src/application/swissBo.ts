import type { SwissEvent, SwissEventView } from '../domain/swissEvent';
import { calculateSwissStandings } from '../core/swiss/standings';

export function swissMatchBo(source: SwissEvent, view: SwissEventView, roundNumber: number, matchId: string) {
  const stage = view.event.swiss;
  const match = stage.rounds.find(r => r.number === roundNumber)?.matches.find(m => m.matchId === matchId);
  if (!match) throw new Error('比赛不存在');
  const before = calculateSwissStandings(stage.entries, stage.rounds.filter(r => r.number < roundNumber), stage.rules);
  const decisive = before.some(r => match.entryIds.includes(r.entryId) && (r.wins >= stage.rules.winsToQualify - 1 || r.losses >= stage.rules.lossesToEliminate - 1));
  return { decisive, bestOf: source.swissBo?.[decisive ? 'decisive' : 'normal'] ?? source.seriesConfig.defaultBestOf };
}
