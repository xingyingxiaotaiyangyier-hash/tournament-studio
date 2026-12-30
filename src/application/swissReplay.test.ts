import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as simulation from './simulation';
import { replaySwissEvent } from './swissActions';
import { prepareSwissBatch, randomFirstRound } from './swissBatchSimulation';
import { swissRoundTournament } from './swissMatchAdapter';
import { act, at, swissFixture } from '../test/phase4Fixtures';
import type { SwissEvent } from '../domain/swissEvent';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reload = (event: SwissEvent): SwissEvent => JSON.parse(JSON.stringify(event));
const undo = (e: SwissEvent, id: string) => act(e, { type: 'simulation-batch-undo', batchId: id, at });

describe('bounded Swiss batch replay', () => {
  // Captured from the correct pre-optimization implementation, including all view fields
  // and audit commands. Avoid comparing only two executions of the new implementation.
  it.each([
    [false, '5587274e31de63312d0e9e8cdbba5fea0c7acdb86b0de29f0a19473795f01f60', 'c33805bebb74e654b02f8f8d6a1e97988209d3c256a1f54cde1d71cf78e8df90'],
    [true, '4fcf721b11e38cd1fe7c3ec647dd260e6058f380856e5ee1a67960788d2291f1', '5db777809c170a89992bb8193d9e700c02271148cbd39455822b88fc5209d796'],
  ] as const)('preserves the original cold/warm result and audit, manual=%s', (manual, viewHash, actionHash) => {
    let e = swissFixture(manual ? 'strength' : 'random');
    if (manual) {
      const m = swissRoundTournament(e, replaySwissEvent(e), 1).matches[0]!;
      e = act(e, { type: 'series', roundNumber: 1, matchId: m.id, command: { kind: 'record-winner', winnerEntryId: m.entryIds[0]!, expectedMatchRevision: 0 }, operation: { actor: 'referee', reason: 'manual', at } });
    }
    for (let i = 0; i < 4; i++) {
      e = prepareSwissBatch(e, 'current', 123, `cycle-${i}`, at).next;
      e = undo(reload(e), `cycle-${i}`);
    }
    expect(hash(replaySwissEvent(e))).toBe(viewHash);
    expect(hash(replaySwissEvent(reload(e)))).toBe(viewHash);
    expect(hash(e.actions)).toBe(actionHash);
    expect(JSON.stringify(e)).not.toContain('roundTournaments');
    expect(() => randomFirstRound(e, 1, 'locked', at)).toThrow('锁定');
  });

  it('executes each audited match once on cold load after 1/2/3/4/8 cycles', () => {
    let e = swissFixture();
    const spy = vi.spyOn(simulation, 'prepareSimulation');
    try {
      for (let n = 1; n <= 8; n++) {
        e = undo(prepareSwissBatch(e, 'current', 123, `cycle-${n}`, at).next, `cycle-${n}`);
        if ([1, 2, 3, 4, 8].includes(n)) {
          const cold = reload(e), expected = replaySwissEvent(e);
          spy.mockClear();
          expect(replaySwissEvent(cold)).toEqual(expected);
          expect(spy).toHaveBeenCalledTimes(n * 8);
          expect(e.actions.filter(a => a.type === 'simulation-batch-undo')).toHaveLength(n);
        }
      }
    } finally { spy.mockRestore(); }
  });

  it('isolates checkpoints, failed appends and returned views; validates changed cached histories', () => {
    const initial = swissFixture(), before = JSON.stringify(initial);
    const plan = prepareSwissBatch(initial, 'current', 123, 'one', at);
    const ended = JSON.stringify(plan.next);
    expect(() => undo(plan.next, 'wrong')).toThrow('不能安全');
    const leaked = replaySwissEvent(plan.next);
    leaked.event.swiss.rounds[0]!.matches[0]!.startedAt = null;
    leaked.history.length = 0;
    // The proposal is caller-owned; changing it must not mutate cached undo context.
    plan.action.actions.length = 0;
    const restored = undo(plan.next, 'one');
    expect(replaySwissEvent(restored).event.swiss.rounds[0]!.matches.every(m => m.result === null && m.startedAt !== null)).toBe(true);
    expect(JSON.stringify(initial)).toBe(before);
    expect(JSON.stringify(plan.next)).toBe(ended);
    const cold = reload(plan.next);
    replaySwissEvent(cold);
    const last = cold.actions.at(-1)!;
    if (last.type !== 'simulation-batch') throw new Error('fixture');
    last.actions.length = 0;
    expect(() => replaySwissEvent(cold)).toThrow('1–64');
    expect(() => undo(restored, 'one')).toThrow('不能安全');
  });

  it('reuses a valid runtime checkpoint without re-simulating on warm undo', () => {
    const e = prepareSwissBatch(swissFixture(), 'current', 123, 'warm', at).next;
    const spy = vi.spyOn(simulation, 'prepareSimulation');
    try {
      undo(e, 'warm');
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
});
