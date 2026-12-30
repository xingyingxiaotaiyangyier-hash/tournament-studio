import { describe, expect, it } from 'vitest';
import { emptyWorkspace } from '../infrastructure/storage';
import { createRegisteredTournament } from './actions';
import { createSwissEvent } from './swissActions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { singleElimination8 } from '../templates/single-elimination-8';
import { assertParticipantRegionChangeAllowed, participantEventRefs } from './teamLifecycle';

const at = '2026-11-01T00:00:00.000Z';

function state() {
  let next = emptyWorkspace();
  next.regions = [
    { id: 'a', name: 'A区', createdAt: at, updatedAt: at },
    { id: 'b', name: 'B区', createdAt: at, updatedAt: at },
  ];
  next.participants = Array.from({ length: 16 }, (_, index) => ({
    id: `p${index}`, name: `队伍${index}`, attributes: {}, extensions: {},
    regionId: index < 8 ? 'a' : 'b',
  }));
  next.registration = next.participants.slice(0, 8).map(person => person.id);
  return next;
}

describe('V0.9 region eligibility and transfer protection', () => {
  it('snapshots region data into a region event and rejects another region', () => {
    const workspace = state();
    const created = createRegisteredTournament(workspace, 'regional', '赛区赛事', at, undefined, singleElimination8, 'score', {
      participantIds: Array.from({ length: 8 }, (_, index) => `p${index}`), region: workspace.regions![0],
    });
    const event = created.tournaments[0]!;
    expect(event.regionId).toBe('a');
    expect(event.regionName).toBe('A区');
    expect(event.entries.every(entry => entry.regionId === 'a' && entry.regionName === 'A区')).toBe(true);
    expect(() => createRegisteredTournament(workspace, 'bad', '错误赛区', at, undefined, singleElimination8, 'score', {
      participantIds: Array.from({ length: 8 }, (_, index) => `p${index}`), region: workspace.regions![1],
    })).toThrow('当前所属赛区');
  });

  it('creates a Swiss region event with entry snapshots and rejects outside teams', () => {
    const workspace = state();
    const region = workspace.regions![0];
    const event = createSwissEvent('swiss', '赛区瑞士轮', workspace.participants.slice(0, 8), 'score', defaultSeriesConfig, at, { normal: 1, decisive: 3 }, 8, region);
    expect(event.regionId).toBe('a');
    expect(event.entries.every(entry => entry.regionId === 'a')).toBe(true);
    expect(() => createSwissEvent('bad', '错误瑞士轮', workspace.participants.slice(8, 16), 'score', defaultSeriesConfig, at, { normal: 1, decisive: 3 }, 8, region)).toThrow('当前所属赛区');
  });

  it('blocks region changes while any related event is not complete, then allows after completion', () => {
    const workspace = state();
    const created = createRegisteredTournament(workspace, 'event', '进行中', at, undefined, singleElimination8, 'score', {
      participantIds: Array.from({ length: 8 }, (_, index) => `p${index}`), region: workspace.regions![0],
    });
    const refs = participantEventRefs(created, { format: 'tournament-studio-multistage', version: 6, revision: 0, events: [], activeEventId: null }, 'p0');
    expect(refs.map(ref => ref.name)).toEqual(['进行中']);
    expect(() => assertParticipantRegionChangeAllowed(created, { format: 'tournament-studio-multistage', version: 6, revision: 0, events: [], activeEventId: null }, 'p0')).toThrow('未完成');
    const completed = structuredClone(created);
    completed.tournaments[0]!.status = 'completed';
    expect(() => assertParticipantRegionChangeAllowed(completed, { format: 'tournament-studio-multistage', version: 6, revision: 0, events: [], activeEventId: null }, 'p0')).not.toThrow();
  });
});

 it('independent Swiss snapshots Chinese, European and unassigned teams without live profile links', () => {
   const workspace = state();
   workspace.regions![0]!.name = '中国'; workspace.regions![1]!.name = '欧洲';
   const people = workspace.participants.slice(0, 8);
   people[1]!.regionId = 'b'; delete people[2]!.regionId;
   const event = createSwissEvent('mixed', '独立赛事', people, 'winner', defaultSeriesConfig, at, { normal: 1, decisive: 3 }, 8, null, workspace.regions);
   expect(event.regionId).toBeUndefined();
   expect(event.entries[0]).toMatchObject({ regionId: 'a', regionName: '中国' });
   expect(event.entries[1]).toMatchObject({ regionId: 'b', regionName: '欧洲' });
   expect(event.entries[2]!.regionId).toBeUndefined();
   expect(event.entries[2]!.regionName).toBeUndefined();
   const before = structuredClone(event.entries);
   people[0]!.regionId = 'b'; people[0]!.name = '新名字';
   workspace.regions![0]!.name = '改名赛区'; people.splice(1, 1);
   expect(event.entries).toEqual(before);
   expect(JSON.parse(JSON.stringify(event)).entries).toEqual(before);
 });
