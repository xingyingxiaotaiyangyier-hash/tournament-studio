import { describe, expect, it } from 'vitest';
import type { SwissDrawProposal } from '../../domain/swiss';
import { applySwissDraw, createSwissStage, setSwissMatchResult } from './state';
import { calculateSwissStandings } from './standings';
import { validateSwissDraw } from './validation';
import { at, completedFirstRound, drawFixture, entries, finishRound, resultFixture, stageFixture } from './testFixtures';

describe('prepared Swiss draw validation', () => {
  it('defaults to same-record and checks the entire active field', () => {
    const stage = completedFirstRound();
    expect(stage.rules.pairing).toEqual({ recordMatching: 'same-record', rematches: 'require-confirmation' });
    const proposal = drawFixture(stage);
    expect(validateSwissDraw(stage, proposal)).toHaveLength(16);
    proposal.pairings[0]!.entryIds = ['e1', 'e4'];
    expect(() => validateSwissDraw(stage, proposal)).toThrow('同战绩');
  });

  it('supports a deliberately configured cross-record policy without relaxing default rules', () => {
    const stage = completedFirstRound();
    stage.rules.pairing.recordMatching = 'any-record';
    const proposal = drawFixture(stage);
    const pairs = [['e1', 'e4'], ['e3', 'e2'], ['e5', 'e8'], ['e7', 'e6'], ['e9', 'e12'], ['e11', 'e10'], ['e13', 'e16'], ['e15', 'e14']] as const;
    proposal.pairings = pairs.map((entryIds, i) => ({ matchId: `cross-${i}`, entryIds }));
    expect(() => applySwissDraw(stage, proposal)).not.toThrow();
    stage.rules.pairing.recordMatching = 'same-record';
    expect(() => applySwissDraw(stage, proposal)).toThrow('同战绩');
  });

  it.each(['missing', 'duplicate-entry', 'self-match', 'unknown-entry', 'duplicate-match', 'used-match', 'stale', 'round-gap', 'round-six', 'bad-method', 'external-no-version', 'bad-date'])(
    'rejects an invalid proposal atomically: %s', problem => {
      const stage = completedFirstRound();
      const before = JSON.stringify(stage);
      const proposal = drawFixture(stage);
      if (problem === 'missing') proposal.pairings.pop();
      if (problem === 'duplicate-entry') proposal.pairings[1]!.entryIds = proposal.pairings[0]!.entryIds;
      if (problem === 'self-match') proposal.pairings[0]!.entryIds = ['e1', 'e1'];
      if (problem === 'unknown-entry') proposal.pairings[0]!.entryIds = ['missing', 'e3'];
      if (problem === 'duplicate-match') proposal.pairings[1]!.matchId = proposal.pairings[0]!.matchId;
      if (problem === 'used-match') proposal.pairings[0]!.matchId = stage.rounds[0]!.matches[0]!.matchId;
      if (problem === 'stale') proposal.baseRevision--;
      if (problem === 'round-gap') proposal.roundNumber = 4;
      if (problem === 'round-six') proposal.roundNumber = 6;
      if (problem === 'bad-method') proposal.method = 'unknown' as SwissDrawProposal['method'];
      if (problem === 'external-no-version') proposal.method = 'external';
      if (problem === 'bad-date') proposal.createdAt = 'bad-date';
      expect(() => applySwissDraw(stage, proposal)).toThrow();
      expect(JSON.stringify(stage)).toBe(before);
    });

  it('accepts versioned external prepared pairings and snapshots caller inputs', () => {
    const stage = stageFixture();
    const proposal = { ...drawFixture(stage), method: 'external' as const, algorithm: { id: 'fixture', version: '1', seed: '42' } };
    const next = applySwissDraw(stage, proposal);
    proposal.algorithm.seed = 'changed';
    proposal.pairings[0]!.matchId = 'changed';
    expect(next.drawHistory[0]!.algorithm!.seed).toBe('42');
    expect(next.rounds[0]!.matches[0]!.matchId).not.toBe('changed');
  });

  it('requires exact, reasoned confirmation for all repeated opponents, even with reversed sides', () => {
    const stage = completedFirstRound();
    // Cross-record is an explicit alternate rule, used here to exercise confirmation in isolation.
    stage.rules.pairing.recordMatching = 'any-record';
    const proposal = drawFixture(stage);
    proposal.pairings = stage.rounds[0]!.matches.map((match, i) => ({ matchId: `rematch-${i}`, entryIds: [match.entryIds[1], match.entryIds[0]] }));
    expect(() => validateSwissDraw(stage, proposal)).toThrow('明确确认');
    proposal.rematchConfirmation = { entryPairs: stage.rounds[0]!.matches.map(match => match.entryIds),
      reason: '确认测试异常重赛', unavoidableReason: '测试外部配对失败说明', confirmedBy: 'fixture-user', confirmedAt: at };
    expect(() => validateSwissDraw(stage, proposal)).not.toThrow();
    const next = applySwissDraw(stage, proposal);
    expect(next.drawHistory[1]!.rematchConfirmation).toEqual(proposal.rematchConfirmation);
    stage.rules.pairing.rematches = 'forbid';
    expect(() => validateSwissDraw(stage, proposal)).toThrow('禁止重赛');
    stage.rules.pairing.rematches = 'require-confirmation';
    proposal.rematchConfirmation.entryPairs.pop();
    expect(() => validateSwissDraw(stage, proposal)).toThrow('范围');
  });

  it('rejects a blanket or empty confirmation for a draw with no rematches', () => {
    const stage = stageFixture();
    const proposal = drawFixture(stage);
    proposal.rematchConfirmation = { entryPairs: [], reason: '确认', unavoidableReason: '原因', confirmedBy: 'test', confirmedAt: at };
    expect(() => validateSwissDraw(stage, proposal)).toThrow('范围');
  });

  it('enforces confirmation for same-record rematches under the default policy', () => {
    let stage = completedFirstRound();
    const rows = calculateSwissStandings(stage.entries, stage.rounds, stage.rules);
    stage = applySwissDraw(stage, drawFixture(stage));
    for (const match of stage.rounds[1]!.matches) {
      // Opposite round-two outcomes bring prior opponents into the same 1-1 pool.
      const side = rows.find(row => row.entryId === match.entryIds[0])!.wins === 1 ? 1 : 0;
      stage = setSwissMatchResult(stage, match.matchId, resultFixture(match, side), stage.revision, at);
    }
    const proposal = drawFixture(stage);
    const current = calculateSwissStandings(stage.entries, stage.rounds, stage.rules);
    const oneOne = current.filter(row => row.wins === 1 && row.losses === 1);
    const repeatedPairs = stage.rounds[0]!.matches.filter(match => match.entryIds.every(id => oneOne.some(row => row.entryId === id)));
    const otherPairs = proposal.pairings.filter(pair => !oneOne.some(row => row.entryId === pair.entryIds[0]));
    proposal.pairings = [...otherPairs, ...repeatedPairs.map((match, i) => ({ matchId: `same-rematch-${i}`, entryIds: match.entryIds }))];
    expect(() => validateSwissDraw(stage, proposal)).toThrow('明确确认');
    proposal.rematchConfirmation = { entryPairs: repeatedPairs.map(pair => pair.entryIds), reason: '测试确认',
      unavoidableReason: '仅测试确认接口，不主张此夹具真的无法避免重赛', confirmedBy: 'fixture', confirmedAt: at };
    expect(() => validateSwissDraw(stage, proposal)).not.toThrow();
    for (const field of ['reason', 'unavoidableReason', 'confirmedBy', 'confirmedAt'] as const) {
      const invalid = structuredClone(proposal);
      invalid.rematchConfirmation![field] = '';
      expect(() => validateSwissDraw(stage, invalid)).toThrow();
    }
    proposal.rematchConfirmation.entryPairs.push(proposal.rematchConfirmation.entryPairs[0]!);
    expect(() => validateSwissDraw(stage, proposal)).toThrow('范围');
  });

  it('excludes already qualified and eliminated entries from later draws', () => {
    let stage = completedFirstRound();
    for (let round = 2; round <= 3; round++) stage = finishRound(applySwissDraw(stage, drawFixture(stage)));
    const rows = calculateSwissStandings(stage.entries, stage.rounds, stage.rules);
    for (const status of ['qualified', 'eliminated'] as const) {
      const proposal = drawFixture(stage);
      const excluded = rows.find(row => row.status === status)!;
      proposal.pairings[0]!.entryIds = [excluded.entryId, proposal.pairings[0]!.entryIds[1]];
      expect(() => applySwissDraw(stage, proposal)).toThrow('已出局');
    }
  });

  it.each(['wrong-count', 'same-person', 'same-id', 'bad-seed', 'empty-name', 'bad-policy'])(
    'rejects invalid initial configuration: %s', problem => {
      const participants = entries();
      if (problem === 'wrong-count') participants.pop();
      if (problem === 'same-person') participants[1]!.participantId = participants[0]!.participantId;
      if (problem === 'same-id') participants[1]!.id = participants[0]!.id;
      if (problem === 'bad-seed') participants[0]!.seed = 0;
      if (problem === 'empty-name') participants[0]!.displayName = ' ';
      const policy = { recordMatching: problem === 'bad-policy' ? 'unknown' : 'same-record', rematches: 'require-confirmation' } as Parameters<typeof createSwissStage>[3];
      expect(() => createSwissStage('test', participants, at, policy)).toThrow();
    });
});
