import {formatName} from '../app/formatName';
import type { Region, Tournament, Workspace } from '../domain/models';
import type { MultiStageWorkspace, SwissEvent } from '../domain/swissEvent';
import { combinedSummary, combinedFormat } from '../composed/summary';
import { champion } from '../core/engine';
import { eventOverview } from '../components/eventOverview';
import { swissFinished, swissFormat } from './swissStage';
import { replaySwissEvent } from './swissActions';

export type EventStatus = '未开始' | '进行中' | '已完成';
export type EventFamily = 'legacy' | 'swiss' | 'composed';

export interface EventRecord {
  key: string;
  family: EventFamily;
  id: string;
  name: string;
  regionId?: string;
  regionName?: string;
  createdAt: string;
  startAt: string;
  status: EventStatus;
  champion?: string;
  completed: number;
  total: number;
  stage: string;
  format: string;
  tournament?: Tournament;
  event?: SwissEvent;
}

/** Existing real timestamps: earliest result/round start, then creation time. */
function earliest(values: (string | null | undefined)[], fallback: string): string {
  const times = values.filter((value): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)))
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  return times[0] ?? fallback;
}

export function legacyStartAt(tournament: Tournament): string {
  return earliest(tournament.matches.flatMap(match => [
    match.result?.recordedAt,
    ...match.games.map(game => (game as unknown as { recordedAt?: string }).recordedAt),
  ]), tournament.createdAt);
}

export function swissStartAt(event: SwissEvent): string {
  const view = replaySwissEvent(event).event;
  const child = 'tournament' in view.playoffs ? view.playoffs.tournament : undefined;
  return earliest([
    ...view.swiss.rounds.map(round => round.startedAt),
    ...view.swiss.rounds.flatMap(round => round.matches.map(match => match.result?.recordedAt)),
    ...(child?.matches.map(match => match.result?.recordedAt) ?? []),
  ], event.createdAt);
}

export function legacyRecord(tournament: Tournament, regions: Region[]): EventRecord {
  const winner = champion(tournament);
  const status: EventStatus = winner || tournament.status === 'completed' ? '已完成'
    : tournament.matches.some(match => match.result !== null || match.games.length > 0) ? '进行中' : '未开始';
  const region = tournament.regionId ? regions.find(item => item.id === tournament.regionId) : undefined;
  return {
    key: `legacy:${tournament.id}`, family: 'legacy', id: tournament.id, name: tournament.name,
    regionId: tournament.regionId, regionName: region?.name ?? tournament.regionName,
    createdAt: tournament.createdAt, startAt: legacyStartAt(tournament), status,
    champion: winner?.displayName,
    completed: tournament.matches.filter(match => match.status === 'completed').length,
    total: tournament.matches.length,
    stage: status === '已完成' ? '赛事结束' : eventOverview(tournament).stage,
    format: formatName(tournament.template.name),
    tournament,
  };
}

export function swissRecord(event: SwissEvent, regions: Region[]): EventRecord {
  const view = replaySwissEvent(event).event;
  const child = 'tournament' in view.playoffs ? view.playoffs.tournament : undefined;
  const winner = child ? champion(child) : undefined;
  const started = view.swiss.rounds.some(round => round.startedAt !== null) || !!child;
  const status: EventStatus = swissFinished(event,view) ? '已完成' : started || view.swiss.status === 'active' ? '进行中' : '未开始';
  const region = event.regionId ? regions.find(item => item.id === event.regionId) : undefined;
  const four = view.swiss.rules.qualifiersCount === 4;
  const childCompleted = child?.matches.filter(match => match.status === 'completed').length ?? 0;
  const swissCompleted = view.swiss.rounds.flatMap(round => round.matches).filter(match => match.result?.decision.status === 'decided').length;
  return {
    key: `swiss:${event.id}`, family: 'swiss', id: event.id, name: event.name,
    regionId: event.regionId, regionName: region?.name ?? event.regionName,
    createdAt: event.createdAt, startAt: swissStartAt(event), status,
    champion: winner?.displayName,
    completed: swissCompleted + childCompleted,
    total: (view.swiss.rounds.flatMap(round => round.matches).length || (event.entries.length === 8 ? 10 : 33)) + (child?.matches.length ?? 0),
    stage: swissFinished(event,view) ? '赛事结束' : child ? `${four ? '四强' : '八强'} · ${childCompleted} / ${child.matches.length} 场` : view.swiss.status === 'completed' ? `待配置${four ? '四强' : '八强'}` : view.swiss.rounds.length ? `瑞士轮 · 第 ${view.swiss.rounds.length} 轮` : '瑞士轮 · 待配置首轮',
    format: swissFormat(event),
    event,
  };
}

/** One projection for both the all-events and region-classification views. */
export function eventCatalog(workspace: Workspace, multi: MultiStageWorkspace): EventRecord[] {
  const regions = workspace.regions ?? [];
  return [
    ...workspace.tournaments.map(tournament => legacyRecord(tournament, regions)),
    ...multi.events.map(event => swissRecord(event, regions)),
    ...(multi.composedEvents ?? []).map((event): EventRecord => {
      const s = combinedSummary(event);
      return { key: 'composed:' + event.id, family: 'composed', id: event.id, name: event.name,
        createdAt: event.createdAt, startAt: event.createdAt,
        status: s.done ? '已完成' : s.started ? '进行中' : '未开始',
        champion: s.winner?.displayName, completed: s.completed, total: s.total,
        stage: s.stage, format: combinedFormat(event) };
    }),
  ];
}

export interface RegionEventGroup {
  id: string;
  name: string;
  archived: boolean;
  events: EventRecord[];
}

export function groupedEvents(records: EventRecord[], regions: Region[]): { groups: RegionEventGroup[]; independent: EventRecord[] } {
  const known = new Set(regions.map(region => region.id));
  const groups = [...regions]
    .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
    .map(region => ({
      id: region.id,
      name: region.name,
      archived: region.archivedAt !== undefined,
      events: records.filter(record => record.regionId === region.id).sort((left, right) => Date.parse(right.startAt) - Date.parse(left.startAt)),
    }));
  const independent = records
    .filter(record => !record.regionId || !known.has(record.regionId))
    .sort((left, right) => Date.parse(right.startAt) - Date.parse(left.startAt));
  return { groups, independent };
}

export function recordsForRegion(records: EventRecord[], regionId: string): EventRecord[] {
  return records.filter(record => record.regionId === regionId).sort((left, right) => Date.parse(right.startAt) - Date.parse(left.startAt));
}
