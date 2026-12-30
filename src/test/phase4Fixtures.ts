import { createSwissEvent, appendSwissAction, replaySwissEvent } from '../application/swissActions';
import { createRegisteredTournament } from '../application/actions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { defaultSimulationConfig, type SimulationConfig } from '../core/strength';
import { emptyWorkspace } from '../infrastructure/storage';
import { prepareSwissDraw } from '../core/swiss/pairing';
import type { SwissEvent, SwissEventAction } from '../domain/swissEvent';

export const at = '2026-10-16T01:00:00.000Z';
export const people = Array.from({ length: 16 }, (_, i) => ({ id: `p${i}`, name: `测试队${i + 1}`, attributes: {}, extensions: {} }));
export const act = (e: SwissEvent, action: SwissEventAction) => appendSwissAction(e, e.actions.length, action);
export function swissFixture(mode: SimulationConfig['mode'] = 'random', scoringMode: 'score' | 'winner' = 'winner', normal = 3, decisive = 5) {
  let e = createSwissEvent('phase4', '多阶段测试', people, scoringMode, structuredClone(defaultSeriesConfig), at, { normal, decisive });
  const config: SimulationConfig = { ...defaultSimulationConfig(e), version: 2, mode, grades: Object.fromEntries(e.entries.map((p, i) => [p.id, i % 2 ? 'C' : 'S'])) };
  config.ratings[e.entries[0]!.id] = 1900;
  e = act(e, { type: 'simulation-configure', config, at });
  return act(e, { type: 'draw', proposal: { id: 'first', roundNumber: 1, baseRevision: 0, createdAt: at, method: 'manual', pairings: Array.from({ length: 8 }, (_, i) => ({ matchId: `R1M${i + 1}`, entryIds: [e.entries[2 * i]!.id, e.entries[2 * i + 1]!.id] })) } });
}
export function finishSwiss(e: SwissEvent) {
  for (let n = 1; n <= 5; n++) {
    for (const m of replaySwissEvent(e).event.swiss.rounds.at(-1)!.matches) e = act(e, { type: 'simulation', roundNumber: n, matchId: m.matchId, mode: 'match', seed: 0xcafe0000 + e.actions.length, at });
    if (n < 5) {
      const draw = prepareSwissDraw(replaySwissEvent(e).event.swiss, n + 1, `round-${n + 1}`, at, 70 + n);
      if (draw.minimumRematches) draw.proposal.rematchConfirmation = { entryPairs: draw.repeatedPairs, reason: '完整搜索后测试确认', unavoidableReason: '最少重赛数已验证', confirmedBy: 'test', confirmedAt: at };
      e = act(e, { type: 'draw', proposal: draw.proposal });
    }
  }
  return e;
}
export function legacyFixture() {
  const s = emptyWorkspace(); s.participants = structuredClone(people); s.registration = people.slice(0, 8).map(p => p.id);
  return createRegisteredTournament(s, 'old-event', '旧赛事', at, defaultSeriesConfig);
}
