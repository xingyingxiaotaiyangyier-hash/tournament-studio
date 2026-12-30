import { afterEach, expect, it, vi } from 'vitest';
import * as locks from '../application/eventLock';
import * as groups from '../groupStage/storage';
import * as composed from '../composed/storage';
import * as codec from './workspaceCodec';
import { fixture } from '../groupStage/testFixtures';
import { composedFixture } from '../composed/testFixtures';
import { MULTISTAGE_KEY, persistMultiStage } from './multiStageStorage';

afterEach(() => vi.restoreAllMocks());

function setup() {
  const previous = composed.insertComposed(fixture().multi, composedFixture().e);
  previous.events[0]!.lockedAt = previous.events[0]!.createdAt;
  const raw = JSON.stringify(previous);
  const storage = { getItem: (key: string) => key === MULTISTAGE_KEY ? raw : null, setItem: vi.fn() };
  return { raw, previous, storage, next: structuredClone(previous) };
}

it('decodes the matching baseline once and all three real guards read the same unchanged object', () => {
  const { raw, previous, storage, next } = setup();
  const decode = vi.spyOn(codec, 'decodeStoredWorkspace');
  const swiss = vi.spyOn(locks, 'assertLockedSwissPreserved');
  const group = vi.spyOn(groups, 'assertInternalGroupsPreserved');
  const combo = vi.spyOn(composed, 'preserveComposed');
  persistMultiStage(storage, raw, { ...next, revision: next.revision + 1 });
  expect(decode.mock.calls).toEqual([[raw]]);
  for (const guard of [swiss, group, combo]) {
    expect(guard).toHaveBeenCalledTimes(1);
    expect(guard.mock.calls[0]![0]).toBe(swiss.mock.calls[0]![0]);
  }
  expect(swiss.mock.calls[0]![0]).toEqual(previous);
  expect(storage.setItem).toHaveBeenCalledTimes(1);
});

it.each(['swiss', 'group', 'composed'])('rejects a forbidden %s change without a write', kind => {
  const { raw, storage, next } = setup();
  if (kind === 'swiss') next.events[0]!.name += 'changed';
  if (kind === 'group') next.groupStages = [];
  if (kind === 'composed') next.composedEvents![0]!.name += 'changed';
  expect(() => persistMultiStage(storage, raw, next)).toThrow(
    kind === 'swiss' ? /已锁定/ : kind === 'group' ? /静默移除/ : /已有历史不能覆盖/);
  expect(storage.setItem).not.toHaveBeenCalled();
});

it('rejects stale bytes before decoding and refuses a matching corrupt baseline', () => {
  const { next, storage } = setup();
  const decode = vi.spyOn(codec, 'decodeStoredWorkspace');
  expect(() => persistMultiStage(storage, 'stale', next)).toThrow('另一页面');
  expect(decode).not.toHaveBeenCalled();
  storage.getItem = key => key === MULTISTAGE_KEY ? '{invalid' : null;
  expect(() => persistMultiStage(storage, '{invalid', next)).toThrow();
  expect(decode.mock.calls).toEqual([['{invalid']]);
  expect(storage.setItem).not.toHaveBeenCalled();
});
