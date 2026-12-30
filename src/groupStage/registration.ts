import type { Workspace } from '../domain/models';
import type { MultiStageWorkspace } from '../domain/swissEvent';
import { defaultSimulationConfig, type SimulationConfig } from '../core/strength';
import type { GroupAction, GroupScoring, GroupStage } from './model';
import { appendGroupAction, replayGroupStage } from './engine';
import { replaySwissEvent } from '../application/swissActions';

export interface GroupRegistration {
  id: string; parentEventId: string; name: string; at: string; scoring: GroupScoring;
  groups: { id: string; participantIds: string[] }[];
  regionSeeds?: Record<string, number>;
  simulationConfig?: SimulationConfig;
}
/** Internal API only. No independent event creation option is registered. */
export function attachRegisteredGroupStage(workspace: Workspace, multi: MultiStageWorkspace, input: GroupRegistration): MultiStageWorkspace {
  if (workspace.schemaVersion !== 2 || multi.version < 6) throw new Error('请先完成原有存档迁移，不能自动迁移。');
  const parent = multi.events.find(e => e.id === input.parentEventId);
  if (!parent || parent.lockedAt) throw new Error('小组阶段须关联存在且未锁定的多阶段赛事。');
  if (multi.events.some(e => e.id === input.id) || multi.groupStages?.some(g => g.id === input.id) || workspace.tournaments.some(t => t.id === input.id)) throw new Error('小组阶段编号重复。');
  const participantIds = input.groups.flatMap(g => g.participantIds);
  if (new Set(participantIds).size !== participantIds.length) throw new Error('小组参赛队伍重复。');
  if (Object.keys(input.regionSeeds ?? {}).some(id => !participantIds.includes(id))) throw new Error('赛区种子引用了未报名队伍。');
  const entries = participantIds.map((id, index) => {
    const person = workspace.participants.find(p => p.id === id);
    if (!person || !parent.entries.some(e => e.participantId === id)) throw new Error('参赛队伍必须来自真实战队档案及所属赛事报名。');
    const region = person.regionId ? workspace.regions?.find(r => r.id === person.regionId) : undefined;
    if (person.regionId && !region) throw new Error('战队所属赛区不存在。');
    return { id: input.id + ':entry:' + (index + 1), participantId: id, displayName: person.name, seed: index + 1,
      ...(person.avatarUrl ? { avatarUrl: person.avatarUrl } : {}), ...(region ? { regionId: region.id, regionName: region.name } : {}),
      ...(input.regionSeeds?.[id] !== undefined ? { regionSeed: input.regionSeeds[id] } : {}) };
  });
  const parentConfig = replaySwissEvent(parent).simulationConfig;
  const inherited = parentConfig ? { ...structuredClone(parentConfig),
    ratings: Object.fromEntries(entries.map(entry => [entry.id, parentConfig.ratings[parent.entries.find(e => e.participantId === entry.participantId)!.id]!])),
    ...(parentConfig.grades ? { grades: Object.fromEntries(entries.map(entry => [entry.id, parentConfig.grades![parent.entries.find(e => e.participantId === entry.participantId)!.id]!] )) } : {}),
  } : defaultSimulationConfig({ entries });
  const stage: GroupStage = {
    kind: 'round-robin-stage', version: 1, dataOrigin: 'registered', id: input.id, parentEventId: parent.id, name: input.name, createdAt: input.at,
    entries, groups: input.groups.map(g => ({ id: g.id, entryIds: g.participantIds.map(id => entries.find(e => e.participantId === id)!.id) })),
    scoring: structuredClone(input.scoring), simulationConfig: structuredClone(input.simulationConfig ?? inherited), actions: [],
  };
  replayGroupStage(stage);
  return { ...multi, version: multi.version < 7 ? 7 : multi.version, revision: multi.revision + 1, groupStages: [...(multi.groupStages ?? []), stage] };
}
export function updateInternalGroupStage(multi: MultiStageWorkspace, id: string, expectedRevision: number, action: GroupAction): MultiStageWorkspace {
  const stage = multi.groupStages?.find(g => g.id === id);
  if (!stage || !multi.events.some(e => e.id === stage.parentEventId && !e.lockedAt)) throw new Error('小组阶段不存在或所属赛事已锁定。');
  const next = appendGroupAction(stage, expectedRevision, action);
  return { ...multi, revision: multi.revision + 1, groupStages: multi.groupStages!.map(g => g.id === id ? next : g) };
}
