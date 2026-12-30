import { describe, expect, it } from 'vitest';
import { composedFixture, at } from './testFixtures';
import { appendComposed, prepareWholeEvent, replayComposed } from './engine';
import { qualification } from './qualification';
import { champion } from '../core/engine';
import { replayGroupStage, groupTotals } from '../groupStage/engine';
import { emptyMultiStageWorkspace, decodeMultiStageWorkspace, persistMultiStage, MULTISTAGE_KEY } from '../infrastructure/multiStageStorage';
import { insertComposed } from './storage';
import { exportUnifiedBackup, parseUnifiedBackup, mergeUnifiedBackup } from '../infrastructure/unifiedBackup';
import { planTeamDeletion, lockAndDeleteTeam } from '../application/teamDeletion';
import { seriesPayload } from '../application/seriesActions';

describe('configured group to eight-player sequential composition', () => {
  it('returns isolated cached views and still rejects changed or corrupt journals', () => {
    const { e } = composedFixture({ mode: 'bo', bestOf: 1 }, 2);
    const next = prepareWholeEvent(e, 42, at).next;
    const view = replayComposed(next);
    view.group.entries[0]!.displayName = '外部修改';
    view.tournament!.matches[0]!.result = null;
    expect(replayComposed(next).group.entries[0]!.displayName).toBe('测试战队0');
    expect(replayComposed(next).tournament!.matches[0]!.result).not.toBeNull();
    const changed = structuredClone(next); changed.actions.push({ type: 'undo', target: 999, at, reason: '无效撤销' });
    expect(() => replayComposed(changed)).toThrow('过期');
  });
  it('uses the production single-game undo while retaining the newer strength configuration', () => {
    let { e } = composedFixture({ mode: 'bo', bestOf: 5 }, 2);
    e = appendComposed(e, 0, { type: 'group', action: { type: 'simulate-next', matchId: 'A-1', seed: 8, at } });
    const config = { ...e.group.simulationConfig, mode: 'strength' as const };
    e = appendComposed(e, 1, { type: 'group', action: { type: 'configure-simulation', config, at } });
    e = appendComposed(e, 2, { type: 'group', action: { type: 'undo-game', matchId: 'A-1', at } });
    const t = replayGroupStage(replayComposed(JSON.parse(JSON.stringify(e))).group).tournament;
    expect(t.simulationConfig!.mode).toBe('strength');
    expect(t.matches[0]!.result).toBeNull();
  });
  it.each(['random', 'strength', 'grade'] as const)('continues partial human BO games to a champion using %s and restores atomic undo', mode => {
    let { e } = composedFixture();
    e.group.simulationConfig = { ...e.group.simulationConfig, version: 2, mode, grades: Object.fromEntries(e.group.entries.map(e => [e.id, 'B' as const])) }; e.playoffs!.simulation = structuredClone(e.group.simulationConfig);
    e = appendComposed(e, 0, { type: 'group', action: { type: 'series', matchId: 'A-1', command: { kind: 'record-winner', winnerEntryId: e.group.entries[0]!.id, expectedMatchRevision: 0 }, operation: { actor: '测试', reason: '人工', at } } });
    const before = JSON.stringify(e), original = replayGroupStage(replayComposed(e).group).tournament.matches[0]!.result;
    const batch = prepareWholeEvent(e, 42, at), view = replayComposed(JSON.parse(JSON.stringify(batch.next)));
    expect(view.tournament, batch.stop).not.toBeNull();
    expect(champion(view.tournament!)).toBeDefined(); expect(JSON.stringify(e)).toBe(before);
    expect(seriesPayload(replayGroupStage(view.group).tournament.matches[0]!.result!).games[0]).toEqual(seriesPayload(original!).games[0]);
    expect(view.tournament!.simulation!.history.flatMap(h => h.draws ?? []).every(d => d.mode === mode)).toBe(true);
    const undone = appendComposed(batch.next, batch.next.actions.length, { type: 'undo', target: 1, at, reason: '撤销整届模拟' });
    const restored = replayComposed(JSON.parse(JSON.stringify(undone)));
    expect(restored.group).toEqual(replayComposed(e).group); expect(restored.tournament).toBeNull(); expect(restored.audit).toHaveLength(3);
    expect(JSON.stringify(batch.next)).not.toContain('"before":');
  });
  it.each([1, 3, 5])('runs BO%i and both existing eight-player templates without rematching groups', bo => {
    for (const format of ['single-elimination-8', 'modified-double-elimination-8-a'] as const) {
      const { e } = composedFixture({ mode: 'bo', bestOf: bo }, 2); e.playoffs!.format = format; e.playoffs!.series.defaultBestOf = bo;
      const batch = prepareWholeEvent(e, 28, at), view = replayComposed(batch.next), q = qualification(view);
      expect(view.tournament, batch.stop).not.toBeNull();
      expect(view.tournament!.matches).toHaveLength(format === 'single-elimination-8' ? 7 : 14);
      for (const m of view.tournament!.matches.slice(0, 4)) {
        const [a, b] = m.entryIds.map(id => q.rows.find(r => r.entryId === id)!);
        expect(new Set([a!.rank, b!.rank])).toEqual(new Set([1, 2])); expect(a!.groupId).not.toBe(b!.groupId);
      }
      expect(champion(view.tournament!)).toBeDefined();
    }
  });
  it('blocks missing rules/config without changing the event', () => {
    const { e } = composedFixture({ mode: 'score', draws: 'allowed' }); const before = JSON.stringify(e);
    expect(() => prepareWholeEvent({ ...e, rules: { ...e.rules, points: null } }, 42, at)).toThrow('积分');
    expect(() => prepareWholeEvent({ ...e, rules: { ...e.rules, perGroup: {} } }, 42, at)).toThrow('晋级名额');
    expect(() => prepareWholeEvent({ ...e, playoffs: null }, 42, at)).toThrow('八强');
    expect(JSON.stringify(e)).toBe(before);
  });
  it('uses head-to-head for two tied teams and retains unresolved multiway ties for repeating round robin', () => {
    let { e } = composedFixture({ mode: 'score', draws: 'allowed' }, 3);
    for (const m of replayGroupStage(e.group).tournament.matches) e = appendComposed(e, e.actions.length, { type: 'group', action: { type: 'score', matchId: m.id, scores: [1, 1], at, actor: '测试', reason: '平局' } });
    expect(qualification(replayComposed(e)).pending).toHaveLength(4);
    e = appendComposed(e, e.actions.length, { type: 'tiebreak-start', at });
    let view = replayComposed(e); expect(view.tiebreaks[0]!.entries).toHaveLength(12);
    for (const m of replayGroupStage(view.tiebreaks[0]!).tournament.matches) e = appendComposed(e, e.actions.length, { type: 'tiebreak', index: 0, action: { type: 'score', matchId: m.id, scores: [0, 0], at, actor: '测试', reason: '仍平局' } });
    expect(qualification(replayComposed(e)).pending).toHaveLength(4);
    e = appendComposed(e, e.actions.length, { type: 'tiebreak-start', at });
    view = replayComposed(e); expect(view.tiebreaks).toHaveLength(2);
    const end = replayComposed(prepareWholeEvent(e, 99, at).next);
    expect(champion(end.tournament!)).toBeDefined();
    expect(groupTotals(end.group).every(r => r.draws === 2)).toBe(true);
  });
  it('supports single game simulate, manual draw, result undo and frozen scoring configuration', () => {
    let { e } = composedFixture();
    e = appendComposed(e, 0, { type: 'group', action: { type: 'simulate-next', matchId: 'A-1', seed: 9, at } });
    expect(replayGroupStage(replayComposed(e).group).tournament.matches[0]!.result!.payload.games).toHaveLength(1);
    e = appendComposed(e, 1, { type: 'undo', target: 0, at, reason: '撤销上一局' });
    expect(replayGroupStage(replayComposed(e).group).tournament.matches[0]!.result).toBeNull();
    expect(() => appendComposed(e, 2, { type: 'undo', target: 0, at, reason: '过期' })).toThrow('过期');
  });
  it('preserves versioned persistence/backup, rejects corrupt/demo imports and quota failures', () => {
    const { w, e } = composedFixture({ mode: 'bo', bestOf: 1 }, 2), finished = prepareWholeEvent(e, 4, at).next;
    const multi = insertComposed(emptyMultiStageWorkspace(), finished), backup = exportUnifiedBackup(w, multi);
    expect(JSON.parse(backup).version).toBe(4); expect(parseUnifiedBackup(backup).multiStage).toEqual(multi);
    expect(mergeUnifiedBackup({ legacy: w, multiStage: emptyMultiStageWorkspace() }, parseUnifiedBackup(backup), 'reject').multiStage.composedEvents).toEqual([finished]);
    const raw = JSON.stringify(multi), storage = { getItem: (key: string) => key === MULTISTAGE_KEY ? raw : null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
    expect(decodeMultiStageWorkspace(raw)).toEqual(multi);
    expect(() => persistMultiStage(storage, raw, multi)).toThrow(/容量|空间|配额/);
    expect(storage.getItem(MULTISTAGE_KEY)).toBe(raw);
    const corrupt = structuredClone(multi); corrupt.composedEvents!.find(item=>item.kind==='composed-event')!.group.dataOrigin = 'demo';
    expect(() => decodeMultiStageWorkspace(JSON.stringify(corrupt))).toThrow('演示');
    expect(planTeamDeletion(w, insertComposed(emptyMultiStageWorkspace(), e), 'p0').blocked).toHaveLength(1);
    const deleted = lockAndDeleteTeam(w, multi, 'p0', at);
    expect(deleted.multi.composedEvents!.find(item=>item.kind==='composed-event')!.lockedAt).toBe(at);
    expect(deleted.multi.composedEvents!.find(item=>item.kind==='composed-event')!.group.entries[0]!.displayName).toBe('测试战队0');
  });
  it('resolves a two-team points tie by their actual head-to-head result', () => {
    let { e } = composedFixture({ mode: 'score', draws: 'allowed' }, 2);
    e.rules.points = { win: 1, draw: 1, loss: 1 };
    for (const m of replayGroupStage(e.group).tournament.matches) e = appendComposed(e, e.actions.length, { type: 'group', action: { type: 'score', matchId: m.id, scores: [2, 1], at, actor: '测试', reason: '验证同分胜负关系' } });
    const view = replayComposed(e), q = qualification(view);
    expect(q.pending).toEqual([]);
    for (const m of replayGroupStage(view.group).tournament.matches) expect(q.rows.find(r => r.entryId === m.entryIds[0])!.rank).toBe(1);
  });
  it('repeats a drawn two-team tiebreak and inherits its latest strength settings', () => {
    let { e } = composedFixture({ mode: 'score', draws: 'allowed' }, 2);
    for (const m of replayGroupStage(e.group).tournament.matches) e = appendComposed(e, e.actions.length, { type: 'group', action: { type: 'score', matchId: m.id, scores: [1, 1], at, actor: '测试', reason: '平局' } });
    e = appendComposed(e, e.actions.length, { type: 'tiebreak-start', at });
    let t = replayComposed(e).tiebreaks[0]!;
    const config = { ...t.simulationConfig, mode: 'strength' as const, ratings: Object.fromEntries(t.entries.map((x, i) => [x.id, i % 2 ? 1000 : 2000])) };
    e = appendComposed(e, e.actions.length, { type: 'tiebreak', index: 0, action: { type: 'configure-simulation', config, at } });
    for (const m of replayGroupStage(t).tournament.matches) e = appendComposed(e, e.actions.length, { type: 'tiebreak', index: 0, action: { type: 'score', matchId: m.id, scores: [2, 2], at, actor: '测试', reason: '加赛仍平局' } });
    e = appendComposed(e, e.actions.length, { type: 'tiebreak-start', at });
    t = replayComposed(JSON.parse(JSON.stringify(e))).tiebreaks[1]!;
    expect(t.simulationConfig).toEqual(config);
    expect(qualification(replayComposed(e)).pending).toHaveLength(4);
  });
  it('changes probability only for future games and rejects a stale undo after settings change', () => {
    let { e } = composedFixture({ mode: 'bo', bestOf: 5 }, 2);
    e = appendComposed(e, 0, { type: 'group', action: { type: 'simulate-next', matchId: 'A-1', seed: 2, at } });
    const before = replayGroupStage(replayComposed(e).group).tournament;
    const config = { version: 2 as const, mode: 'grade' as const, ratings: { ...before.simulationConfig!.ratings }, grades: Object.fromEntries(e.group.entries.map((x, i) => [x.id, i % 2 ? 'C' as const : 'S' as const])) };
    e = appendComposed(e, 1, { type: 'group', action: { type: 'configure-simulation', config, at } });
    expect(() => appendComposed(e, 2, { type: 'undo', target: 0, at, reason: '过期撤销' })).toThrow('过期');
    e = appendComposed(e, 2, { type: 'group', action: { type: 'simulate-next', matchId: 'A-1', seed: 3, at } });
    const after = replayGroupStage(replayComposed(JSON.parse(JSON.stringify(e))).group).tournament;
    expect(seriesPayload(after.matches[0]!.result!).games[0]).toEqual(seriesPayload(before.matches[0]!.result!).games[0]);
    const draws = after.simulation!.history.flatMap(h => h.draws ?? []);
    expect(draws.map(d => d.algorithm)).toEqual(['equal-v1', 'grade-gap-v1']);
    expect(draws[1]!.probability).toBeCloseTo(draws[1]!.grades![0] === 'S' ? 0.9 : 0.1);
  });
  it('rejects overwriting frozen snapshots, completed-event edits and conflicting imports', () => {
    const { w, e } = composedFixture({ mode: 'bo', bestOf: 1 }, 2);
    const multi = insertComposed(emptyMultiStageWorkspace(), e), raw = JSON.stringify(multi);
    const storage = { getItem: (key: string) => key === MULTISTAGE_KEY ? raw : null, setItem: () => { throw new Error('must not write'); } };
    const changed = structuredClone(multi); changed.composedEvents!.find(item=>item.kind==='composed-event')!.group.entries[0]!.displayName = '覆盖快照';
    expect(() => persistMultiStage(storage, raw, changed)).toThrow('快照');
    expect(() => mergeUnifiedBackup({ legacy: w, multiStage: multi }, parseUnifiedBackup(exportUnifiedBackup(w, multi)), 'reject')).toThrow(/冲突/);
    const finished = prepareWholeEvent(e, 5, at).next;
    expect(() => appendComposed({ ...finished, lockedAt: at }, finished.actions.length, { type: 'undo', target: finished.actions.length - 1, at, reason: '锁定测试' })).toThrow('锁定');
    const copy = replayGroupStage(e.group); copy.tournament.entries[0]!.displayName = '外部修改';
    expect(replayGroupStage(e.group).tournament.entries[0]!.displayName).toBe('测试战队0');
  });
  it('keeps incremental and cold stage replay identical across simulation, correction and undo', () => {
    let { e } = composedFixture({ mode: 'bo', bestOf: 3 }, 2);
    for (const id of ['A-1', 'B-1', 'C-1', 'D-1']) {
      const before = JSON.stringify(e);
      const next = appendComposed(e, e.actions.length, { type: 'group', action: { type: 'simulate', matchId: id, seed: 13, at } });
      expect(JSON.stringify(e)).toBe(before); e = next;
    }
    const stage = replayComposed(e).group;
    expect(replayGroupStage(JSON.parse(JSON.stringify(stage)))).toEqual(replayGroupStage(stage));
    e = appendComposed(e, e.actions.length, { type: 'undo', target: e.actions.length - 1, at, reason: '恢复上一场' });
    const restored = replayComposed(JSON.parse(JSON.stringify(e))).group;
    expect(replayGroupStage(restored)).toEqual(replayGroupStage(JSON.parse(JSON.stringify(restored))));
    expect(replayGroupStage(restored).tournament.matches.find(m => m.id === 'D-1')!.result).toBeNull();
  });
});
