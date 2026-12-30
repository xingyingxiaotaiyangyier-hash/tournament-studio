import type { TournamentTemplate } from '../domain/models';

export interface BracketBox { id: string; group: string; x: number; y: number; width: number; height: number }
export interface BracketEdge { from: string; to: string; side: number; outcome: 'winner' | 'loser'; kind: 'advance' | 'drop' | 'final'; points: [number, number][] }
const CARD_WIDTH = 240, CARD_HEIGHT = 156, STEP = 340, PITCH = 204, MARGIN = 48;
const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** View-only geometry. Every edge is derived from sources, never inferred from card proximity. */
export function doubleBracketLayout(template: TournamentTemplate, externalMatchIds: ReadonlySet<string> = new Set()) {
  const winners = template.stages.find(stage => stage.id === 'winners');
  const losers = template.stages.find(stage => stage.id === 'losers');
  const finals = template.stages.find(stage => stage.id === 'finals');
  if (!winners || !losers || !finals || finals.rounds.flatMap(round => round.matchIds).length !== 1) throw new Error('该布局需要胜者组、败者组和单场总决赛。');
  const boxes: BracketBox[] = [];
  const headings: { text: string; x: number; y: number }[] = [];
  const groups: { name: string; y: number }[] = [];
  const width = MARGIN * 2 + CARD_WIDTH + (Math.max(winners.rounds.length, losers.rounds.length) - 1) * STEP;
  const placeGroup = (stage: typeof winners, top: number) => {
    groups.push({ name: stage.name, y: top - 90 });
    const positions = new Map<string, number>();
    const counts = stage.rounds.map(round => round.matchIds.length);
    const anchor = counts.indexOf(Math.max(...counts));
    stage.rounds[anchor]!.matchIds.forEach((id, index) => positions.set(id, top + index * PITCH));
    for (let r = anchor - 1; r >= 0; r--) {
      stage.rounds[r]!.matchIds.forEach((id, index) => {
        const consumers = template.matches.filter(match => positions.has(match.id) && match.sources.some(source => source.kind === 'match-result' && source.matchId === id && source.outcome === 'winner'));
        positions.set(id, consumers.length ? average(consumers.map(match => positions.get(match.id)!)) : top + index * PITCH);
      });
    }
    for (let r = anchor + 1; r < stage.rounds.length; r++) {
      let previous = top - PITCH;
      const desired = stage.rounds[r]!.matchIds.map((id, index) => {
        const sources = template.matches.find(match => match.id === id)!.sources.flatMap(source => source.kind === 'match-result' && positions.has(source.matchId) ? [positions.get(source.matchId)!] : []);
        return { id, y: sources.length ? average(sources) : top + index * PITCH };
      });
      // Crossed sources can reverse visual order (e.g. L2 → L3, L1 → L4).
      // Sort geometry only: keeping list order here pushed the second card below both rows.
      desired.sort((a, b) => a.y - b.y).forEach(({ id, y: desiredY }) => {
        const y = Math.max(previous + PITCH, desiredY);
        positions.set(id, y); previous = y;
      });
    }
    stage.rounds.forEach((round, index) => {
      headings.push({ text: round.name, x: MARGIN + index * STEP, y: top - 42 });
      round.matchIds.forEach(id => boxes.push({ id, group: stage.id, x: MARGIN + index * STEP, y: positions.get(id)!, width: CARD_WIDTH, height: CARD_HEIGHT }));
    });
    return Math.max(...positions.values()) + CARD_HEIGHT;
  };
  const winnersBottom = placeGroup(winners, 110);
  const losersBottom = placeGroup(losers, winnersBottom + 260);
  const finalId = finals.rounds[0]!.matchIds[0]!;
  boxes.push({ id: finalId, group: finals.id, x: (width - 380) / 2, y: losersBottom + 140, width: 380, height: 252 });
  const byId = new Map(boxes.map(box => [box.id, box]));
  let dropIndex = 0;
  const edges: BracketEdge[] = template.matches.flatMap(match => match.sources.flatMap((source, side) => {
    if (source.kind !== 'match-result') return [];
    const from = byId.get(source.matchId), to = byId.get(match.id);
    if (!from && to && externalMatchIds.has(source.matchId)) return [];
    if (!from || !to) throw new Error('连接线引用未显示的比赛。');
    const start: [number, number] = [from.x + from.width, from.y + from.height / 2];
    const end: [number, number] = [to.x, to.y + 52 + side * 44];
    const kind = to.group === finals.id ? 'final' : from.group !== to.group ? 'drop' : 'advance';
    let points: [number, number][];
    if (kind === 'final') {
      // Use the clear column gutter nearest the source, rather than detouring to
      // the far canvas edge when winners have fewer rounds than losers.
      const outer = Math.min(width - 16 - side * 14, start[0] + 36 + side * 14);
      const join = to.y - 60 + side * 24;
      const port = to.x + to.width * (side === 0 ? 0.3 : 0.7);
      points = [start, [outer, start[1]], [outer, join], [port, join], [port, to.y]];
    } else if (kind === 'drop') {
      const lane = dropIndex++;
      const out = start[0] + 12 + lane * 5;
      const into = to.x - 14 - side * 12;
      const bridge = winnersBottom + 26 + lane * 16;
      points = [start, [out, start[1]], [out, bridge], [into, bridge], [into, end[1]], end];
    } else {
      const middle = start[0] + (to.x - start[0]) / 2 + side * 8;
      points = [start, [middle, start[1]], [middle, end[1]], end];
    }
    return [{ from: source.matchId, to: match.id, side, outcome: source.outcome, kind, points }];
  }));
  return { width, height: losersBottom + 440, boxes, edges, headings, groups };
}
