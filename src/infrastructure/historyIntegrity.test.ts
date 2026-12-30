import { expect, it, vi } from 'vitest';
import { act, at, swissFixture } from '../test/phase4Fixtures';
import { replaySwissEvent } from '../application/swissActions';
import { composedFixture } from '../composed/testFixtures';
import { fixture } from '../groupStage/testFixtures';
import { insertComposed } from '../composed/storage';
import { decodeMultiStageWorkspace, MULTISTAGE_KEY, persistMultiStage } from './multiStageStorage';

function setup(mode: 'random' | 'strength' | 'grade' = 'random') {
  const drawn = swissFixture(mode, 'winner', 1, 1);
  const played = act(drawn, {type: 'simulation', mode: 'match', roundNumber: 1, matchId: 'R1M1', seed: 42, at});
  const mixed = insertComposed(fixture().multi, composedFixture().e);
  const state = { ...mixed, events: [...mixed.events, played] };
  let bytes: string | null = null;
  const storage = { getItem: (key: string) => key === MULTISTAGE_KEY ? bytes : null, setItem: vi.fn((_key: string, value: string) => { bytes = value; }) };
  const raw = persistMultiStage(storage, null, state);
  storage.setItem.mockClear();
  return { state, raw, storage, drawn, played };
}

it.each(['creation time', 'region id', 'region name', 'premature lock', 'cached result field', 'entry identity', 'seed swap', 'reordered history', 'stale branch with appended simulation', 'changed event id'])('rejects %s in the second event before any write', issue => {
  const { state, raw, storage, drawn } = setup();
  const candidate = structuredClone(state);
  const e = candidate.events[1]!;
  switch (issue) {
    case 'creation time': e.createdAt = '2020-01-01T00:00:00Z'; break;
    case 'region id': e.regionId = 'other'; break;
    case 'region name': e.regionName = '其他'; break;
    case 'premature lock': e.lockedAt = at; break;
    case 'cached result field': Object.assign(e, { matches: [] }); break;
    case 'entry identity': e.entries[0]!.participantId = 'other'; break;
    case 'seed swap': [e.entries[0]!.seed,e.entries[1]!.seed] = [e.entries[1]!.seed,e.entries[0]!.seed]; break;
    case 'reordered history': [e.actions[0],e.actions[1]] = [e.actions[1]!,e.actions[0]!]; break;
    case 'stale branch with appended simulation':
      candidate.events[1] = act(drawn, {type:'simulation',mode:'match',roundNumber:1,matchId:'R1M2',seed:10,at});
      break;
    case 'changed event id': e.id = 'replacement'; break;
  }
  expect(() => persistMultiStage(storage,raw,candidate)).toThrow();
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(storage.getItem(MULTISTAGE_KEY)).toBe(raw);
});

it.each(['random','strength','grade'] as const)('keeps the %s result and draw lock after mixed-workspace round trip', mode => {
  const {played,raw} = setup(mode);
  const actual = replaySwissEvent(decodeMultiStageWorkspace(raw).events[1]!);
  expect(actual).toEqual(replaySwissEvent(played));
  expect(actual.event.swiss.rounds[0]!.startedAt).toBe(at);
});

it('requires the exact reviewed composed event and retains its neighbours on confirmed deletion', () => {
  const {state,storage,raw} = setup();
  const event = state.composedEvents![0]!;
  const next = {...state,composedEvents:[],activeComposedId:null};
  for (const reviewedDeletion of [undefined,{...event,name:'旧名称'},state.events[0]]) {
    expect(() => persistMultiStage(storage,raw,next,{reviewedDeletion})).toThrow('未经确认');
    expect(storage.getItem(MULTISTAGE_KEY)).toBe(raw);
  }
  const saved = persistMultiStage(storage,raw,next,{reviewedDeletion:event});
  expect(decodeMultiStageWorkspace(saved)).toEqual(next);
});

it('rejects a new incomplete event submitted already locked', () => {
  const {state,raw,storage,drawn} = setup();
  expect(() => persistMultiStage(storage,raw,{...state,events:[...state.events,{...drawn,id:'new',lockedAt:at}]})).toThrow('全部比赛完成');
  expect(storage.setItem).not.toHaveBeenCalled();
});

it('detects a change between the initial equality check and the write', () => {
  const {state,raw,storage} = setup();
  let reads = 0;
  storage.getItem = key => key === MULTISTAGE_KEY ? (++reads === 1 ? raw : 'external') : null;
  expect(() => persistMultiStage(storage,raw,state)).toThrow('另一页面');
  expect(storage.setItem).not.toHaveBeenCalled();
});

it.each(['attach to locked parent','premature child lock'])('protects child stage lock boundaries: %s', issue => {
  const {multi,stage} = fixture();
  const old = structuredClone(multi);
  if (issue === 'attach to locked parent') {
    old.events[0]!.lockedAt = at;
    old.groupStages = [];
  }
  const raw = JSON.stringify(old);
  const store = {getItem:(key:string)=>key === MULTISTAGE_KEY ? raw : null, setItem:vi.fn()};
  const next = {...old,groupStages:[issue === 'attach to locked parent' ? stage : {...stage,lockedAt:at}]};
  expect(() => persistMultiStage(store,raw,next)).toThrow(/锁定/);
  expect(store.setItem).not.toHaveBeenCalled();
});
