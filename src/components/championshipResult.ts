import type { Tournament } from '../domain/models';
import { champion } from '../core/engine';
import { aggregateSeries } from '../core/scorekeeping/series';
import { seriesPayload } from '../application/seriesActions';

/** Find the unique terminal match from actual dependencies (display only). */
export function finalMatch(event: Tournament) {
  const consumed = new Set(event.matches.flatMap(m => m.sources.flatMap(s => s.kind === 'match-result' ? [s.matchId] : [])));
  const finals = event.matches.filter(m => !consumed.has(m.id));
  return finals.length === 1 ? finals[0] : undefined;
}

/** Read-only presentation. Find the unique terminal match from actual dependencies. */
export function championshipResult(event: Tournament): string | null {
  if (event.status !== 'completed') return null;
  const final = finalMatch(event);
  if (!final) return null;
  const result = final.result;
  if (final.status !== 'completed' || !result || result.decision.status !== 'decided' || JSON.stringify(final.entryIds) !== JSON.stringify(result.entryIds)) return null;
  if (result.scoring.id !== (event.seriesConfig ? 'game-series' : 'integer-score') || result.scoring.version !== 1) return null;
  const winner = champion(event);
  const runnerUp = event.entries.find(e => result.decision.status === 'decided' && e.id === result.decision.loserEntryId);
  if (!winner || !runnerUp || winner.id !== result.decision.winnerEntryId || winner.id === runnerUp.id) return null;
  let scores = [result.payload.left, result.payload.right];
  try {
    if (event.seriesConfig) {
      const payload = seriesPayload(result), summary = aggregateSeries(final.id, result.entryIds, payload.bestOf, payload.games);
      if (summary.decision?.status !== 'decided' || summary.decision.winnerEntryId !== winner.id
        || summary.wins[0] !== payload.left || summary.wins[1] !== payload.right) return null;
      scores = [...summary.wins];
    }
  } catch { return null; }
  if (!scores.every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) return null;
  const winnerSide = result.entryIds.indexOf(winner.id), loserSide = result.entryIds.indexOf(runnerUp.id);
  if (winnerSide < 0 || loserSide < 0 || Number(scores[winnerSide]) <= Number(scores[loserSide])) return null;
  return `[${winner.displayName} ${scores[winnerSide]}:${scores[loserSide]} ${runnerUp.displayName}]`;
}
