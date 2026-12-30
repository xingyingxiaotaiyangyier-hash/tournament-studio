import { describe, expect, it } from 'vitest';
import { decodeMultiStageWorkspace, persistMultiStage, validateMultiStageWorkspace, MULTISTAGE_KEY } from '../infrastructure/multiStageStorage';
import { attachRegisteredGroupStage, updateInternalGroupStage } from './registration';
import { appendGroupAction, groupTotals, replayGroupStage } from './engine';
import { seriesPayload } from '../application/seriesActions';
import { validateDraw } from '../core/strength';
import { roundRobinSchedule } from './schedule';
import { deriveMultiStageVersion } from '../application/useMultiStageWorkspace';
import { planTeamDeletion } from '../application/teamDeletion';
import { participantEventRefs } from '../application/teamLifecycle';
import { fixture } from './testFixtures';
import { appendSwissAction, replaySwissEvent } from '../application/swissActions';

const at = '2026-11-04T01:00:00.000Z';
describe('internal registered round-robin stage', () => {
  it('inherits current parent strengths by participant identity, not by unrelated entry ids', () => {
    const { workspace, multi, parent } = fixture();
    const config = { version: 2 as const, mode: 'grade' as const,
      ratings: Object.fromEntries(parent.entries.map((e, i) => [e.id, 1200 + i * 100])),
      grades: Object.fromEntries(parent.entries.map((e, i) => [e.id, i === 0 ? 'S' as const : 'C' as const])) };
    const configured = appendSwissAction(parent, parent.actions.length, { type: 'simulation-configure', config, at });
    expect(replaySwissEvent(configured).simulationConfig).toEqual(config);
    const attached = attachRegisteredGroupStage(workspace, { ...multi, events: [configured] }, { id: 'second-stage', parentEventId: parent.id, name: '新阶段', at, scoring: { mode: 'bo', bestOf: 3 }, groups: [{ id: 'A', participantIds: ['p1', 'p0'] }] });
    const stage = attached.groupStages![1]!;
    expect(stage.simulationConfig.mode).toBe('grade');
    expect(stage.simulationConfig.ratings[stage.entries[0]!.id]).toBe(1300);
    expect(stage.simulationConfig.grades![stage.entries[1]!.id]).toBe('S');
  });
  it('strength changes affect future draws only and invalidate stale undo', () => {
    let { stage } = fixture({ mode: 'bo', bestOf: 3 });
    stage = appendGroupAction(stage, 0, { type: 'simulate', matchId: 'A-1', seed: 42, at });
    const old = replayGroupStage(stage).tournament.matches[0]!.result;
    const config = { ...stage.simulationConfig, mode: 'strength' as const, ratings: Object.fromEntries(stage.entries.map((e, i) => [e.id, i % 2 ? 1500 : 1900])) };
    stage = appendGroupAction(stage, 1, { type: 'configure-simulation', config, at });
    expect(() => appendGroupAction(stage, 2, { type: 'undo', targetAction: 0, at, actor: '测试', reason: '过期撤销' })).toThrow('其他操作');
    stage = appendGroupAction(stage, 2, { type: 'simulate', matchId: 'B-1', seed: 42, at });
    const view = replayGroupStage(JSON.parse(JSON.stringify(stage)));
    expect(view.tournament.matches[0]!.result).toEqual(old);
    expect(view.tournament.simulation!.history.at(-1)!.draws![0]!.algorithm).toBe('elo-400-v1');
    expect(view.tournament.simulation!.history[0]!.draws![0]!.algorithm).toBe('equal-v1');
  });
  it('snapshots real enrollment, avatar, region and explicit regional seeds without editing profiles', () => {
    const { workspace, stage, multi } = fixture();
    expect(stage.entries[0]).toMatchObject({ participantId: 'p0', displayName: '档案队伍0', avatarUrl: 'https://example.invalid/0.png', regionId: 'r0', regionName: '中国', regionSeed: 1 });
    expect(stage.entries[1]!.regionName).toBe('欧洲'); expect(stage.entries[6]!.regionId).toBeUndefined();
    const snapshot = JSON.stringify(stage.entries);
    workspace.participants[0]!.name = '改名'; workspace.participants[0]!.regionId = 'r1'; workspace.participants.splice(1, 1);
    expect(JSON.stringify(replayGroupStage(stage).tournament.entries)).toBe(snapshot);
    expect(multi.version).toBe(7); expect(multi.events).toHaveLength(1);
    expect(stage).not.toHaveProperty('pointsRule'); expect(stage).not.toHaveProperty('qualification');
  });
  it('rejects missing parent, fake profiles, duplicate enrollment and locked parent', () => {
    const { workspace, multi } = fixture();
    const options = { id: 'new', parentEventId: 'parent', name: '小组', at, scoring: { mode: 'score', draws: 'allowed' } as const, groups: [{ id: 'A', participantIds: ['p0', 'p1'] }] };
    expect(() => attachRegisteredGroupStage(workspace, multi, { ...options, parentEventId: 'missing' })).toThrow('关联');
    expect(() => attachRegisteredGroupStage(workspace, multi, { ...options, groups: [{ id: 'A', participantIds: ['fake', 'p1'] }] })).toThrow('真实战队');
    expect(() => attachRegisteredGroupStage(workspace, multi, { ...options, groups: [{ id: 'A', participantIds: ['p1', 'p1'] }] })).toThrow('重复');
    multi.events[0]!.lockedAt = at;
    expect(participantEventRefs(workspace, multi, 'p0').find(r => r.family === 'group')!.locked).toBe(true);
    expect(() => attachRegisteredGroupStage(workspace, multi, options)).toThrow('未锁定');
  });
  it.each([2, 3, 4, 5, 8, 12])('keeps exact unique pairs and legal byes for %i entries', count => {
    const ids = Array.from({ length: count }, (_, i) => 'e' + i), schedule = roundRobinSchedule([{ id: 'A', entryIds: ids }]);
    expect(schedule.fixtures).toHaveLength(count * (count - 1) / 2);
    expect(new Set(schedule.fixtures.map(f => [...f.entryIds].sort().join(':'))).size).toBe(schedule.fixtures.length);
    for (let r = 1; r <= schedule.rounds.A!; r++) { const used = schedule.fixtures.filter(f => f.round === r).flatMap(f => f.entryIds); expect(new Set(used).size).toBe(used.length); }
    expect(schedule.byes).toHaveLength(count % 2 ? count : 0);
  });
  it('completes explicit score draws at stage level without changing legacy pending-tie semantics', () => {
    let { stage } = fixture();
    for (const id of ['A-1', 'B-1', 'C-1', 'D-1']) stage = appendGroupAction(stage, stage.actions.length, { type: 'score', matchId: id, scores: [1, 1], at, actor: '测试', reason: '人工平局' });
    const view = replayGroupStage(stage);
    expect(view.status).toBe('completed');
    expect(view.tournament.matches.every(m => m.result?.decision.status === 'pending')).toBe(true);
    expect(view.tournament.history).toHaveLength(4);
    expect(groupTotals(stage).every(row => row.draws === 1 && row.difference === 0)).toBe(true);
    expect(groupTotals(stage)[0]).not.toHaveProperty('rank');
    expect(() => appendGroupAction(stage, stage.actions.length, { type: 'simulate', matchId: 'A-1', seed: 42, at })).toThrow('已完成');
    expect(replayGroupStage(JSON.parse(JSON.stringify(stage)))).toEqual(view);
  });
  it.each([1, 3, 5])('BO%i preserves a manually entered game, simulates remaining games and safely undoes only that operation', bestOf => {
    let { stage } = fixture({ mode: 'bo', bestOf });
    if (bestOf > 1) stage = appendGroupAction(stage, 0, { type: 'series', matchId: 'A-1', command: { kind: 'record-winner', winnerEntryId: stage.entries[0]!.id, expectedMatchRevision: 0 }, operation: { actor: '测试', reason: '人工小局', at } });
    const before = replayGroupStage(stage), count = stage.actions.length;
    const simulated = appendGroupAction(stage, count, { type: 'simulate', matchId: 'A-1', seed: 42, at });
    const view = replayGroupStage(simulated), result = view.tournament.matches[0]!.result!;
    expect(result.decision.status).toBe('decided'); expect(Math.max(Number(result.payload.left), Number(result.payload.right))).toBe((bestOf + 1) / 2);
    if (bestOf > 1) expect(seriesPayload(result).games[0]).toEqual(seriesPayload(before.tournament.matches[0]!.result!).games[0]);
    view.tournament.simulation!.history.flatMap(h => h.draws ?? []).forEach(d => validateDraw(d, view.tournament));
    const undone = appendGroupAction(simulated, simulated.actions.length, { type: 'undo', targetAction: count, at, actor: '测试', reason: '撤销模拟' });
    const restored = replayGroupStage(JSON.parse(JSON.stringify(undone)));
    expect(restored.tournament.matches).toEqual(before.tournament.matches);
    expect(restored.tournament.history.length).toBeGreaterThan(before.tournament.history.length);
    expect(restored.tournament.simulation!.history.at(-1)!.kind).toBe('undo');
    expect(JSON.stringify(undone)).not.toContain('"before":');
  });
  it.each(['random', 'strength', 'grade'] as const)('records existing %s algorithm and valid probabilities in score and BO modes', mode => {
    for (const scoring of [{ mode: 'score', draws: 'allowed' }, { mode: 'bo', bestOf: 5 }] as const) {
      let { stage } = fixture(scoring); const ids = stage.entries.map(e => e.id);
      const config = { version: 2 as const, mode, ratings: Object.fromEntries(ids.map((id, i) => [id, i === 0 ? 1900 : 1500])), grades: Object.fromEntries(ids.map((id, i) => [id, i === 0 ? 'S' as const : 'C' as const])) };
      stage = appendGroupAction(stage, 0, { type: 'configure-simulation', config, at });
      stage = appendGroupAction(stage, 1, { type: 'simulate', matchId: 'A-1', seed: 18, at });
      const view = replayGroupStage(stage), draw = view.tournament.simulation!.history[0]!.draws![0]!;
      expect(draw.algorithm).toBe(mode === 'grade' ? 'grade-gap-v1' : mode === 'strength' ? 'elo-400-v1' : 'equal-v1');
      expect(draw.probability).toBeCloseTo(mode === 'random' ? .5 : mode === 'grade' ? .9 : 1 / 1.1);
      expect(replayGroupStage(JSON.parse(JSON.stringify(stage)))).toEqual(view);
    }
  });
  it('rejects stale writes/undo, invalid scores and simulation over existing human results', () => {
    const { stage } = fixture(); const action = { type: 'score' as const, matchId: 'A-1', scores: [2, 0] as const, at, actor: '测试', reason: '手动' };
    const saved = appendGroupAction(stage, 0, action);
    expect(() => appendGroupAction(saved, 0, action)).toThrow('已变化');
    expect(() => appendGroupAction(stage, 0, { ...action, scores: [-1, 0] })).toThrow('整数');
    expect(() => appendGroupAction(saved, 1, { type: 'simulate', matchId: 'A-1', seed: 1, at })).toThrow('已完成');
    const later = appendGroupAction(saved, 1, { ...action, matchId: 'B-1' });
    expect(() => appendGroupAction(later, 2, { type: 'undo', targetAction: 0, at, actor: '测试', reason: '过期撤销' })).toThrow('其他操作');
    expect(stage.actions).toHaveLength(0);
    const restored = appendGroupAction(saved, 1, { type: 'undo', targetAction: 0, at, actor: '测试', reason: '撤销' });
    expect(replayGroupStage(restored).tournament.matches[0]!.result).toBeNull();
    expect(replayGroupStage(restored).tournament.history).toHaveLength(1);
  });
  it('round-trips through existing persistence and rejects quota/stale writes without changing saved data', () => {
    const { multi } = fixture(); const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
    const raw = persistMultiStage(storage, null, multi);
    expect(decodeMultiStageWorkspace(raw)).toEqual(multi);
    const next = updateInternalGroupStage(multi, 'group-stage', 0, { type: 'simulate', matchId: 'A-1', seed: 8, at });
    expect(() => persistMultiStage({ ...storage, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } }, raw, next)).toThrow('配额');
    expect(map.get(MULTISTAGE_KEY)).toBe(raw);
    expect(() => persistMultiStage(storage, null, next)).toThrow('另一页面');
    expect(deriveMultiStageVersion(6, multi)).toBe(7); expect(deriveMultiStageVersion(7, multi)).toBe(7);
  });
  it('rejects demo persistence, unknown fields, orphan stages, version downgrades and immutable snapshot changes', () => {
    const { multi } = fixture();
    for (const edit of [
      (s: typeof multi) => { s.groupStages![0]!.dataOrigin = 'demo'; },
      (s: typeof multi) => { s.events = []; s.activeEventId = null; },
      (s: typeof multi) => { s.version = 6; },
      (s: typeof multi) => { Object.assign(s.groupStages![0]!, { unknown: true }); },
    ]) { const bad = structuredClone(multi); edit(bad); expect(() => validateMultiStageWorkspace(bad)).toThrow(); }
    const raw = JSON.stringify(multi); const storage = { getItem: (key: string) => key === MULTISTAGE_KEY ? raw : null, setItem: () => { throw new Error('不应写入'); } };
    const renamed = structuredClone(multi); renamed.groupStages![0]!.entries[0]!.displayName = '覆盖快照';
    expect(() => persistMultiStage(storage, raw, renamed)).toThrow('快照');
    const removed = { ...multi, groupStages: [] };
    expect(() => persistMultiStage(storage, raw, removed)).toThrow('静默移除');
  });
  it('protects team deletion and parent lock without creating an independent event', () => {
    const { workspace, multi } = fixture();
    expect(planTeamDeletion(workspace, multi, 'p0').blocked.some(r => r.family === 'group')).toBe(true);
    multi.events[0]!.lockedAt = at;
    expect(() => updateInternalGroupStage(multi, 'group-stage', 0, { type: 'simulate', matchId: 'A-1', seed: 1, at })).toThrow('锁定');
    expect(multi.events).toHaveLength(1); expect(workspace.tournaments).toHaveLength(0);
  });
});
