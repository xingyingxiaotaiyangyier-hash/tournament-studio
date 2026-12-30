import { describe, expect, it } from 'vitest';
import { createTournament, entryStanding } from './engine';
import { integerScoreRef } from './scoring';
import { modifiedDoubleElimination10 } from '../templates/modified-double-elimination-10';
import { createRegisteredTournament, prepareScore } from '../application/actions';
import { decodeWorkspace, emptyWorkspace } from '../infrastructure/storage';
import { resizeRegistration } from './participants';
import { defaultSeriesConfig, resolveBestOf } from './scorekeeping/config';
import { prepareSeriesChange } from '../application/seriesActions';
import { modifiedDoubleElimination10A, doubleEliminationSeriesConfig } from '../templates/modified-double-elimination-10-a';

const now = '2026-10-11T10:00:00.000Z';
const entries = Array.from({ length: 10 }, (_, index) => ({ id: `e${index + 1}`, participantId: `p${index + 1}`, displayName: '同名选手', seed: index + 1 }));
describe('ten-entry shared engine preparation', () => {
  it('publishes exactly the approved A edges and separates BO stages without changing candidates', () => {
    expect(modifiedDoubleElimination10A.matches).toEqual(modifiedDoubleElimination10('A').matches);
    expect(modifiedDoubleElimination10A.stages.flatMap(stage => stage.rounds)).toEqual(modifiedDoubleElimination10('A').stages[0]!.rounds);
    for (let n = 1; n <= 18; n++) expect(resolveBestOf(doubleEliminationSeriesConfig, modifiedDoubleElimination10A, `M${n}`)).toBe(n <= 9 ? 1 : n <= 17 ? 3 : 5);
    expect(modifiedDoubleElimination10('B').id).toContain('candidate-b');
  });
  it('persists approved A beside legacy eight-person events without rewriting legacy JSON', () => {
    let state = emptyWorkspace();
    state.participants = entries.map(entry => ({ id: entry.participantId, name: entry.displayName, attributes: {}, extensions: {} }));
    state.registration = entries.slice(0, 8).map(entry => entry.participantId);
    state = createRegisteredTournament(state, 'old', '旧赛事', now);
    const old = JSON.stringify(state.tournaments[0]);
    state = resizeRegistration(state, 10);
    state.registration = entries.map(entry => entry.participantId);
    state = createRegisteredTournament(state, 'new', '十人 A', now, doubleEliminationSeriesConfig, modifiedDoubleElimination10A);
    let event = state.tournaments[1]!;
    for (let n = 1; n <= 18; n++) {
      const bestOf = resolveBestOf(event.seriesConfig!, event.template, `M${n}`);
      for (let game = 0; game <= Math.floor(bestOf / 2); game++) event = prepareSeriesChange(event, `M${n}`, { kind: 'record', scores: n === 18 ? [['0'], ['1']] : [['1'], ['0']] }, { actor: '裁判', reason: '完整 A 验证', at: now }).next;
    }
    state.tournaments[1] = event;
    const restored = decodeWorkspace(JSON.stringify(state));
    expect(restored).toEqual(state);
    expect(JSON.stringify(restored.tournaments[0])).toBe(old);
    expect(restored.tournaments[1]!.status).toBe('completed');
    const final = event.matches[17]!.result!.decision;
    if (final.status !== 'decided') throw new Error('missing final');
    expect(entryStanding(event, final.loserEntryId)).toBe('runner-up');
    expect(event.matches.filter(match => match.result?.decision.status === 'decided' && match.result.decision.loserEntryId === final.loserEntryId)).toHaveLength(1);
  });
  it('creates from explicit candidate definitions without changing the original snapshot', () => {
    for (const candidate of ['A', 'B'] as const) {
      const template = modifiedDoubleElimination10(candidate);
      const event = createTournament('t', '测试', entries, integerScoreRef, now, template);
      expect(event.matches).toHaveLength(18);
      expect(event.matches.filter(match => match.status === 'ready').map(match => match.id)).toEqual(['M1', 'M2', 'M4', 'M5']);
      template.matches[0]!.sources = [{ kind: 'seed', seed: 1 }, { kind: 'seed', seed: 2 }];
      expect(event.matches[0]!.entryIds).toEqual(['e8', 'e9']);
      expect(() => createTournament('t', '测试', entries.slice(0, 8), integerScoreRef, now, modifiedDoubleElimination10(candidate))).toThrow();
      expect(() => createTournament('t', '测试', entries.map(entry => ({ ...entry, seed: 1 })), integerScoreRef, now, modifiedDoubleElimination10(candidate))).toThrow();
    }
  });
  it('keeps a first-loss entrant active, eliminates on second loss and labels the no-reset runner-up', () => {
    for (const candidate of ['A', 'B'] as const) for (const finalRightWins of [false, true]) {
      let event = createTournament('t', '测试', entries, integerScoreRef, now, modifiedDoubleElimination10(candidate));
      event = prepareScore(event, 'M1', '1', '0', now).next;
      expect(entryStanding(event, 'e9')).toBe('active');
      for (let n = 2; n <= 18; n++) event = prepareScore(event, `M${n}`, n === 18 && finalRightWins ? '0' : '1', n === 18 && finalRightWins ? '1' : '0', now).next;
      const final = event.matches[17]!.result!.decision;
      if (final.status !== 'decided') throw new Error('missing final');
      expect(entryStanding(event, final.winnerEntryId)).toBe('champion');
      expect(entryStanding(event, final.loserEntryId)).toBe('runner-up');
      expect(entries.filter(entry => entryStanding(event, entry.id) === 'eliminated')).toHaveLength(8);
    }
  });
  it('expands draft seats without losing eight-person registrations and blocks destructive shrink', () => {
    const previous = emptyWorkspace(); previous.registration[0] = 'p1';
    const expanded = resizeRegistration(previous, 10);
    expect(previous.registration).toHaveLength(8);
    expect(expanded.registration).toEqual(['p1', '', '', '', '', '', '', '', '', '']);
    expect(resizeRegistration(expanded, 8).registration).toEqual(previous.registration);
    expanded.registration[9] = 'p10';
    expect(() => resizeRegistration(expanded, 8)).toThrow();
  });
  it('runs either candidate with BO inheritance, restores all eighteen matches and safely clears both paths', () => {
    for (const candidate of ['A', 'B'] as const) for (let bits = 0; bits < 8; bits++) {
      const template = modifiedDoubleElimination10(candidate);
      let state = resizeRegistration(emptyWorkspace(), 10);
      state.participants = entries.map(entry => ({ id: entry.participantId, name: entry.displayName, attributes: {}, extensions: {} }));
      state.registration = entries.map(entry => entry.participantId);
      const config = { ...structuredClone(defaultSeriesConfig), defaultBestOf: 7, stageBestOf: { knockout: 3 }, matchBestOf: { M3: 1 } };
      state = createRegisteredTournament(state, 't', '逐局十人赛', now, config, template);
      let event = state.tournaments[0]!;
      for (let n = 1; n <= 18; n++) {
        const bestOf = resolveBestOf(config, template, `M${n}`);
        const side = (bits >> ((n - 1) % 3)) & 1;
        for (let game = 0; game <= Math.floor(bestOf / 2); game++) event = prepareSeriesChange(event, `M${n}`,
          { kind: 'record', scores: side ? [['0'], ['1']] : [['1'], ['0']] }, { actor: '测试裁判', reason: '逐局验证', at: now }).next;
      }
      expect(event.status).toBe('completed');
      expect(event.matches).toHaveLength(18);
      state.tournaments = [event];
      expect(decodeWorkspace(JSON.stringify(state))).toEqual(state);
      const change = prepareSeriesChange(event, 'M3', { kind: 'rescore', index: 1, expectedRevision: 1, scores: [['0'], ['0']] }, { actor: '测试裁判', reason: '撤销胜负复核', at: now });
      expect(change.invalidatedMatchIds).toContain(candidate === 'A' ? 'M13' : 'M12');
      expect(change.invalidatedMatchIds).toContain('M7');
      expect(change.invalidatedMatchIds).toContain('M18');
      expect(change.next.matches[17]!.result).toBeNull();
      state.tournaments = [change.next];
      expect(decodeWorkspace(JSON.stringify(state))).toEqual(state);
      const bad = structuredClone(state);
      bad.tournaments[0]!.template.matches[9]!.sources = [{ kind: 'match-result', matchId: 'M3', outcome: 'loser' }, bad.tournaments[0]!.template.matches[9]!.sources[1]];
      expect(() => decodeWorkspace(JSON.stringify(bad))).toThrow();
    }
  });
});
