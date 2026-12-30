import { describe, expect, it } from 'vitest';
import { assertSelectionFitsCapacity, resizeRegistration } from '../core/participants';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { emptyWorkspace, decodeWorkspace, persistWorkspace, STORAGE_KEY } from '../infrastructure/storage';
import { emptyMultiStageWorkspace, decodeMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import { exportUnifiedBackup, parseUnifiedBackup } from '../infrastructure/unifiedBackup';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import { createRegisteredTournament } from './actions';
import { createSwissEvent } from './swissActions';

const at = '2026-11-03T12:00:00.000Z';
function fixture() {
  const w = emptyWorkspace();
  w.regions = ['cn', 'eu'].map(id => ({ id, name: id === 'cn' ? '中国赛区' : '欧洲赛区', createdAt: at, updatedAt: at }));
  w.participants = Array.from({ length: 18 }, (_, i) => ({ id: `p${i}`, name: `队伍${i}`, regionId: i < 8 ? 'cn' : 'eu', attributes: {}, extensions: {} }));
  w.registration = w.participants.slice(8).map(p => p.id);
  return w;
}

describe('creation selections are independent from persisted seed seats', () => {
  it('allows an empty regional selection at capacity eight without resizing a full ten-seat draft', () => {
    const w = fixture(), original = structuredClone(w);
    expect(() => assertSelectionFitsCapacity([], singleElimination8.entrantCount)).not.toThrow();
    expect(() => resizeRegistration(w, 8)).toThrow('避免丢失种子安排');
    expect(w).toEqual(original);
  });
  it('permits only empty trailing seats to be removed, preserving gaps and real seed positions', () => {
    const w = fixture();
    w.registration = ['p0', '', '', 'p3', '', '', '', 'p7', '', ''];
    const original = structuredClone(w);
    expect(resizeRegistration(w, 8).registration).toEqual(original.registration.slice(0, 8));
    expect(w).toEqual(original);
    w.registration[9] = 'p8';
    expect(() => resizeRegistration(w, 8)).toThrow('避免丢失种子安排');
    expect(w.registration[9]).toBe('p8');
  });
  it.each([[10, 8], [16, 8]])('rejects shrinking %i selected teams to %i without changing their order', (count, capacity) => {
    const selected = fixture().participants.slice(0, count).reverse().map(p => p.id);
    const before = [...selected];
    expect(() => assertSelectionFitsCapacity(selected, capacity)).toThrow(`当前已选择 ${count}`);
    expect(selected).toEqual(before);
    expect(() => assertSelectionFitsCapacity(selected.slice(0, capacity), capacity)).not.toThrow();
  });
  it.each([8, 10, 16])('retains valid selection when expanding to %i', capacity => {
    const selected = ['p5', 'p2'];
    expect(() => assertSelectionFitsCapacity(selected, capacity)).not.toThrow();
    expect(selected).toEqual(['p5', 'p2']);
  });
  it.each([singleElimination8, modifiedDoubleElimination8A, modifiedDoubleElimination10A])('$id uses explicit team selection, not stale registration or the previous event', template => {
    const w = fixture();
    const old = createRegisteredTournament(w, 'old', '旧十人赛事', at, defaultSeriesConfig, modifiedDoubleElimination10A);
    const baseline = structuredClone(old);
    const ids = w.participants.slice(0, template.entrantCount).reverse().map(p => p.id);
    const next = createRegisteredTournament(old, 'new', '新赛事', at, defaultSeriesConfig, template, 'score', { participantIds: ids, ...(template.entrantCount === 8 ? { region: w.regions![0] } : {}) });
    expect(next.tournaments[1]!.entries.map(e => e.participantId)).toEqual(ids);
    expect(next.tournaments[1]!.entries.map(e => e.seed)).toEqual(ids.map((_, i) => i + 1));
    expect(next.tournaments[1]!.template).toEqual(template);
    expect(next.registration).toEqual(w.registration);
    expect(next.tournaments[0]).toEqual(baseline.tournaments[0]);
    expect(old).toEqual(baseline);
    let raw: string | null = JSON.stringify(old);
    const storage = { getItem: (key: string) => key === STORAGE_KEY ? raw : null, setItem: (_key: string, value: string) => { raw = value; } };
    const saved = persistWorkspace(storage, raw, next);
    expect(decodeWorkspace(saved)).toEqual(next);
    expect(parseUnifiedBackup(exportUnifiedBackup(next, emptyMultiStageWorkspace(), at)).legacy).toEqual(next);
  });
  it.each([
    [],
    ['p0'],
    ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'],
    ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p6'],
    ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', ''],
    ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'missing'],
    ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p8'],
  ])('still rejects incomplete, excess, duplicate, blank, unknown and ineligible selection: %j', (...ids: string[]) => {
    const w = fixture(), before = structuredClone(w);
    expect(() => createRegisteredTournament(w, 'bad', '无效赛事', at, defaultSeriesConfig, singleElimination8, 'score', { participantIds: ids, region: w.regions![0] })).toThrow();
    expect(w).toEqual(before);
  });
  it.each([8, 16] as const)('Swiss %i seats restore and export independently of the ten-seat legacy draft', size => {
    const w = fixture(), before = structuredClone(w);
    const chosen = w.participants.slice(0, size).reverse();
    const event = createSwissEvent('swiss', '瑞士轮', chosen, 'winner', defaultSeriesConfig, at, { normal: 1, decisive: 3 }, size, size === 8 ? w.regions![0] : null, w.regions);
    const multi = { ...emptyMultiStageWorkspace(), events: [event], activeEventId: event.id };
    expect(decodeMultiStageWorkspace(JSON.stringify(multi))).toEqual(multi);
    const restored = parseUnifiedBackup(exportUnifiedBackup(w, multi, at));
    expect(restored.legacy).toEqual(w);
    expect(restored.multiStage).toEqual(multi);
    expect(event.entries.map(e => e.participantId)).toEqual(chosen.map(p => p.id));
    expect(w).toEqual(before);
    expect(() => createSwissEvent('bad', '不足人数', chosen.slice(1), 'winner', defaultSeriesConfig, at, undefined, size)).toThrow();
  });
  it('does not normalize or rewrite a ten-seat draft while loading, and refuses invalid seats on save', () => {
    const w = fixture(), original = JSON.stringify(w);
    expect(decodeWorkspace(original).registration).toEqual(w.registration);
    let raw = original;
    const storage = { getItem: (key: string) => key === STORAGE_KEY ? raw : null, setItem: (_: string, value: string) => { raw = value; } };
    for (const registration of [Array(9).fill(''), ['unknown', ...Array(9).fill('')], ['p0', 'p0', ...Array(8).fill('')]]) {
      expect(() => persistWorkspace(storage, original, { ...w, registration })).toThrow();
      expect(raw).toBe(original);
    }
  });
});
