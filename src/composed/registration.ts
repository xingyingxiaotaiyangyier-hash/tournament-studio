import type { Workspace } from '../domain/models';
import type { GroupScoring, GroupStage } from '../groupStage/model';
import { defaultSimulationConfig, type SimulationConfig } from '../core/strength';
import type { AdvancementRules, ComposedEvent, PlayoffSettings } from './model';
import { assertAdvancement } from './qualification';
import { replayComposed } from './engine';

export function createComposed(workspace: Workspace, input: {
  id: string; name: string; at: string; groups: { id: string; participantIds: string[] }[];
  scoring: GroupScoring; regionSeeds: Record<string, number>; rules: AdvancementRules;
  standalone?: true; simulation?: SimulationConfig; playoffs: PlayoffSettings | null;
}): ComposedEvent {
  if (workspace.schemaVersion !== 2) throw new Error('需要已迁移的正式工作区，不会自动迁移');
  const ids = input.groups.flatMap(g => g.participantIds);
  if (new Set(ids).size !== ids.length) throw new Error('同一战队不能重复报名');
  const entries = ids.map((id, i) => {
    const p = workspace.participants.find(p => p.id === id); if (!p) throw new Error('请选择真实战队档案');
    const region = workspace.regions?.find(r => r.id === p.regionId);
    if (p.regionId && !region) throw new Error('战队赛区不存在');
    return { id: `${input.id}:entry:${i + 1}`, participantId: p.id, displayName: p.name, seed: i + 1,
      ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}), ...(region ? { regionId: region.id, regionName: region.name } : {}),
      ...(input.regionSeeds[p.id] !== undefined ? { regionSeed: input.regionSeeds[p.id] } : {}) };
  });
  const group: GroupStage = { kind: 'round-robin-stage', version: 1, dataOrigin: 'registered', id: input.id + ':group', parentEventId: input.id, name: input.name + ' · 小组赛', createdAt: input.at,
    entries, groups: input.groups.map(g => ({ id: g.id, entryIds: g.participantIds.map(id => entries.find(e => e.participantId === id)!.id) })),
    scoring: structuredClone(input.scoring), simulationConfig: structuredClone(input.simulation ?? defaultSimulationConfig({ entries })), actions: [] };
  const event: ComposedEvent = { ...(input.standalone ? { standalone: true } : {}), kind: 'composed-event', version: 1, id: input.id, name: input.name, createdAt: input.at, group, rules: structuredClone(input.rules), playoffs: structuredClone(input.playoffs), actions: [] };
  assertAdvancement(group, event.rules, event.playoffs);
  replayComposed(event); return event;
}
