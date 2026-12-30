import type { Participant, Workspace } from '../domain/models';
import type { MultiStageWorkspace } from '../domain/swissEvent';
import { deleteParticipant } from '../core/participants';
import { participantEventRefs, type ParticipantEventRef } from './teamLifecycle';

export interface TeamDeletionPlan {
  participant: Participant;
  refs: ParticipantEventRef[];
  blocked: ParticipantEventRef[];
  toLock: ParticipantEventRef[];
}

/** Pure preflight used by the confirmation dialog and re-checked inside the transaction. */
export function planTeamDeletion(workspace: Workspace, multi: MultiStageWorkspace, participantId: string): TeamDeletionPlan {
  const participant = workspace.participants.find(person => person.id === participantId);
  if (!participant) throw new Error('战队档案不存在。');
  const refs = participantEventRefs(workspace, multi, participantId);
  return {
    participant,
    refs,
    blocked: refs.filter(ref => !ref.complete),
    toLock: refs.filter(ref => ref.complete && !ref.locked),
  };
}

/**
 * Lock every complete event that still contains the team, then remove only the
 * global profile. Event entries keep their historical identity snapshots.
 */
export function lockAndDeleteTeam(workspace: Workspace, multi: MultiStageWorkspace, participantId: string, at: string): { workspace: Workspace; multi: MultiStageWorkspace } {
  const plan = planTeamDeletion(workspace, multi, participantId);
  if (plan.blocked.length) {
    throw new Error(`该战队仍有未完成赛事，不能删除：${plan.blocked.map(ref => `「${ref.name}」`).join('、')}。`);
  }
  const lockIds = new Set(plan.toLock.map(ref => `${ref.family}:${ref.id}`));
  const nextWorkspace = deleteParticipant({
    ...workspace,
    tournaments: workspace.tournaments.map(tournament => lockIds.has(`legacy:${tournament.id}`) ? { ...tournament, lockedAt: tournament.lockedAt ?? at } : tournament),
  }, participantId);
  const nextMulti = {
    ...multi,
    events: multi.events.map(event => lockIds.has(`swiss:${event.id}`) ? { ...event, lockedAt: event.lockedAt ?? at } : event),
    ...(multi.groupStages ? { groupStages: multi.groupStages.map(stage => lockIds.has(`group:${stage.id}`) ? { ...stage, lockedAt: stage.lockedAt ?? at } : stage) } : {}),
    ...(multi.composedEvents ? { composedEvents: multi.composedEvents.map(event => lockIds.has(`composed:${event.id}`) ? { ...event, lockedAt: event.lockedAt ?? at } : event) } : {}),
  };
  return { workspace: nextWorkspace, multi: nextMulti };
}
