import {claim} from '../flow/cardCache';
import type { MultiStageWorkspace } from '../domain/swissEvent';
import {flowSummary,extendsRoster} from '../flow/engine';
import { composedSummary } from './summary';
import { replayComposed } from './engine';
import type { CombinedEvent } from './model';

export function validateComposedWorkspace(state: MultiStageWorkspace,unchanged?:WeakSet<object>,local=false) {
  if (state.composedEvents === undefined && state.activeComposedId === undefined) return;
  if (state.version !== 8 || !Array.isArray(state.composedEvents) || (state.activeComposedId !== null && !state.composedEvents.some(e => e.id === state.activeComposedId))) throw new Error('组合赛事需要完整的版本8工作区');
  const allIds = [...state.events, ...(state.groupStages ?? []), ...state.composedEvents].map(e => e.id);
  if (new Set(allIds).size !== allIds.length) throw new Error('赛事或内部阶段 ID 重复');
  state.composedEvents.forEach(e => { if(unchanged?.has(e))return; if(e.kind==='flow-event'){if(!local||!claim(e))flowSummary(e);return} if (!e.lockedAt) { replayComposed(e); return; } if (!composedSummary(e).done) throw new Error('未完成组合赛事不能锁定'); });
}
export function preserveComposed(previous: MultiStageWorkspace, next: MultiStageWorkspace, reviewedDeletion?: CombinedEvent) {
  if (previous.version === 8 && next.version < 8) throw new Error('不能降低组合赛事存档版本');
  for (const old of previous.composedEvents ?? []) {
    const current = next.composedEvents?.find(e => e.id === old.id);
    if(current===old)continue;
    if (old.lockedAt && JSON.stringify(old) !== JSON.stringify(current)) throw new Error('已锁定组合赛事不可修改或删除');
    if (!current) {
      if (reviewedDeletion?.id === old.id && JSON.stringify(reviewedDeletion) === JSON.stringify(old)) continue;
      throw new Error(`组合赛事「${old.name}」未经确认不能删除，请刷新后重新确认。`);
    }
    if(old.kind==='flow-event'&&current.kind==='flow-event'&&extendsRoster(old,current))continue;
    const { actions, lockedAt: _lock, ...definition } = old;
    const { actions: newActions, lockedAt: _newLock, ...newDefinition } = current;
    if (JSON.stringify(definition) !== JSON.stringify(newDefinition) || JSON.stringify(actions) !== JSON.stringify(newActions.slice(0, actions.length))) throw new Error('组合赛事报名、配置快照或已有历史不能覆盖');
  }
}
export function insertComposed(state: MultiStageWorkspace, event: CombinedEvent): MultiStageWorkspace {
  const next: MultiStageWorkspace = { ...state, version: 8, composedEvents: [...(state.composedEvents ?? []), event], activeComposedId: event.id };
  validateComposedWorkspace(next); return next;
}
