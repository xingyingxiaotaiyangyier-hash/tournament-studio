import { BracketViewport } from './BracketViewport';
import { useId, useState } from 'react';
import type { SlotSource, Tournament, TournamentTemplate } from '../domain/models';
import { champion } from '../core/engine';
import { resolveBestOf } from '../core/scorekeeping/config';
import { matchStateLabel } from './matchStatus';
import { doubleBracketLayout } from './doubleBracketLayout';

const sourceName = (source: SlotSource) => source.kind === 'seed' ? `${source.seed} 号种子` : `${source.matchId} ${source.outcome === 'winner' ? '胜者' : '败者'}`;
export function DoubleBracket({ tournament, onSelect, selectedId, visibleTemplate, scrollable = false }: { tournament: Tournament; onSelect?: (id: string) => void; selectedId?: string; visibleTemplate?: TournamentTemplate; scrollable?: boolean }) {
  const shown = visibleTemplate ?? tournament.template;
  const external = new Set(tournament.template.matches.filter(m => !shown.matches.some(v => v.id === m.id)).map(m => m.id));
  const layout = doubleBracketLayout(shown, external);
  const marker = useId().replace(/:/g, '');
  const [active, setActive] = useState<string | null>(null);
  const [showCrossGroup, setShowCrossGroup] = useState(false);
  const winner = champion(tournament);
  const zones = [...new Set(layout.boxes.map(box => box.group))].map(id => {
    const boxes = layout.boxes.filter(box => box.group === id);
    const top = Math.min(...boxes.map(box => box.y)) - 64;
    const bottom = Math.max(...boxes.map(box => box.y + box.height)) + 18;
    const width = id === 'finals' ? 560 : layout.width - 48;
    return { id, top, height: bottom - top, left: (layout.width - width) / 2, width };
  });
  return <>
    <label className="cross-group-toggle"><input type="checkbox" checked={showCrossGroup} onChange={event => setShowCrossGroup(event.target.checked)} />显示跨组连线<span>仅控制胜者组到败者组的下放线</span></label>
    <div className="bracket-legend"><span><i className="advance-key" />胜者晋级</span><span><i className="drop-key" />败者下放</span><span><i className="final-key" />总决赛晋级</span><small>悬停或聚焦比赛可突出相关路线 · 空间不足时横向滚动</small></div>
    <BracketViewport key={tournament.id} scrollable={scrollable} label={tournament.template.entrantCount === 10 ? '十人双败对阵' : '八人双败对阵'}>
      <div className="double-diagram" style={{ width: layout.width, height: layout.height }}>
        {zones.map(zone => <div key={zone.id} className={`diagram-zone zone-${zone.id}`} style={{ top: zone.top, left: zone.left, width: zone.width, height: zone.height }} aria-hidden="true" />)}
        {layout.groups.map(group => <h3 className={`diagram-group group-${tournament.template.stages.find(stage => stage.name === group.name)?.id ?? 'stage'}`} key={group.name} style={{ top: group.y, left: 48 }}>{group.name}</h3>)}
        {layout.headings.map(heading => <div className="diagram-round" key={`${heading.x}:${heading.y}`} style={{ left: heading.x, top: heading.y }}>{heading.text}</div>)}
        <svg className="diagram-lines" width={layout.width} height={layout.height} aria-hidden="true">
          <defs>{['advance', 'drop', 'final'].map(kind => <marker id={`${marker}-${kind}`} key={kind} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8Z" className={`arrow-${kind}`} /></marker>)}</defs>
          {layout.edges.map(edge => <polyline key={`${edge.to}:${edge.side}`} data-from={edge.from} data-to={edge.to} data-side={edge.side} data-outcome={edge.outcome}
            visibility={edge.kind === 'drop' && !showCrossGroup ? 'hidden' : 'visible'}
            className={`diagram-edge edge-${edge.kind} ${active ? edge.from === active || edge.to === active ? 'edge-active' : 'edge-muted' : ''}`}
            points={edge.points.map(point => point.join(',')).join(' ')} markerEnd={`url(#${marker}-${edge.kind})`} />)}
        </svg>
        {layout.boxes.map(box => {
          const match = tournament.matches.find(item => item.id === box.id)!;
          const final = box.group === 'finals';
          const state = matchStateLabel(match);
          const destinations = layout.edges.filter(edge => edge.from === match.id).map(edge => `${edge.outcome === 'winner' ? '胜者' : '败者'} → ${edge.to}`);
          return <article key={match.id} data-match-id={match.id} data-group={box.group} className={`diagram-card card-${box.group} ${final ? 'diagram-final' : ''} status-${match.status} ${selectedId === match.id ? 'is-selected' : ''}`}
            style={{ left: box.x, top: box.y, width: box.width, height: box.height }} onClick={() => onSelect?.(match.id)} onMouseEnter={() => setActive(match.id)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(match.id)} onBlur={() => setActive(null)}>
            {final && <div className="final-banner"><span aria-hidden="true">🏆</span><strong>总决赛</strong><small>单场决胜 · 无重置 · 总决赛例外</small></div>}
            <div className="diagram-card-heading"><strong>{match.id}{tournament.seriesConfig && <small> BO{resolveBestOf(tournament.seriesConfig, tournament.template, match.id)}</small>}</strong><span className={`state-pill state-${state === '已完成' ? 'complete' : state === '进行中' ? 'active' : state === '待裁定' ? 'pending' : 'idle'}`}>{state === '未开始' ? '未开始' : state}</span></div>
            {match.sources.map((source, side) => {
              const entry = tournament.entries.find(item => item.id === match.entryIds[side]);
              const decided = match.result?.decision.status === 'decided' ? match.result.decision : undefined;
              const playerState = !entry ? 'unresolved' : decided ? decided.winnerEntryId === entry.id ? 'won' : 'lost' : 'playing';
              const sourceGroup = source.kind === 'match-result' ? layout.boxes.find(item => item.id === source.matchId)?.group : undefined;
              return <div className={`diagram-player player-${playerState}`} key={side} data-side={side}>
                <span className="diagram-seed">{entry?.seed ?? '–'}</span><div className="diagram-team"><strong title={entry?.displayName ?? sourceName(source)}>{entry?.displayName ?? sourceName(source)}</strong>{final && <small>{sourceGroup === 'winners' ? '胜者组冠军' : sourceGroup === 'losers' ? '败者组冠军' : sourceName(source)}</small>}</div>
                <span className="diagram-score">{match.result ? String(match.result.payload[side === 0 ? 'left' : 'right']) : '–'}</span><span className="diagram-outcome">{playerState === 'won' ? '胜' : playerState === 'lost' ? '负' : ''}</span>
              </div>;
            })}
            {final && <div className="diagram-champion">{winner ? `冠军：${winner.displayName}` : '冠军待决'}</div>}
            <button className="diagram-open" aria-label={`打开 ${match.id}`} title={`来源：${match.sources.map(sourceName).join(' / ')}。${destinations.join('；')}`} onClick={event => { event.stopPropagation(); onSelect?.(match.id); }}>{match.status === 'blocked' ? '查看依赖' : match.result ? '查看 / 修改比分' : '录入比分'} <span aria-hidden="true">→</span></button>
          </article>;
        })}
      </div>
    </BracketViewport>
  </>;
}
