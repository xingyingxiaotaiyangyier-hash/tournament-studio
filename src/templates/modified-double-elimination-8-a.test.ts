import { describe, expect, it } from 'vitest';
import { modifiedDoubleElimination8A as template } from './modified-double-elimination-8-a';
import { createRegisteredTournament, prepareScore } from '../application/actions';
import { prepareSimulation, simulationSnapshot, undoSimulation } from '../application/simulation';
import { prepareSeriesChange, seriesPayload } from '../application/seriesActions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { champion, entryStanding } from '../core/engine';
import { emptyWorkspace } from '../infrastructure/storage';
import { exportBackup, parseBackup } from '../infrastructure/workspaceBackup';
import { doubleBracketLayout } from '../components/doubleBracketLayout';

const at = '2026-10-12T10:00:00.000Z';
const order = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'L1', 'L2', 'L3', 'L4', 'W7', 'L5', 'L6', 'GF'];
function fixture(mode: 'score' | 'winner' = 'score', bo?: number) {
  const state = emptyWorkspace();
  state.participants = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: `测试${i}`, attributes: {}, extensions: {} }));
  state.registration = state.participants.map(p => p.id);
  return createRegisteredTournament(state, 'eight-double', '八人双败测试', at,
    bo ? { ...structuredClone(defaultSeriesConfig), defaultBestOf: bo } : undefined, template, mode);
}
describe('approved eight-player modified double A', () => {
  it('defines all sources, fixed destinations and execution independently of visual rounds', () => {
    expect(template.matches.map(m => m.id)).toEqual(order);
    expect(template.matches.map(m => m.sources.map(s => s.kind === 'seed' ? s.seed : `${s.matchId}:${s.outcome}`))).toEqual([
      [1, 8], [4, 5], [3, 6], [2, 7], ['W1:winner', 'W2:winner'], ['W3:winner', 'W4:winner'],
      ['W1:loser', 'W2:loser'], ['W3:loser', 'W4:loser'], ['W5:loser', 'L2:winner'],
      ['W6:loser', 'L1:winner'], ['W5:winner', 'W6:winner'], ['L3:winner', 'L4:winner'],
      ['W7:loser', 'L5:winner'], ['W7:winner', 'L6:winner'],
    ]);
    for (const m of template.matches) for (const outcome of ['winner', 'loser']) {
      const consumers = template.matches.filter(n => n.sources.some(s => s.kind === 'match-result' && s.matchId === m.id && s.outcome === outcome));
      expect(consumers.length).toBe(m.id === 'GF' || (m.id.startsWith('L') && outcome === 'loser') ? 0 : 1);
    }
    expect(template.stages[0]!.rounds.at(-1)!.matchIds).toEqual(['W7']);
  });
  it('exhausts all 16384 outcomes: legal live seats, second-loss elimination and final exception', () => {
    for (let bits = 0; bits < 16384; bits++) {
      const results = new Map<string, { winner: number; loser: number }>();
      const losses = Array<number>(9).fill(0);
      template.matches.forEach((match, index) => {
        const pair = match.sources.map(s => s.kind === 'seed' ? s.seed : results.get(s.matchId)![s.outcome]);
        const [a, b] = pair as [number, number];
        if (a === b || losses[a]! >= 2 || losses[b]! >= 2) throw new Error(`Illegal seats ${bits}:${match.id}`);
        if (match.id.startsWith('W') && (losses[a] || losses[b])) throw new Error('WB eligibility');
        if (match.id.startsWith('L') && (losses[a] !== 1 || losses[b] !== 1)) throw new Error('LB eligibility');
        const winner = pair[(bits >> index) & 1]!, loser = pair[1 - ((bits >> index) & 1)]!;
        losses[loser]!++; results.set(match.id, { winner, loser });
        const occupied = new Set<number>();
        for (const next of template.matches.slice(index + 1)) for (const source of next.sources) {
          const entry = source.kind === 'seed' ? source.seed : results.get(source.matchId)?.[source.outcome];
          if (entry && (occupied.has(entry) || losses[entry]! >= 2)) throw new Error('Duplicate live seat');
          if (entry) occupied.add(entry);
        }
      });
      const final = results.get('GF')!;
      for (let n = 1; n <= 8; n++) {
        const expected = n === final.winner ? (bits >> 13) & 1 : n === final.loser ? 2 - ((bits >> 13) & 1) : 2;
        if (losses[n] !== expected) throw new Error('Invalid final loss count');
      }
    }
  });
  it('enforces execution order, preserves unrelated history and invalidates both routes', () => {
    let event = fixture().tournaments[0]!;
    expect(() => prepareScore(event, 'W2', '1', '0', at)).toThrow();
    for (const id of order) {
      expect(event.matches.find(m => m.status === 'ready')?.id).toBe(id);
      event = prepareScore(event, id, '1', '0', at).next;
    }
    expect(champion(event)).toBeDefined();
    expect(event.entries.filter(e => entryStanding(event, e.id) === 'eliminated')).toHaveLength(6);
    const change = prepareScore(event, 'W1', '0', '1', at);
    expect(change.invalidatedMatchIds).toEqual(expect.arrayContaining(['W5', 'L1', 'L4', 'W7', 'L6', 'GF']));
    expect(change.next.matches.find(m => m.id === 'W2')!.result).toEqual(event.matches[1]!.result);
    expect(change.next.history.at(-1)!.clearedResults.length).toBeGreaterThan(0);
  });
  it('blocks later simulation and partial-series entry, including ties awaiting adjudication', () => {
    const event = fixture('winner', 3).tournaments[0]!;
    expect(() => prepareSimulation(event, 'W2', false, () => 0.1, at)).toThrow();
    expect(() => prepareSeriesChange(event, 'W2', { kind: 'record-winner', winnerEntryId: event.matches[1]!.entryIds[0]!, expectedMatchRevision: 0 }, { actor: '裁判', reason: '测试', at })).toThrow();
    const tied = prepareScore(fixture().tournaments[0]!, 'W1', '1', '1', at).next;
    expect(tied.matches[0]!.status).toBe('pending');
    expect(tied.matches[1]!.status).toBe('blocked');
    expect(() => prepareScore(tied, 'W2', '1', '0', at)).toThrow();
  });
  for (const mode of ['score', 'winner'] as const) it.each([1, 3, 5])(`${mode} BO%s manual/simulation/undo/resimulation/archive round trip`, bo => {
    const state = fixture(mode, bo); let event = state.tournaments[0]!;
    event = prepareSeriesChange(event, 'W1', mode === 'winner'
      ? { kind: 'record-winner', winnerEntryId: event.matches[0]!.entryIds[0]!, expectedMatchRevision: 0 }
      : { kind: 'record', scores: [['80'], ['20']] }, { actor: '裁判', reason: '测试', at }).next;
    const first = seriesPayload(event.matches[0]!.result!).games[0];
    const done = prepareSimulation(event, 'all', false, () => 0.9, at).next;
    expect(done.status).toBe('completed'); expect(champion(done)).toBeDefined();
    expect(seriesPayload(done.matches[0]!.result!).games[0]).toEqual(first);
    expect(done.simulation!.history.at(-1)!.affectedMatchIds).toEqual(order.filter(id => id !== 'W1' || bo > 1));
    state.tournaments = [done];
    const restored = parseBackup(exportBackup(state)).tournaments[0]!;
    expect(restored).toEqual(done);
    expect(simulationSnapshot(undoSimulation(restored, at))).toBe(simulationSnapshot(event));
    const redo = prepareSimulation(restored, 'all', true, () => 0.1, at).next;
    expect(redo.status).toBe('completed');
    expect(seriesPayload(redo.matches[0]!.result!).games[0]).toEqual(first);
  });
  it('renders 14 cards and 20 actual dependencies with seven cross-group drops', () => {
    const layout = doubleBracketLayout(template);
    expect(layout.boxes).toHaveLength(14); expect(layout.edges).toHaveLength(20);
    expect(layout.edges.filter(e => e.kind === 'drop')).toHaveLength(7);
    for (const edge of layout.edges) expect(template.matches.find(m => m.id === edge.to)!.sources[edge.side]).toEqual({ kind: 'match-result', matchId: edge.from, outcome: edge.outcome });
    const final = layout.boxes.find(b => b.id === 'GF')!;
    expect(final.x + final.width / 2).toBe(layout.width / 2);
    expect(layout.boxes.filter(b => b.id !== 'GF').every(b => b.y + b.height < final.y)).toBe(true);
    for (const edge of layout.edges) for (let i = 1; i < edge.points.length; i++) {
      const [x1, y1] = edge.points[i - 1]!, [x2, y2] = edge.points[i]!;
      for (const card of layout.boxes) {
        const crosses = x1 === x2
          ? x1 > card.x && x1 < card.x + card.width && Math.max(y1, y2) > card.y && Math.min(y1, y2) < card.y + card.height
          : y1 > card.y && y1 < card.y + card.height && Math.max(x1, x2) > card.x && Math.min(x1, x2) < card.x + card.width;
        expect(crosses, `${edge.from}->${edge.to} crosses ${card.id}`).toBe(false);
      }
    }
  });
});
