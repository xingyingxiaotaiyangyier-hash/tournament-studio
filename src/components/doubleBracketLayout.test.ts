import { describe, expect, it } from 'vitest';
import { doubleBracketLayout } from './doubleBracketLayout';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';

describe.each([modifiedDoubleElimination10A, modifiedDoubleElimination8A])('source-derived double bracket geometry $id', template => {
  const layout = doubleBracketLayout(template);
  const box = (id: string) => layout.boxes.find(item => item.id === id)!;
  it('renders all distinct nodes and exact source edges without changing the template', () => {
    const before = JSON.stringify(template);
    expect(layout.boxes.map(item => item.id).sort()).toEqual(template.matches.map(item => item.id).sort());
    expect(layout.edges).toHaveLength(template.entrantCount === 10 ? 26 : 20);
    expect(layout.edges.map(edge => [edge.from, edge.to, edge.side, edge.outcome])).toEqual(template.matches.flatMap(match => match.sources.flatMap((source, side) => source.kind === 'match-result' ? [[source.matchId, match.id, side, source.outcome]] : [])));
    doubleBracketLayout(template);
    expect(JSON.stringify(template)).toBe(before);
  });
  it('centers merges on their actual incoming matches and aligns play-in winners', () => {
    if (template.entrantCount === 8) {
      expect(box('L3').y).toBe(box('L2').y);
      expect(box('L4').y).toBe(box('L1').y);
      expect(box('L5').y).toBe((box('L3').y + box('L4').y) / 2);
      expect(box('L6').y).toBe(box('L5').y);
      const rows = layout.boxes.filter(b => b.group === 'losers').map(b => b.y);
      expect(Math.max(...rows) - Math.min(...rows)).toBe(box('L2').y - box('L1').y);
      return;
    }
    expect(box('M1').y).toBe(box('M3').y);
    expect(box('M2').y).toBe(box('M6').y);
    expect(box('M7').y).toBe((box('M3').y + box('M4').y) / 2);
    expect(box('M8').y).toBe((box('M5').y + box('M6').y) / 2);
    expect(box('M9').y).toBe((box('M7').y + box('M8').y) / 2);
    expect(box('M16').y).toBe((box('M14').y + box('M15').y) / 2);
    expect(box('M17').y).toBe(box('M16').y);
  });
  it('puts losers below winners and the enlarged final at the bottom center', () => {
    const wb = layout.boxes.filter(item => item.group === 'winners');
    const lb = layout.boxes.filter(item => item.group === 'losers');
    expect(Math.min(...lb.map(item => item.y))).toBeGreaterThan(Math.max(...wb.map(item => item.y + item.height)));
    const final = box(template.entrantCount === 10 ? 'M18' : 'GF');
    expect(final.y).toBeGreaterThan(Math.max(...lb.map(item => item.y + item.height)));
    expect(final.x + final.width / 2).toBe(layout.width / 2);
    expect(final.width).toBeGreaterThan(wb[0]!.width);
    expect(final.height).toBeGreaterThan(wb[0]!.height);
    expect(layout.edges.filter(edge => edge.kind === 'final').map(edge => edge.from)).toEqual(template.entrantCount === 10 ? ['M9', 'M17'] : ['W7', 'L6']);
    expect(layout.edges.filter(edge => edge.kind === 'drop')).toHaveLength(template.entrantCount === 10 ? 9 : 7);
  });
  it('keeps every connector outside all card interiors and inside the canvas', () => {
    for (const edge of layout.edges) {
      for (let i = 1; i < edge.points.length; i++) {
        const [x1, y1] = edge.points[i - 1]!, [x2, y2] = edge.points[i]!;
        expect(x1 === x2 || y1 === y2).toBe(true);
        expect(Math.min(x1, x2)).toBeGreaterThanOrEqual(0);
        expect(Math.max(x1, x2)).toBeLessThanOrEqual(layout.width);
        expect(Math.min(y1, y2)).toBeGreaterThanOrEqual(0);
        expect(Math.max(y1, y2)).toBeLessThanOrEqual(layout.height);
        for (const card of layout.boxes) {
          const crosses = x1 === x2
            ? x1 > card.x && x1 < card.x + card.width && Math.max(y1, y2) > card.y && Math.min(y1, y2) < card.y + card.height
            : y1 > card.y && y1 < card.y + card.height && Math.max(x1, x2) > card.x && Math.min(x1, x2) < card.x + card.width;
          expect(crosses, `${edge.from}->${edge.to} crosses ${card.id}`).toBe(false);
        }
      }
    }
    for (const a of layout.boxes) for (const b of layout.boxes) if (a.id !== b.id) {
      expect(a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y).toBe(false);
    }
  });
  it('responds to changed source edges instead of guessing the route by position', () => {
    const copy = structuredClone(template);
    if (template.entrantCount === 8) {
      const m = copy.matches.find(match => match.id === 'L3')!;
      m.sources = [m.sources[0], { kind: 'match-result', matchId: 'L1', outcome: 'winner' }];
      expect(doubleBracketLayout(copy).edges.find(edge => edge.to === 'L3' && edge.side === 1)?.from).toBe('L1');
      return;
    }
    copy.matches.find(match => match.id === 'M12')!.sources = [{ kind: 'match-result', matchId: 'M10', outcome: 'winner' }, { kind: 'match-result', matchId: 'M3', outcome: 'loser' }];
    const changed = doubleBracketLayout(copy);
    expect(changed.edges.find(edge => edge.to === 'M12' && edge.side === 1)?.from).toBe('M3');
    expect(layout.edges.find(edge => edge.to === 'M12' && edge.side === 1)?.from).toBe('M6');
  });
});
