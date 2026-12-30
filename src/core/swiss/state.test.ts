import { describe, expect, it } from 'vitest';
import type { SwissStage } from '../../domain/swiss';
import { multiStageStatus } from '../../domain/multiStage';
import { decodeWorkspace, emptyWorkspace } from '../../infrastructure/storage';
import { calculateSwissStandings } from './standings';
import { applySwissDraw, createMultiStageTournament, createSwissStage, markSwissMatchStarted, setSwissMatchResult } from './state';
import { at, completedFirstRound, drawFixture, entries, finishRound, resultFixture, stageFixture } from './testFixtures';

describe('Swiss state and locks', () => {
  it('creates a separate multi-stage model with isolated entry snapshots', () => {
    const participants = entries();
    const event = createMultiStageTournament('event', '多阶段测试', participants, at);
    participants[0]!.displayName = 'changed';
    expect(event.swiss.entries[0]!.displayName).not.toBe('changed');
    expect(event.playoffs).toEqual({ status: 'unconfigured' });
    expect(multiStageStatus(event)).toBe('swiss-ready');
    event.swiss = applySwissDraw(event.swiss, drawFixture(event.swiss));
    expect(multiStageStatus(event)).toBe('swiss-active');
  });

  it('redraws only the unstarted current round, retaining immutable draw history', () => {
    let stage = stageFixture();
    stage = applySwissDraw(stage, drawFixture(stage));
    const old = JSON.stringify(stage);
    const proposal = drawFixture(stage, 1);
    const next = applySwissDraw(stage, proposal);
    expect(JSON.stringify(stage)).toBe(old);
    expect(next.rounds).toHaveLength(1);
    expect(next.drawHistory).toHaveLength(2);
    expect(next.drawHistory[1]!.replacesDrawId).toBe(stage.rounds[0]!.drawId);
    expect(next.drawHistory[0]).toEqual(stage.drawHistory[0]);
    expect(next.drawHistory[1]!.standings.every(row => row.wins === 0 && row.losses === 0)).toBe(true);
    expect(() => applySwissDraw(next, proposal)).toThrow('过期');
    expect(() => markSwissMatchStarted(next, stage.rounds[0]!.matches[0]!.matchId, next.revision, at)).toThrow('已替代');
  });

  it('rejects replaying a draw ID even with a fresh revision', () => {
    const initial = stageFixture();
    const proposal = drawFixture(initial);
    const stage = applySwissDraw(initial, proposal);
    expect(() => applySwissDraw(stage, { ...proposal, baseRevision: stage.revision })).toThrow('编号已存在');
  });

  it('locks when a committed start occurs, but never changes the input stage', () => {
    const initial = stageFixture();
    const stage = applySwissDraw(initial, drawFixture(initial));
    const match = stage.rounds[0]!.matches[0]!;
    const next = markSwissMatchStarted(stage, match.matchId, stage.revision, at);
    expect(stage.rounds[0]!.startedAt).toBeNull();
    expect(next.rounds[0]!.status).toBe('in-progress');
    expect(() => applySwissDraw(next, drawFixture(next, 1))).toThrow('已开始');
    expect(() => markSwissMatchStarted(next, match.matchId, next.revision, at)).toThrow('已经开始');
  });

  it.each(['manual', 'simulation'] as const)('locks after a pending %s result and stays locked after undo', origin => {
    let stage = stageFixture();
    stage = applySwissDraw(stage, drawFixture(stage));
    const match = stage.rounds[0]!.matches[0]!;
    stage = setSwissMatchResult(stage, match.matchId, { ...resultFixture(match), origin, decision: { status: 'pending', reason: '平局待裁定' } }, stage.revision, at);
    expect(() => applySwissDraw(stage, drawFixture(stage, 1))).toThrow('已开始');
    stage = setSwissMatchResult(stage, match.matchId, null, stage.revision, at);
    expect(stage.rounds[0]!.startedAt).toBe(at);
    expect(stage.rounds[0]!.matches[0]!.startedAt).toBe(at);
    expect(() => applySwissDraw(stage, drawFixture(stage, 1))).toThrow('已开始');
  });

  it('does not advance an incomplete round or treat one completed round as the entire event', () => {
    let stage = stageFixture();
    stage = applySwissDraw(stage, drawFixture(stage));
    const proposal = { ...drawFixture(stage, 1), roundNumber: 2 };
    expect(() => applySwissDraw(stage, proposal)).toThrow('完成当前轮');
    stage = finishRound(stage);
    expect(stage.rounds[0]!.status).toBe('completed');
    expect(stage.status).toBe('active');
    expect(() => applySwissDraw(stage, drawFixture(stage, 1))).toThrow('已开始');
  });

  it('permits correction/undo before the next draw, seals previous results after it', () => {
    let stage = completedFirstRound();
    const first = stage.rounds[0]!.matches[0]!;
    stage = setSwissMatchResult(stage, first.matchId, resultFixture(first, 1), stage.revision, at);
    expect(stage.rounds[0]!.status).toBe('completed');
    const undo = setSwissMatchResult(stage, first.matchId, null, stage.revision, at);
    expect(undo.rounds[0]!.status).toBe('in-progress');
    stage = applySwissDraw(stage, drawFixture(stage));
    expect(stage.rounds[0]!.status).toBe('sealed');
    expect(stage.rounds[0]!.sealedAt).toBe(at);
    expect(() => setSwissMatchResult(stage, first.matchId, null, stage.revision, at)).toThrow('后续轮次');
    stage = applySwissDraw(stage, drawFixture(stage, 2));
    expect(stage.drawHistory.at(-1)!.replacesDrawId).not.toBeNull();
    expect(() => setSwissMatchResult(stage, first.matchId, resultFixture(first), stage.revision, at)).toThrow('后续轮次');
  });

  it('invalidates old draw previews when a result is corrected', () => {
    let stage = completedFirstRound();
    const proposal = drawFixture(stage);
    const first = stage.rounds[0]!.matches[0]!;
    stage = setSwissMatchResult(stage, first.matchId, resultFixture(first, 1), stage.revision, at);
    expect(() => applySwissDraw(stage, proposal)).toThrow('过期');
  });

  it('rejects stale results, duplicate submissions, nonexistent matches and empty undo', () => {
    const initial = stageFixture();
    const stage = applySwissDraw(initial, drawFixture(initial));
    const match = stage.rounds[0]!.matches[0]!;
    const result = resultFixture(match);
    expect(() => setSwissMatchResult(stage, match.matchId, null, stage.revision, at)).toThrow('没有可撤销');
    expect(() => setSwissMatchResult(stage, 'missing', result, stage.revision, at)).toThrow('不存在');
    const next = setSwissMatchResult(stage, match.matchId, result, stage.revision, at);
    expect(() => setSwissMatchResult(next, match.matchId, result, stage.revision, at)).toThrow('过期');
    expect(() => setSwissMatchResult(next, match.matchId, result, next.revision, at)).toThrow('版本重复');
  });

  it('round-trips partial state and draw history as JSON without touching browser storage', () => {
    let stage = completedFirstRound();
    stage = applySwissDraw(stage, drawFixture(stage));
    stage = applySwissDraw(stage, drawFixture(stage, 2));
    const match = stage.rounds[1]!.matches[0]!;
    stage = setSwissMatchResult(stage, match.matchId, { ...resultFixture(match), decision: { status: 'pending', reason: '未结束' }, payload: { bestOf: 5, left: 1, right: 1 } }, stage.revision, at);
    const restored: SwissStage = JSON.parse(JSON.stringify(stage));
    expect(restored).toEqual(stage);
    expect(calculateSwissStandings(restored.entries, restored.rounds, restored.rules)).toEqual(calculateSwissStandings(stage.entries, stage.rounds, stage.rules));
    expect(() => applySwissDraw(restored, drawFixture(restored, 2))).toThrow('已开始');
    expect(() => setSwissMatchResult(restored, restored.rounds[0]!.matches[0]!.matchId, null, restored.revision, at)).toThrow('后续轮次');
  });

  it('does not reinterpret new events as legacy workspace tournaments', () => {
    const old = emptyWorkspace();
    expect(decodeWorkspace(JSON.stringify(old))).toEqual(old);
    const event = createMultiStageTournament('event', '新模型', entries(), at);
    expect(() => decodeWorkspace(JSON.stringify({ ...old, tournaments: [event], activeTournamentId: event.id }))).toThrow();
  });

  it.each(Array.from({ length: 16 }, (_, index) => index))('finishes a 33-match / five-round path with 8 qualifiers (sample %s)', seed => {
    const event = createMultiStageTournament('event', '完整瑞士轮', entries(), at);
    let stage = event.swiss;
    let randomState = seed + 1;
    for (let roundNumber = 1; roundNumber <= 5; roundNumber++) {
      stage = applySwissDraw(stage, drawFixture(stage));
      const beforeRows = calculateSwissStandings(stage.entries, stage.rounds.slice(0, -1), stage.rules);
      const matchCount = [8, 8, 8, 6, 3][roundNumber - 1]!;
      expect(stage.rounds.at(-1)!.matches).toHaveLength(matchCount);
      for (const match of stage.rounds.at(-1)!.matches) {
        const a = beforeRows.find(row => row.entryId === match.entryIds[0])!;
        const b = beforeRows.find(row => row.entryId === match.entryIds[1])!;
        expect(a.status).toBe('active'); expect(b.status).toBe('active');
        expect(a.wins).toBe(b.wins); expect(a.losses).toBe(b.losses);
        expect(a.opponentIds).not.toContain(b.entryId);
        randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
        const side = seed === 0 ? 0 : seed === 1 ? 1 : randomState >>> 31;
        stage = setSwissMatchResult(stage, match.matchId, resultFixture(match, side as 0 | 1), stage.revision, at);
      }
      expect(stage.status).toBe(roundNumber === 5 ? 'completed' : 'active');
    }
    const rows = calculateSwissStandings(stage.entries, stage.rounds, stage.rules);
    expect(stage.rounds.flatMap(round => round.matches)).toHaveLength(33);
    expect(rows.filter(row => row.status === 'qualified')).toHaveLength(8);
    expect(rows.filter(row => row.status === 'eliminated')).toHaveLength(8);
    expect(rows.filter(row => row.wins === 3 && row.losses === 0)).toHaveLength(2);
    expect(rows.filter(row => row.wins === 3 && row.losses === 1)).toHaveLength(3);
    expect(rows.filter(row => row.wins === 3 && row.losses === 2)).toHaveLength(3);
    expect(rows.filter(row => row.losses === 3).every(row => row.wins < 3)).toBe(true);
    event.swiss = stage;
    expect(multiStageStatus(event)).toBe('playoffs-configuration');
    expect(event.playoffs.status).toBe('unconfigured');
    expect(() => applySwissDraw(stage, { ...drawFixture(stageFixture()), baseRevision: stage.revision, roundNumber: 6 })).toThrow('已经结束');
  });

  it('isolates configured pairing policies between events', () => {
    const policy = { recordMatching: 'any-record', rematches: 'forbid' } as const;
    const alternate = createSwissStage('alternate', entries(), at, policy);
    alternate.rules.pairing.recordMatching = 'same-record';
    expect(policy.recordMatching).toBe('any-record');
    expect(stageFixture().rules.pairing.rematches).toBe('require-confirmation');
  });
});
