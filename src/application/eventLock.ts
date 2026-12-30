import { swissFinished } from './swissStage';
import type { Tournament, Workspace } from '../domain/models';
import type { MultiStageWorkspace, SwissEvent } from '../domain/swissEvent';
import { champion } from '../core/engine';
import { replaySwissEvent } from './swissActions';
import { replayGroupStage } from '../groupStage/engine';

export function isTournamentComplete(tournament: Tournament): boolean {
  return tournament.status === 'completed' || champion(tournament) !== undefined;
}

export function isSwissEventComplete(event: SwissEvent): boolean {
  return swissFinished(event, replaySwissEvent(event).event);
}

export function isTournamentLocked(tournament: Tournament): boolean {
  return tournament.lockedAt !== undefined;
}

export function isSwissEventLocked(event: SwissEvent): boolean {
  return event.lockedAt !== undefined;
}

/** Manual lock is one-way; the write layer also refuses any later mutation. */
export function lockTournament(state: Workspace, id: string, at: string): Workspace {
  const tournament = state.tournaments.find(item => item.id === id);
  if (!tournament) throw new Error('赛事已不存在，无法锁定。');
  if (tournament.lockedAt) throw new Error('赛事已经锁定。');
  if (!isTournamentComplete(tournament)) throw new Error('只有全部比赛完成后才能锁定赛事。');
  return { ...state, tournaments: state.tournaments.map(item => item.id === id ? { ...item, lockedAt: at } : item) };
}

export function lockSwissEvent(state: MultiStageWorkspace, id: string, at: string): MultiStageWorkspace {
  const event = state.events.find(item => item.id === id);
  if (!event) throw new Error('赛事已不存在，无法锁定。');
  if (event.lockedAt) throw new Error('赛事已经锁定。');
  assertSwissLockable(state, event);
  return { ...state, events: state.events.map(item => item.id === id ? { ...item, lockedAt: at } : item) };
}

function assertSwissLockable(state: MultiStageWorkspace, event: SwissEvent) {
  if (!isSwissEventComplete(event)) throw new Error('只有全部比赛完成后才能锁定赛事。');
  if (state.groupStages?.some(s => s.parentEventId === event.id && replayGroupStage(s).status !== 'completed')) throw new Error('关联的小组阶段尚未完成，不能锁定赛事。');
}

/** Data-write guard: locked tournaments are immutable, including deletion and unlock. */
export function assertLockedTournamentsPreserved(previous: Workspace, next: Workspace): void {
  for (const old of previous.tournaments) {
    if (!old.lockedAt) continue;
    const current = next.tournaments.find(item => item.id === old.id);
    if(current===old)continue;
    if (!current || JSON.stringify(current) !== JSON.stringify(old)) {
      throw new Error(`赛事「${old.name}」已锁定，不能修改、删除或解锁。`);
    }
  }
}

export function assertLockedSwissPreserved(previous: MultiStageWorkspace, next: MultiStageWorkspace, reviewedDeletion?: SwissEvent): void {
  for (const event of next.events) {
    if (event.lockedAt && !previous.events.find(old => old.id === event.id)?.lockedAt) assertSwissLockable(next, event);
  }
  for (const old of previous.events) {
    const current = next.events.find(item => item.id === old.id);
    if(current===old)continue;
    if (old.lockedAt && (!current || JSON.stringify(current) !== JSON.stringify(old))) {
      throw new Error(`赛事「${old.name}」已锁定，不能修改、删除或解锁。`);
    }
    if (!current) {
      if (reviewedDeletion?.id === old.id && JSON.stringify(reviewedDeletion) === JSON.stringify(old)) continue;
      throw new Error(`赛事「${old.name}」未经确认不能删除，请刷新后重新确认。`);
    }
    if (old.standalone !== current.standalone) throw new Error('已创建的瑞士轮不能切换赛制。');
    if (old.createdAt !== current.createdAt || old.regionId !== current.regionId || old.regionName !== current.regionName) {
      throw new Error(`赛事「${old.name}」的创建时间及报名赛区快照不能修改。`);
    }
    // Undo and recalculation append commands. Their replay may remove results,
    // but the saved command prefix (including the first start) remains intact.
    if (current.actions.length < old.actions.length || old.actions.some((action, i) =>
      action !== current.actions[i] && JSON.stringify(action) !== JSON.stringify(current.actions[i]))) {
      throw new Error(`赛事「${old.name}」的已保存历史不能覆盖，请刷新后重新操作。`);
    }
    if (old.actions.length && (current.version < old.version
      || (current.swissSize ?? 16) !== (old.swissSize ?? 16)
      || current.scoringMode !== old.scoringMode
      || (current.swissBo?.normal ?? current.seriesConfig.defaultBestOf) !== (old.swissBo?.normal ?? old.seriesConfig.defaultBestOf)
      || (current.swissBo?.decisive ?? current.seriesConfig.defaultBestOf) !== (old.swissBo?.decisive ?? old.seriesConfig.defaultBestOf)
      || JSON.stringify(current.entries) !== JSON.stringify(old.entries)
      || JSON.stringify(current.seriesConfig) !== JSON.stringify(old.seriesConfig))) {
      throw new Error(`赛事「${old.name}」已有历史，不能替换报名或计分规则。`);
    }
  }
}
