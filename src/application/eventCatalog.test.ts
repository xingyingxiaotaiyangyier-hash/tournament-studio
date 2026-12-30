import { describe, expect, it } from 'vitest';
import { emptyWorkspace } from '../infrastructure/storage';
import { createRegisteredTournament } from './actions';
import { singleElimination8 } from '../templates/single-elimination-8';
import { eventCatalog, groupedEvents, legacyStartAt } from './eventCatalog';

const at = '2026-10-01T00:00:00.000Z';
const later = '2026-10-02T00:00:00.000Z';

function workspace() {
  const state = emptyWorkspace();
  state.regions = [
    { id: 'a', name: '中国赛区', createdAt: at, updatedAt: at },
    { id: 'b', name: '欧洲赛区', createdAt: at, updatedAt: at },
  ];
  state.participants = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, name: `队${index}`, attributes: {}, extensions: {}, regionId: 'a' }));
  state.registration = state.participants.map(person => person.id);
  return state;
}

describe('event catalog projection', () => {
  it('uses the earliest real result timestamp, falling back to creation time', () => {
    const state = workspace();
    const regional = createRegisteredTournament(state, 'a-event', '中国杯', at, undefined, singleElimination8, 'score', {
      participantIds: state.participants.map(person => person.id), region: state.regions![0],
    });
    const event = regional.tournaments[0]!;
    expect(legacyStartAt(event)).toBe(at);
    event.matches[0]!.result = { recordedAt: later } as never;
    expect(legacyStartAt(event)).toBe(later);
  });

  it('groups by region and puts unassigned events under independent, sorted by start time', () => {
    const state = workspace();
    const first = createRegisteredTournament(state, 'a1', '中国联赛', at, undefined, singleElimination8, 'score', {
      participantIds: state.participants.map(person => person.id), region: state.regions![0],
    });
    const second = createRegisteredTournament(first, 'a2', '中国杯', later, undefined, singleElimination8, 'score', {
      participantIds: state.participants.map(person => person.id), region: state.regions![0],
    });
    const independent = createRegisteredTournament(second, 'i1', '全球邀请赛', later, undefined, singleElimination8, 'score', {
      participantIds: state.participants.map(person => person.id),
    });
    const records = eventCatalog(independent, { format: 'tournament-studio-multistage', version: 6, revision: 0, events: [], activeEventId: null });
    const grouped = groupedEvents(records, independent.regions ?? []);
    const china = grouped.groups.find(group => group.id === 'a');
    expect(china?.events.map(record => record.name)).toEqual(['中国杯', '中国联赛']);
    expect(grouped.independent.map(record => record.name)).toEqual(['全球邀请赛']);
  });
});
