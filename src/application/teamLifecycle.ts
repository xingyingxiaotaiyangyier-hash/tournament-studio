import type { MultiStageWorkspace, SwissEvent } from '../domain/swissEvent';
import type { Workspace } from '../domain/models';
import { swissFinished } from './swissStage';
import { replaySwissEvent } from './swissActions';
import { replayGroupStage } from '../groupStage/engine';
import { combinedSummary } from '../composed/summary';

export interface ParticipantEventRef {
  key: string;
  family: 'legacy' | 'swiss' | 'group' | 'composed';
  id: string;
  name: string;
  complete: boolean;
  started: boolean;
  locked: boolean;
}

export function legacyEventStatus(tournament: Workspace['tournaments'][number]): { complete: boolean; started: boolean } {
  return {
    complete: tournament.status === 'completed',
    started: tournament.matches.some(match => match.result !== null || match.games.length > 0),
  };
}

export function swissEventStatus(event: SwissEvent): { complete: boolean; started: boolean } {
  const view = replaySwissEvent(event).event;
  return {
    complete: swissFinished(event,view),
    started: view.swiss.rounds.some(round => round.startedAt !== null) || 'tournament' in view.playoffs,
  };
}

/** All events that contain this Participant, across both workspace stores. */
export function participantEventRefs(workspace: Workspace, multi: MultiStageWorkspace, participantId: string): ParticipantEventRef[] {
  const refs: ParticipantEventRef[] = [];
  for (const tournament of workspace.tournaments) {
    if (!tournament.entries.some(entry => entry.participantId === participantId)) continue;
    const status = legacyEventStatus(tournament);
    refs.push({ key: `legacy:${tournament.id}`, family: 'legacy', id: tournament.id, name: tournament.name, ...status, locked: tournament.lockedAt !== undefined });
  }
  for (const event of multi.events) {
    if (!event.entries.some(entry => entry.participantId === participantId)) continue;
    const status = swissEventStatus(event);
    refs.push({ key: `swiss:${event.id}`, family: 'swiss', id: event.id, name: event.name, ...status, locked: event.lockedAt !== undefined });
  }
  for (const stage of multi.groupStages ?? []) {
    if (!stage.entries.some(e => e.participantId === participantId)) continue;
    refs.push({ key: 'group:' + stage.id, family: 'group', id: stage.id, name: stage.name,
      complete: replayGroupStage(stage).status === 'completed', started: stage.actions.some(a => a.type !== 'configure-simulation'), locked: !!stage.lockedAt || !!multi.events.find(e => e.id === stage.parentEventId)?.lockedAt });
  }
  for (const event of multi.composedEvents ?? []) {
    const entries=event.kind==='flow-event'?event.entries:event.group.entries;
    if (!entries.some(e => e.participantId === participantId)) continue;
    const status=combinedSummary(event);
    refs.push({ key: 'composed:' + event.id, family: 'composed', id: event.id, name: event.name,
      complete: status.done, started: status.started, locked: !!event.lockedAt });
  }
  return refs;
}

export function assertParticipantRegionChangeAllowed(workspace: Workspace, multi: MultiStageWorkspace, participantId: string): void {
  const blocked = participantEventRefs(workspace, multi, participantId).filter(ref => !ref.complete);
  if (blocked.length) {
    throw new Error(`该战队仍有关联赛事未完成，暂不能更换赛区：${blocked.map(ref => `「${ref.name}」`).join('、')}。`);
  }
}

export function activeEventCount(workspace: Workspace, multi: MultiStageWorkspace): number {
  return workspace.tournaments.filter(tournament => legacyEventStatus(tournament).started && !legacyEventStatus(tournament).complete).length
    + multi.events.filter(event => { const status = swissEventStatus(event); return status.started && !status.complete; }).length
    + (multi.composedEvents ?? []).filter(event => combinedSummary(event).started && !combinedSummary(event).done).length;
}
