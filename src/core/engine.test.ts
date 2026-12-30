import { describe, expect, it, vi } from 'vitest';
import { champion, createTournament, descendantMatchIds, rebuildTournament, previewResultChange } from './engine';
import { integerScoreRef, integerScoreRule, parseScore } from './scoring';
import { prepareScore, createRegisteredTournament } from '../application/actions';
import { assignSeed, deleteParticipant, saveParticipant } from './participants';
import { emptyWorkspace } from '../infrastructure/storage';

const now = '2026-10-10T14:00:00.000Z';
export function fixture() {
  return createTournament('test', '通用测试赛', Array.from({ length: 8 }, (_, i) => ({ id: `e${i + 1}`, participantId: `p${i + 1}`, displayName: `选手 ${i + 1}`, seed: i + 1 })), integerScoreRef, now);
}
function finish() {
  let tournament = fixture();
  for (const match of tournament.matches) tournament = prepareScore(tournament, match.id, '2', '0', now).next;
  return tournament;
}

function freezeDeep(value: unknown) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freezeDeep);
  }
}

describe('owned reconstruction copies', () => {
  it('copies a result proposal once and isolates nested output from both inputs', () => {
    const original = finish();
    const result = prepareScore(original, 'M1', '0', '2', now).next.matches[0]!.result!;
    const before = JSON.stringify(original), resultBefore = JSON.stringify(result);
    freezeDeep(original); freezeDeep(result);
    const spy = vi.spyOn(globalThis, 'structuredClone');
    let preview;
    try {
      preview = previewResultChange(original, result);
      const tournamentCopies = spy.mock.calls.filter(([value]) => value && typeof value === 'object' && 'matches' in value && 'history' in value);
      expect(tournamentCopies).toHaveLength(1);
    } finally { spy.mockRestore(); }
    expect(preview.invalidatedMatchIds).toEqual(['M5', 'M7']);
    preview.next.entries[0]!.displayName = 'changed';
    preview.next.template.stages[0]!.name = 'changed';
    preview.next.matches[0]!.result!.payload.left = 99;
    preview.next.history.at(-1)!.clearedResults[0]!.payload.left = 99;
    expect(JSON.stringify(original)).toBe(before);
    expect(JSON.stringify(result)).toBe(resultBefore);
  });

  it('keeps public rebuild detached and does not mutate inputs when validation throws', () => {
    const original = finish(), before = JSON.stringify(original);
    freezeDeep(original);
    const rebuilt = rebuildTournament(original);
    rebuilt.history[0]!.replacement.payload.left = 99;
    rebuilt.entries[0]!.displayName = 'changed';
    expect(JSON.stringify(original)).toBe(before);
    const broken = structuredClone(original);
    broken.matches[0]!.result!.entryIds = ['invalid', 'other'];
    const brokenBefore = JSON.stringify(broken);
    freezeDeep(broken);
    expect(() => rebuildTournament(broken)).toThrow('不一致');
    expect(JSON.stringify(broken)).toBe(brokenBefore);
  });
});

describe('participants and registration', () => {
  it('adds, edits and deletes profiles without altering event snapshots', () => {
    let state = emptyWorkspace();
    for (let i = 1; i <= 8; i++) { state = saveParticipant(state, `p${i}`, `选手 ${i}`); state = assignSeed(state, i, `p${i}`); }
    state = createRegisteredTournament(state, 'event', '第一届', now);
    state = saveParticipant(state, 'p1', '新名称');
    expect(state.participants[0]?.name).toBe('新名称');
    state = deleteParticipant(state, 'p1');
    expect(state.participants).toHaveLength(7);
    expect(state.registration[0]).toBe('');
    expect(state.tournaments[0]?.entries[0]?.displayName).toBe('选手 1');
  });
  it('rejects invalid names, duplicate and nonexistent seed assignments', () => {
    const state = saveParticipant(emptyWorkspace(), 'p1', '选手');
    expect(() => saveParticipant(state, 'p2', '  ')).toThrow();
    expect(() => assignSeed(assignSeed(state, 1, 'p1'), 2, 'p1')).toThrow();
    expect(() => assignSeed(state, 1, 'missing')).toThrow();
    expect(() => assignSeed(state, 9, 'p1')).toThrow();
    expect(() => createRegisteredTournament(state, 'event', '比赛', now)).toThrow();
  });
});

describe('integer scoring', () => {
  it.each(['', ' ', '-1', '1.5', 'NaN', 'Infinity', '1e3', '9007199254740992'])('rejects invalid input %s', value => expect(() => parseScore(value)).toThrow());
  it('accepts zero and integers, and does not choose a tie winner', () => {
    expect(parseScore('0')).toBe(0);
    expect(parseScore('12')).toBe(12);
    expect(integerScoreRule.evaluate(['a', 'b'], { left: 3, right: 2 }, {})).toEqual({ status: 'decided', winnerEntryId: 'a', loserEntryId: 'b' });
    expect(integerScoreRule.evaluate(['a', 'b'], { left: 0, right: 0 }, {}).status).toBe('pending');
    expect(() => integerScoreRule.evaluate(['a', 'b'], { left: 0.5, right: 0 }, {})).toThrow();
  });
});

describe('live single elimination engine', () => {
  it('creates exactly seven matches with four ready and three blocked', () => {
    const tournament = fixture();
    expect(tournament.matches).toHaveLength(7);
    expect(tournament.matches.filter(match => match.status === 'ready')).toHaveLength(4);
    expect(tournament.matches[0]?.entryIds).toEqual(['e1', 'e8']);
    expect(() => prepareScore(tournament, 'M5', '1', '0', now)).toThrow();
  });
  it('rejects duplicate seeds, duplicate entrants and incorrect counts', () => {
    const entries = fixture().entries;
    expect(() => createTournament('x', '赛', entries.slice(1), integerScoreRef, now)).toThrow();
    expect(() => createTournament('x', '赛', entries.map(entry => ({ ...entry, seed: 1 })), integerScoreRef, now)).toThrow();
    expect(() => createTournament('x', '赛', entries.map(entry => ({ ...entry, participantId: 'same' })), integerScoreRef, now)).toThrow();
  });
  it('advances correctly for all 128 possible outcomes without mutating inputs', () => {
    for (let path = 0; path < 128; path++) {
      let tournament = fixture();
      const eliminated = new Set<string>();
      for (let index = 0; index < 7; index++) {
        const match = tournament.matches[index]!;
        expect(match.status).toBe('ready');
        match.entryIds.forEach(id => expect(eliminated.has(id!)).toBe(false));
        const before = JSON.stringify(tournament);
        const winningSide = (path >> index) & 1;
        const preview = prepareScore(tournament, match.id, winningSide === 0 ? '3' : '0', winningSide === 1 ? '3' : '0', now);
        expect(JSON.stringify(tournament)).toBe(before);
        eliminated.add(match.entryIds[1 - winningSide]!);
        tournament = preview.next;
      }
      expect(tournament.status).toBe('completed');
      expect(champion(tournament)).toBeDefined();
      expect(eliminated.size).toBe(7);
      expect(eliminated.has(champion(tournament)!.id)).toBe(false);
    }
  });
  it('keeps ties pending and allows later non-tie scores', () => {
    let tournament = prepareScore(fixture(), 'M1', '0', '0', now).next;
    expect(tournament.matches[0]?.status).toBe('pending');
    expect(tournament.matches[4]?.entryIds[0]).toBeNull();
    tournament = prepareScore(tournament, 'M1', '0', '1', now).next;
    expect(tournament.matches[4]?.entryIds[0]).toBe('e8');
  });
  it('invalidates only descendants when a historical winner changes', () => {
    const original = finish();
    const preview = prepareScore(original, 'M1', '0', '2', now);
    expect(preview.invalidatedMatchIds).toEqual(['M5', 'M7']);
    expect(preview.next.matches[4]?.result).toBeNull();
    expect(preview.next.matches[6]?.result).toBeNull();
    expect(preview.next.matches[5]?.result).toEqual(original.matches[5]?.result);
    expect(preview.next.matches[4]?.entryIds[0]).toBe('e8');
    expect(champion(preview.next)).toBeUndefined();
    expect(original.status).toBe('completed');
    expect(preview.next.history.at(-1)?.clearedResults).toHaveLength(2);
    let updated = prepareScore(preview.next, 'M5', '2', '0', now).next;
    updated = prepareScore(updated, 'M7', '2', '0', now).next;
    expect(champion(updated)?.id).toBe('e8');
  });
  it('preserves later results when winner stays unchanged and ignores duplicate scores', () => {
    const original = finish();
    const preview = prepareScore(original, 'M1', '5', '0', now);
    expect(preview.invalidatedMatchIds).toEqual([]);
    expect(preview.next.matches[6]?.result).toEqual(original.matches[6]?.result);
    expect(champion(preview.next)?.id).toBe('e1');
    expect(prepareScore(original, 'M1', '2', '0', now).next).toBe(original);
  });
  it('removes the champion when a historic score becomes a tie', () => {
    const updated = prepareScore(finish(), 'M1', '2', '2', now).next;
    expect(updated.matches[4]?.status).toBe('blocked');
    expect(updated.matches[6]?.status).toBe('blocked');
    expect(champion(updated)).toBeUndefined();
    expect(descendantMatchIds(updated, 'M7')).toEqual([]);
  });
  it('keeps result identifiers unique and revisions increasing after a downstream reset', () => {
    const original = finish();
    let updated = prepareScore(original, 'M1', '0', '2', now).next;
    updated = prepareScore(updated, 'M5', '2', '0', now).next;
    updated = prepareScore(updated, 'M7', '2', '0', now).next;
    const results = updated.history.map(revision => revision.replacement);
    expect(new Set(results.map(result => result.id)).size).toBe(results.length);
    expect(updated.matches[4]?.result?.revision).toBe(2);
    expect(updated.matches[6]?.result?.revision).toBe(2);
  });
  it('rejects broken dependencies and stale result participants', () => {
    const broken = fixture();
    broken.template.matches[0]!.sources = [{ kind: 'match-result', matchId: 'M7', outcome: 'winner' }, { kind: 'seed', seed: 8 }];
    expect(() => rebuildTournament(broken)).toThrow();
    const stale = finish();
    stale.matches[0]!.result!.entryIds = ['e2', 'e3'];
    expect(() => rebuildTournament(stale)).toThrow();
  });
});
