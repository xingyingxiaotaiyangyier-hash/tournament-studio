import { useState } from 'react';
import type { Tournament } from '../domain/models';
import { SymmetricBracket } from './SymmetricBracket';
import { DoubleBracket } from './DoubleBracket';
import './hybridBracket.css';

/** Stage selection is presentation only; every action still receives the full tournament. */
export function HybridBracket({ tournament, onSelect, selectedId }: { tournament: Tournament; onSelect?: (id: string) => void; selectedId?: string }) {
  const qualifier = tournament.template.stages.find(s => s.id === 'qualifier')!;
  const ids = new Set(qualifier.rounds.flatMap(r => r.matchIds));
  const [phase, setPhase] = useState<'qualifier' | 'double'>('qualifier');
  const qualifiersDone = tournament.matches.filter(m => ids.has(m.id) && m.status === 'completed').length;
  const qualifierTemplate = { ...tournament.template, stages: [qualifier], matches: tournament.template.matches.filter(m => ids.has(m.id)) };
  const finalTemplate = { ...tournament.template, stages: tournament.template.stages.filter(s => s.id !== 'qualifier'), matches: tournament.template.matches.filter(m => !ids.has(m.id)) };
  return <div className="hybrid-bracket">
    <nav className="hybrid-phase-tabs" role="tablist" aria-label="混合淘汰阶段">
      <button type="button" role="tab" aria-selected={phase === 'qualifier'} onClick={() => setPhase('qualifier')}>单败晋级阶段 · {qualifiersDone}/{ids.size} 场</button>
      <button type="button" role="tab" aria-selected={phase === 'double'} onClick={() => setPhase('double')}>八强双败阶段 · 14 场</button>
    </nav>
    {phase === 'qualifier' ? <SymmetricBracket template={qualifierTemplate} tournament={tournament} onSelect={onSelect} selectedId={selectedId} partial /> : <>
      <p className="notice">{qualifiersDone < ids.size ? '请先完成单败阶段，八强齐备后按固定对阵进入双败。' : '八强已齐备，沿用双败 的执行顺序与无重置总决赛。'}</p>
      <details><summary>八强席位来源与抽签记录</summary><p>赛事种子 {tournament.drawSeed} · 八强种子 {tournament.finalDrawSeed}，创建确认后固定。</p>{finalTemplate.matches.slice(0, 4).map(m => <p key={m.id}>{m.id} ← {m.sources.map(s => s.kind === 'match-result' ? `${s.matchId} 胜者` : `种子 ${s.seed}`).join(' / ')}</p>)}</details>
      <DoubleBracket tournament={tournament} visibleTemplate={finalTemplate} scrollable onSelect={onSelect} selectedId={selectedId} />
    </>}
  </div>;
}
