import { describe, expect, it } from 'vitest';
import { championshipResult } from './championshipResult';
import { createTournament } from '../core/engine';
import { integerScoreRef } from '../core/scoring';
import { prepareScore } from '../application/actions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { prepareSimulation } from '../application/simulation';
import { prepareSeriesChange } from '../application/seriesActions';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
const at = '2026-10-13T10:00:00.000Z';
describe('championship banner result', () => {
  for (const template of [singleElimination8, modifiedDoubleElimination8A, modifiedDoubleElimination10A]) {
    for (const mode of ['legacy', 'score', 'winner'] as const) it(`${template.id} ${mode}: either finalist wins with champion on the left`, () => {
      for (const winnerSide of [0, 1]) {
        let event = createTournament('banner', '横幅测试', Array.from({ length: template.entrantCount }, (_, i) => ({ id: `e${i}`, participantId: `p${i}`, displayName: `队${i}`, seed: i + 1 })), integerScoreRef, at, template);
        if (mode !== 'legacy') { event.seriesConfig = { ...structuredClone(defaultSeriesConfig), defaultBestOf: 5 }; if (mode === 'winner') event.scoringMode = 'winner'; }
        expect(championshipResult(event)).toBeNull();
        const finalId = template.matches.at(-1)!.id;
        for (const m of template.matches.slice(0, -1)) event = prepareSimulation(event, m.id, false, () => 0.1, at).next;
        if (mode === 'legacy') event = prepareScore(event, finalId, winnerSide === 0 ? '3' : '2', winnerSide === 1 ? '3' : '2', at).next;
        else for (const side of [1 - winnerSide, winnerSide, 1 - winnerSide, winnerSide, winnerSide]) {
          const m = event.matches.find(m => m.id === finalId)!;
          event = prepareSeriesChange(event, finalId, mode === 'winner' ? { kind: 'record-winner', winnerEntryId: m.entryIds[side]!, expectedMatchRevision: m.result?.revision ?? 0 } : { kind: 'record', scores: [[side === 0 ? '80' : '20'], [side === 1 ? '80' : '20']] }, { at, actor: '裁判', reason: '真实比分' }).next;
        }
        const pair = event.matches.at(-1)!.entryIds.map(id => event.entries.find(e => e.id === id)!.displayName);
        expect(championshipResult(event)).toBe(`[${pair[winnerSide]} 3:2 ${pair[1 - winnerSide]}]`);
        const invalid = structuredClone(event); delete invalid.matches.at(-1)!.result!.payload.left;
        expect(championshipResult(invalid)).toBeNull();
        event.status = 'active'; expect(championshipResult(event)).toBeNull();
      }
    });
  }
});
