import type { Tournament } from '../domain/models';
import type { ComposedView } from './model';
import { replayGroupStage } from '../groupStage/engine';
import { qualification } from './qualification';

/** Runtime stage contract; old persisted journals remain unchanged. Other stage
 * adapters can implement this contract without creating a new match engine. */
export interface EventStageProjection {
  id: string;
  kind: 'round-robin' | 'knockout' | 'swiss';
  inputEntryIds: string[];
  dependencies: string[];
  configuration: unknown;
  advancement: unknown;
  tournament: Tournament | null;
  state: 'waiting' | 'ready' | 'active' | 'completed';
  outputEntryIds: string[];
}
export function composedStages(view: ComposedView): EventStageProjection[] {
  const q = qualification(view);
  const groups = [view.group, ...view.tiebreaks];
  const stages: EventStageProjection[] = groups.map((group, index) => {
    const projected = replayGroupStage(group);
    return { id: group.id, kind: 'round-robin', inputEntryIds: group.entries.map(e => e.id),
      dependencies: index ? [groups[index - 1]!.id] : [], configuration: group.scoring, advancement: view.rules, tournament: projected.tournament,
      state: projected.status, outputEntryIds: q.pending.length || q.error || projected.status !== 'completed' ? [] : q.rows.filter(r => r.qualifies).map(r => r.entryId) };
  });
  if (view.standalone) return stages;
  stages.push({ id: 'playoffs', kind: 'knockout', inputEntryIds: view.tournament?.entries.map(e => e.id) ?? [],
    dependencies: [groups.at(-1)!.id], configuration: view.settings, advancement: 'champion', tournament: view.tournament,
    state: view.tournament ? view.tournament.status === 'draft' ? 'ready' : view.tournament.status : 'waiting', outputEntryIds: [] });
  return stages;
}
