import { describe, expect, it } from 'vitest';
import { createRegisteredTournament, prepareScore } from './actions';
import { deleteTournament, selectTournament } from './tournamentManagement';
import { decodeWorkspace, emptyWorkspace, persistWorkspace } from '../infrastructure/storage';
import { exportBackup, parseBackup } from '../infrastructure/workspaceBackup';

const at = '2026-10-13T10:00:00Z';
function fixture() {
  let s = emptyWorkspace();
  s.participants = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: `队${i}`, attributes: {}, extensions: {} }));
  s.registration = s.participants.map(p => p.id);
  for (const id of ['new', 'playing', 'done']) s = createRegisteredTournament(s, id, id, at);
  s.tournaments[1] = prepareScore(s.tournaments[1]!, 'M1', '2', '1', at).next;
  for (const m of s.tournaments[2]!.matches) s.tournaments[2] = prepareScore(s.tournaments[2]!, m.id, '2', '1', at).next;
  return s;
}
describe('multi-event management', () => {
  it('creates and selects independent events without changing results or registration', () => {
    const s = fixture(), original = JSON.stringify(s);
    const next = selectTournament(s, 'playing');
    expect(s.activeTournamentId).toBe('done'); expect(next.activeTournamentId).toBe('playing');
    expect(next.tournaments).toEqual(s.tournaments); expect(JSON.stringify(s)).toBe(original);
    expect(() => selectTournament(s, 'missing')).toThrow();
    expect(parseBackup(exportBackup(next))).toEqual(next);
  });
  it.each(['new', 'playing', 'done'])('deletes %s only, preserving other histories and profiles', id => {
    const s = fixture(), original = JSON.stringify(s);
    const next = deleteTournament(s, id, JSON.stringify(s.tournaments.find(t => t.id === id)));
    expect(next.tournaments).toEqual(s.tournaments.filter(t => t.id !== id));
    expect(next.participants).toEqual(s.participants); expect(next.registration).toEqual(s.registration);
    expect(next.activeTournamentId).toBe(id === 'done' ? null : 'done');
    expect(JSON.stringify(s)).toBe(original); expect(parseBackup(exportBackup(next))).toEqual(next);
  });
  it('deletes the final event and restores an empty list without removing profiles', () => {
    let s = fixture();
    for (const t of [...s.tournaments]) s = deleteTournament(s, t.id, JSON.stringify(t));
    expect(s.tournaments).toEqual([]); expect(s.activeTournamentId).toBeNull(); expect(s.participants).toHaveLength(8);
    expect(decodeWorkspace(JSON.stringify(s))).toEqual(s);
  });
  it('rejects stale deletion confirmation after event progress changes', () => {
    const s = fixture(), reviewed = JSON.stringify(s.tournaments[0]);
    s.tournaments[0] = prepareScore(s.tournaments[0]!, 'M1', '3', '0', at).next;
    expect(() => deleteTournament(s, 'new', reviewed)).toThrow('赛事已变化');
    expect(() => deleteTournament(s, 'missing', reviewed)).toThrow();
    expect(s.tournaments).toHaveLength(3);
  });
  it('persists switching/deletion, and quota rejection retains the previous bytes', () => {
    const s = fixture(); let raw: string | null = JSON.stringify(s);
    const storage = { getItem: (key?: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : raw, setItem: (_: string, value: string) => { raw = value; } };
    const selected = selectTournament(s, 'playing'); persistWorkspace(storage, raw, selected);
    expect(decodeWorkspace(raw)).toEqual(selected);
    const deleted = deleteTournament(selected, 'playing', JSON.stringify(selected.tournaments[1]));
    const saved = raw;
    expect(() => persistWorkspace({ ...storage, setItem: () => { throw new DOMException('Full', 'QuotaExceededError'); } }, raw, deleted)).toThrow();
    expect(raw).toBe(saved); expect(decodeWorkspace(raw)).toEqual(selected);
    persistWorkspace(storage, raw, deleted); expect(decodeWorkspace(raw)).toEqual(deleted);
  });
});
