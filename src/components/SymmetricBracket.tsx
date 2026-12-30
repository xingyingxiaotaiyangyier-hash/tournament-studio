import './symmetricBracket.css';
import { useMemo, useState } from 'react';
import type { Tournament, TournamentTemplate } from '../domain/models';
import { champion } from '../core/engine';
import { BracketViewport } from './BracketViewport';
import { matchStateLabel } from './matchStatus';

const CARD_W = 210;
const CARD_H = 96;
const COL_GAP = 44;
const STEP = CARD_W + COL_GAP;
const TOP = 42;
const ROW = CARD_H + 20;
const CENTER_GAP = 190;

type Side = 'left' | 'right';
interface Placed {
  id: string;
  side: Side | 'center';
  round: number;
  x: number;
  y: number;
}
interface Line { source: string; target: string; id: string; points: string; side: Side | 'center'; }

interface Layout {
  width: number;
  height: number;
  rounds: string[];
  places: Placed[];
  lines: Line[];
  finalId: string | null;
  partial: boolean;
}

function sourceMatchIds(template: TournamentTemplate, id: string): string[] {
  const match = template.matches.find(item => item.id === id);
  return match ? match.sources.flatMap(source => source.kind === 'match-result' ? [source.matchId] : []) : [];
}

export function buildSymmetricLayout(template: TournamentTemplate, partial: boolean): Layout {
  const rounds = template.stages[0]?.rounds ?? [];
  const roundIndex = new Map<string, number>();
  rounds.forEach((round, index) => round.matchIds.forEach(id => roundIndex.set(id, index)));
  const finalRound = rounds.at(-1);
  const finalId = !partial ? finalRound?.matchIds[0] ?? null : null;
  const finalMatch = finalId ? template.matches.find(match => match.id === finalId) : undefined;
  let leftRoots: string[];
  let rightRoots: string[];
  if (partial) {
    const last = finalRound?.matchIds ?? [];
    const half = last.length / 2;
    leftRoots = last.slice(0, half);
    rightRoots = last.slice(half);
  } else {
    const sources = finalMatch?.sources.filter(source => source.kind === 'match-result') ?? [];
    leftRoots = [sources[0]?.matchId].filter((id): id is string => !!id);
    rightRoots = [sources[1]?.matchId].filter((id): id is string => !!id);
  }
  const sideRoundCount = partial ? rounds.length : Math.max(0, rounds.length - 1);
  const sideWidth = sideRoundCount * STEP;
  const width = sideWidth * 2 + CENTER_GAP;
  const sideRounds: Record<Side, string[][]> = {
    left: Array.from({ length: sideRoundCount }, () => []),
    right: Array.from({ length: sideRoundCount }, () => []),
  };
  const walk = (ids: string[], side: Side, seen: Set<string>) => {
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const index = roundIndex.get(id);
      if (index === undefined || index >= sideRoundCount) continue;
      sideRounds[side][index]!.push(id);
      walk(sourceMatchIds(template, id), side, seen);
    }
  };
  walk(leftRoots, 'left', new Set());
  walk(rightRoots, 'right', new Set());
  // Keep each subtree contiguous. Flow brackets pair opposite ends of a round,
  // so sorting back into match-number order collapses multiple parents together.
  const places: Placed[] = [];
  const yById = new Map<string, number>();
  const placeSide = (side: Side) => {
    const leaves = sideRounds[side][0] ?? [];
    leaves.forEach((id, index) => yById.set(id, TOP + index * ROW));
    for (let round = 1; round < sideRoundCount; round++) {
      for (const id of sideRounds[side][round]!) {
        const children = sourceMatchIds(template, id).map(child => yById.get(child)).filter((y): y is number => y !== undefined);
        yById.set(id, children.length ? children.reduce((sum, y) => sum + y, 0) / children.length : TOP + (round * ROW));
      }
    }
    sideRounds[side].forEach((ids, round) => ids.forEach(id => places.push({ id, side, round, x: side === 'left' ? round * STEP : width - CARD_W - round * STEP, y: yById.get(id) ?? TOP })));
  };
  placeSide('left'); placeSide('right');

  let finalY = TOP;
  if (!partial && finalId) {
    const leftY = leftRoots[0] ? yById.get(leftRoots[0]) : undefined;
    const rightY = rightRoots[0] ? yById.get(rightRoots[0]) : undefined;
    finalY = leftY !== undefined && rightY !== undefined ? (leftY + rightY) / 2 : TOP;
    places.push({ id: finalId, side: 'center', round: rounds.length - 1, x: sideWidth + (CENTER_GAP - CARD_W) / 2, y: finalY });
  }
  const maxLeafY = Math.max(0, ...[...yById.values()]);
  const height = Math.max(TOP + 52, maxLeafY + CARD_H + 40, finalY + CARD_H + 40);

  const xy = new Map(places.map(place => [place.id, place]));
  const lines: Line[] = [];
  for (const place of places) {
    for (const childId of sourceMatchIds(template, place.id)) {
      const child = xy.get(childId);
      if (!child) continue;
      const childCenter = child.y + CARD_H / 2;
      const parentCenter = place.y + CARD_H / 2;
      const side = place.side === 'center' ? (child.side === 'left' ? 'left' : 'right') : child.side;
      const fromX = side === 'left' ? child.x + CARD_W : child.x;
      const toX = place.side === 'center' ? (side === 'left' ? place.x : place.x + CARD_W) : side === 'left' ? place.x : place.x + CARD_W;
      const midX = (fromX + toX) / 2;
      lines.push({ source: child.id, target: place.id, id: `${child.id}-${place.id}-${side}`, side, points: `${fromX},${childCenter} ${midX},${childCenter} ${midX},${parentCenter} ${toX},${parentCenter}` });
    }
  }
  return { width, height, rounds: rounds.map(round => round.name), places, lines, finalId, partial };
}

export function SymmetricBracket({ template, tournament, onSelect, selectedId, partial = false }: { template: TournamentTemplate; tournament?: Tournament; onSelect?: (id: string) => void; selectedId?: string; partial?: boolean }) {
  const layout = useMemo(() => buildSymmetricLayout(template, partial), [template, partial]);
  const [hover, setHover] = useState<string | null>(null);
  const winner = tournament ? champion(tournament) : undefined;
  const stateOf = (id: string) => {
    const match = tournament?.matches.find(item => item.id === id);
    if (!match) return '未开始';
    return matchStateLabel(match);
  };
  return <div className="sym-bracket-shell">
    <p className="sym-scroll-hint">左右两个半区 · 横向滚动查看另一半区 · 滚轮或缩放工具栏查看完整树状签表</p>
    <BracketViewport label={`${template.name} 对阵图`} scrollable>
    <div className="sym-bracket" style={{ width: layout.width, height: layout.height }}>
      <div className="sym-round-labels" aria-hidden="true">
        {layout.rounds.map((name, round) => {
          if (!layout.partial && round === layout.rounds.length - 1) return null;
          return <div key={`left-${round}`} className="sym-round-label" style={{ left: round * STEP, top: 10 }}>{name}</div>;
        })}
        {layout.rounds.map((name, round) => {
          if (!layout.partial && round === layout.rounds.length - 1) return null;
          return <div key={`right-${round}`} className="sym-round-label sym-round-label-right" style={{ left: layout.width - CARD_W - round * STEP, top: 10 }}>{name}</div>;
        })}
        {!layout.partial && <div className="sym-round-label sym-round-label-center" style={{ left: layout.width / 2 - 48, top: 10 }}>总决赛</div>}
        {layout.partial && <div className="sym-round-label sym-round-label-center" style={{ left: layout.width / 2 - 54, top: 10 }}>晋级八强</div>}
      </div>
      <svg className="sym-lines" width={layout.width} height={layout.height} aria-hidden="true">
        {layout.lines.map(line => <polyline key={line.id} points={line.points} className={`sym-line sym-line-${line.side} ${hover && (line.source === hover || line.target === hover) ? 'is-active' : ''}`} />)}
      </svg>
      {layout.places.map(place => {
        const definition = template.matches.find(match => match.id === place.id)!;
        const live = tournament?.matches.find(match => match.id === place.id);
        const state = stateOf(place.id);
        const center = place.side === 'center';
        return <article key={place.id} className={`sym-match ${center ? 'sym-final' : ''} status-${live?.status ?? 'pending'} ${selectedId === place.id ? 'is-selected' : ''}`} style={{ left: place.x, top: place.y, width: CARD_W, height: CARD_H }}
          data-match-id={place.id} tabIndex={0} role="button" aria-label={`打开比赛 ${place.id}`}
          onClick={() => onSelect?.(place.id)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect?.(place.id); } }}
          onMouseEnter={() => setHover(place.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(place.id)} onBlur={() => setHover(null)}>
          <div className="sym-match-head"><span>{place.id}</span><span className={`state-pill state-${state === '已完成' ? 'complete' : state === '进行中' ? 'active' : state === '待裁定' ? 'pending' : 'idle'}`}>{state}</span></div>
          {[0, 1].map(side => {
            const entryId = live?.entryIds[side];
            const entry = entryId ? tournament?.entries.find(item => item.id === entryId) : undefined;
            const source = definition.sources[side];
            const placeholder = source?.kind === 'seed' ? `${source.seed} 号种子` : source?.kind === 'match-result' ? `${source.matchId} ${source.outcome === 'winner' ? '胜者' : '败者'}` : '待定';
            const decided = live?.result?.decision.status === 'decided' ? live.result.decision : undefined;
            const won = entry && decided?.winnerEntryId === entry.id;
            const score = live?.result ? String(live.result.payload[side === 0 ? 'left' : 'right']) : '–';
            return <div className={`sym-team ${won ? 'sym-team-won' : ''}`} key={side}><span className="sym-seed">{entry?.seed ?? (source?.kind === 'seed' ? source.seed : '–')}</span><strong title={entry?.displayName ?? placeholder}>{entry?.displayName ?? placeholder}</strong><span className="sym-score">{score}</span></div>;
          })}
        </article>;
      })}
      {!layout.partial && tournament && <div className="sym-champion" style={{ left: layout.width / 2 - 120, top: Math.min(layout.height - 36, (layout.places.find(place => place.side === 'center')?.y ?? 0) + CARD_H + 12), width: 240 }}>{winner ? `冠军 · ${winner.displayName}` : '冠军待定'}</div>}
    </div>
    </BracketViewport>
  </div>;
}
