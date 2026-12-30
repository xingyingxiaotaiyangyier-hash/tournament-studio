import { describe, expect, it } from 'vitest';
import type { SwissEvent } from '../domain/swissEvent';
import { emptyMultiStageWorkspace, persistMultiStage } from '../infrastructure/multiStageStorage';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { createSwissEvent } from './swissActions';
import { deriveMultiStageVersion } from './useMultiStageWorkspace';

const at = '2026-11-01T00:00:00.000Z';
const syntheticEvent = (version: number) => ({ version } as SwissEvent);

function validVersionFiveEvent() {
  const people = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, name: `队${index}`, attributes: {}, extensions: {} }));
  return { ...createSwissEvent('e1', '旧版瑞士轮', people, 'score', defaultSeriesConfig, at, undefined, 8), version: 5 as const };
}

function storage(initial: string | null) {
  let raw = initial;
  return {
    getItem: (key: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : raw,
    setItem: (_key: string, value: string) => { raw = value; },
    value: () => raw,
  };
}

describe('multi-stage workspace version derivation', () => {
  it('keeps a v6 workspace at v6 when it still contains v5 events', () => {
    const base = { ...emptyMultiStageWorkspace(), version: 6 as const, events: [syntheticEvent(5), syntheticEvent(5)] };
    expect(deriveMultiStageVersion(6, base)).toBe(6);
    expect(deriveMultiStageVersion(6, { ...base, events: [syntheticEvent(5)] })).toBe(6);
    expect(deriveMultiStageVersion(6, { ...base, events: [] })).toBe(6);
  });

  it('preserves legacy v5 upgrade behavior and existing higher-version rules', () => {
    const v5 = { ...emptyMultiStageWorkspace(), version: 5 as const, events: [syntheticEvent(5)] };
    expect(deriveMultiStageVersion(5, v5)).toBe(5);
    expect(deriveMultiStageVersion(5, { ...v5, events: [syntheticEvent(1)] })).toBe(5);
    const v1 = { ...emptyMultiStageWorkspace(), version: 1 as const, events: [syntheticEvent(2)] };
    expect(deriveMultiStageVersion(1, v1)).toBe(2);
    const v3 = { ...emptyMultiStageWorkspace(), version: 3 as const, events: [syntheticEvent(1)] };
    expect(deriveMultiStageVersion(3, v3)).toBe(3);
  });

  it('updates and deletes v5 events in a v6 workspace without downgrading or losing the write', () => {
    const event = validVersionFiveEvent();
    const initial = { ...emptyMultiStageWorkspace(), version: 6 as const, events: [event], activeEventId: event.id };
    const store = storage(null);
    const first = persistMultiStage(store, null, initial);
    expect(JSON.parse(first!).version).toBe(6);

    const updatedEvents = [{ ...event, name: '更新后的瑞士轮' }];
    const updated = {
      ...initial, revision: 1, events: updatedEvents,
      version: deriveMultiStageVersion(initial.version, { ...initial, revision: 1, events: updatedEvents }),
    };
    expect(updated.version).toBe(6);
    const second = persistMultiStage(store, first, updated);
    expect(JSON.parse(second!).version).toBe(6);
    expect(JSON.parse(second!).events).toHaveLength(1);

    const deleted = {
      ...updated, revision: 2, events: [], activeEventId: null,
      version: deriveMultiStageVersion(updated.version, { ...updated, revision: 2, events: [], activeEventId: null }),
    };
    expect(deleted.version).toBe(6);
    const third = persistMultiStage(store, second, deleted, { reviewedDeletion: updatedEvents[0] });
    expect(JSON.parse(third!).version).toBe(6);
    expect(JSON.parse(third!).events).toHaveLength(0);
  });

  it('leaves the original bytes untouched when the write fails', () => {
    const event = validVersionFiveEvent();
    const initial = { ...emptyMultiStageWorkspace(), version: 6 as const, events: [event] };
    const raw = JSON.stringify(initial);
    const failing = {
      getItem: (key: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : raw,
      setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); },
    };
    const next = { ...initial, revision: 1, events: [], version: deriveMultiStageVersion(initial.version, { ...initial, revision: 1, events: [] }) };
    expect(() => persistMultiStage(failing, raw, next, { reviewedDeletion: event })).toThrow(/原存档未改变|配额|存储/);
  });
});
