import { emptyWorkspace } from '../infrastructure/storage';
import { createComposed } from './registration';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { defaultSimulationConfig } from '../core/strength';
import type { GroupScoring } from '../groupStage/model';
export const at = '2026-11-04T08:00:00.000Z';
export function composedFixture(scoring: GroupScoring = { mode: 'bo', bestOf: 3 }, size = 4) {
  const w = emptyWorkspace(); w.regions = [{ id: 'cn', name: '中国', createdAt: at, updatedAt: at }];
  w.participants = Array.from({ length: size * 4 }, (_, i) => ({ id: 'p' + i, name: '测试战队' + i, attributes: {}, extensions: {}, regionId: 'cn' }));
  const e = createComposed(w, { id: 'combo', name: '组合验收', at, scoring, groups: ['A', 'B', 'C', 'D'].map((id, g) => ({ id, participantIds: w.participants.slice(g * size, (g + 1) * size).map(p => p.id) })), regionSeeds: {}, rules: { points: { win: 3, draw: 1, loss: 0 }, boRanking: 'wins', perGroup: { A: 2, B: 2, C: 2, D: 2 } }, playoffs: null });
  e.playoffs = { format: 'single-elimination-8', scoring: 'winner', series: { ...defaultSeriesConfig, defaultBestOf: 3 }, draw: 'group-seeded-avoid-rematch', simulation: defaultSimulationConfig({ entries: e.group.entries }) };
  return { w, e };
}
