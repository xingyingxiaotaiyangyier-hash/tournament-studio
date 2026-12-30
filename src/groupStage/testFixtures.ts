import { emptyWorkspace } from '../infrastructure/storage';
import { emptyMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import { createSwissEvent } from '../application/swissActions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { attachRegisteredGroupStage } from './registration';
import type { GroupScoring } from './model';
const at = '2026-11-04T01:00:00.000Z';
export function fixture(scoring: GroupScoring = { mode: 'score', draws: 'allowed' }) {
  const workspace = emptyWorkspace();
  workspace.regions = ['中国', '欧洲'].map((name, i) => ({ id: 'r' + i, name, createdAt: at, updatedAt: at }));
  workspace.participants = Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i, name: '档案队伍' + i, avatarUrl: 'https://example.invalid/' + i + '.png', attributes: {}, extensions: {}, ...(i < 6 ? { regionId: 'r' + (i % 2) } : {}) }));
  const parent = createSwissEvent('parent', '内部阶段所属赛事', workspace.participants, 'winner', defaultSeriesConfig, at, undefined, 8, undefined, workspace.regions);
  const multi = { ...emptyMultiStageWorkspace(), events: [parent], activeEventId: parent.id };
  const next = attachRegisteredGroupStage(workspace, multi, { id: 'group-stage', parentEventId: parent.id, name: '内部单循环', at, scoring,
    groups: ['A', 'B', 'C', 'D'].map((id, i) => ({ id, participantIds: ['p' + (i * 2), 'p' + (i * 2 + 1)] })), regionSeeds: { p0: 1, p1: 2 } });
  return { workspace, multi: next, parent, stage: next.groupStages![0]! };
}
