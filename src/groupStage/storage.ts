import type { MultiStageWorkspace } from '../domain/swissEvent';
import type { GroupStage } from './model';
import { replayGroupStage } from './engine';

/** Called by the existing multistage decoder before any normal/import write. */
export function validateInternalGroupStages(value: unknown, events: { id: string; entries: { participantId: string }[] }[], version: number): void {
  if (value === undefined) return;
  if (version < 7 || !Array.isArray(value)) throw new Error('内部小组阶段需要多阶段存档版本7或更新。');
  const stages = value as GroupStage[];
  const ids = [...events.map(e => e.id), ...stages.map(s => s?.id)];
  if (new Set(ids).size !== ids.length) throw new Error('内部小组阶段编号重复。');
  for (const stage of stages) {
    if (!stage || stage.dataOrigin !== 'registered') throw new Error('禁止将原型演示数据写入正式存档。');
    const parent = events.find(e => e.id === stage.parentEventId);
    if (!parent) throw new Error('内部小组阶段缺少所属赛事，不能删除或跳过其父赛事。');
    replayGroupStage(stage);
    if (stage.entries.some(entry => !parent.entries.some(p => p.participantId === entry.participantId))) throw new Error('内部小组阶段参赛者不属于父赛事报名。');
  }
}
/** Snapshot identities/configuration are immutable; live updates append commands only. */
export function assertInternalGroupsPreserved(previous: MultiStageWorkspace, next: MultiStageWorkspace) {
  for (const stage of next.groupStages ?? []) {
    const old = previous.groupStages?.find(item => item.id === stage.id);
    if (!old && previous.events.some(event => event.id === stage.parentEventId && event.lockedAt)) {
      throw new Error('所属赛事已锁定，不能新增小组阶段。');
    }
    if (stage.lockedAt && !old?.lockedAt && replayGroupStage(stage).status !== 'completed') {
      throw new Error('只有全部比赛完成后才能锁定小组阶段。');
    }
  }
  if (previous.version >= 7 && next.version < previous.version) throw new Error('不能降低包含内部阶段的存档版本。');
  for (const old of previous.groupStages ?? []) {
    const current = next.groupStages?.find(s => s.id === old.id);
    if (!current) throw new Error('内部小组阶段不能被普通写入静默移除。');
    const { actions: oldActions, lockedAt: oldLock, ...oldDefinition } = old;
    const { actions: newActions, lockedAt: newLock, ...newDefinition } = current;
    if (JSON.stringify(oldDefinition) !== JSON.stringify(newDefinition)
      || JSON.stringify(newActions.slice(0, oldActions.length)) !== JSON.stringify(oldActions)
      || ((oldLock || previous.events.find(e => e.id === old.parentEventId)?.lockedAt) && JSON.stringify(old) !== JSON.stringify(current))
      || (oldLock && oldLock !== newLock)) throw new Error('内部小组阶段快照、历史或锁定状态不能被覆盖。');
  }
}
