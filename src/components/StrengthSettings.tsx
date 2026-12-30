import {Breakdown} from '../circuit/G2Panel';
import {matchSnapshot} from '../circuit/g2';
import { useRef, useState } from 'react';
import type { Tournament } from '../domain/models';
import { defaultSimulationConfig, parseRating, type SimulationConfig } from '../core/strength';
import { configureSimulation } from '../application/strengthSettings';
import { commitSeriesPreview } from '../application/seriesActions';
import type { PanelStore, PanelSave } from '../application/panelActions';
import { GRADES, type Grade } from '../core/grade';
import { Modal } from './Modal';

export function StrengthFields({ entries, mode, ratings, grades, onMode, onRating, onGrade }: {
  entries: { id: string; displayName: string }[]; mode: SimulationConfig['mode']; ratings: Record<string, string>; grades: Record<string, Grade>;
  onGrade: (id: string, value: Grade) => void; onMode: (mode: SimulationConfig['mode']) => void; onRating: (id: string, value: string) => void;
}) {
  return <div><label className="field">模拟模式<select aria-label="模拟模式" value={mode} onChange={e => onMode(e.target.value as SimulationConfig['mode'])}>
    <option value="strength">数值实力模拟</option><option value="grade">等级实力模拟（S/A/B/C）</option>
  </select></label><p className="form-help">实力范围 0–3000，默认1500；允许相同实力。只保存到本届赛事，不自动赛后调整。</p>
    {mode === 'grade' ? <><p className="form-help">默认 B。同等级50%；相差1/2/3级，强方单局胜率65%/80%/90%，弱方始终可能获胜。使用独立等级差表，不采用数值实力公式。</p><div className="score-inputs">{entries.map(e => <label className="field" key={e.id}>{e.displayName} 等级<select aria-label={`${e.displayName} 等级`} value={grades[e.id] ?? 'B'} onChange={v => onGrade(e.id, v.target.value as Grade)}>{GRADES.map(g => <option key={g} value={g}>{g}</option>)}</select></label>)}</div></> : <div className="score-inputs">{entries.map(e => <label className="field" key={e.id}>{e.displayName} 实力<input aria-label={`${e.displayName} 实力`} type="number" min="0" max="3000" step="any" required value={ratings[e.id] ?? '1500'} onChange={v => onRating(e.id, v.target.value)} /></label>)}</div>}
  </div>;
}
export function StrengthSettings({ tournament, store, savePanel }: { tournament: Tournament; store: PanelStore; savePanel?: PanelSave }) {
  const initial = tournament.simulationConfig ?? defaultSimulationConfig(tournament);
  const [mode, setMode] = useState(initial.mode);
  const [ratings, setRatings] = useState(() => Object.fromEntries(Object.entries(initial.ratings).map(([id, n]) => [id, String(n)])));
  const [grades, setGrades] = useState<Record<string, Grade>>(() => initial.grades ?? Object.fromEntries(tournament.entries.map(e => [e.id, 'B' as Grade])));
  const [proposal, setProposal] = useState<Tournament | null>(null);
  const baseline = useRef('');
  const saving = useRef(false);
  if(initial.form?.g2){
    const first=tournament.template.stages[0]!;
    const main=tournament.template.id.startsWith('hybrid-double-')?tournament.matches.filter(m=>!first.rounds.some(r=>r.matchIds.includes(m.id))):[];
    const entrants=tournament.entries.filter(e=>main.some(m=>m.entryIds.includes(e.id)));
    return <><Breakdown frame={initial.form.g2} entries={tournament.entries}/>
      {!!entrants.length&&<Breakdown title="G2+ · 八强" frame={matchSnapshot(tournament,main[0]!.id)!} entries={entrants}/>}</>
  }
  return <div className="strength-settings-entry"><p className="form-help">比赛进行中也可修改{savePanel?'本阶段':'本届'}队伍的数值实力或 S/A/B/C 等级。点击下方入口展开；已完成小局不变，后续小局使用新配置，旧模拟预览失效。</p><details><summary className="strength-settings-trigger"><strong>比赛中修改实力 / 等级</strong><span>模拟模式与队伍实力设置</span></summary><form onSubmit={e => {
    e.preventDefault();
    try {
      const config: SimulationConfig = { ...(initial.form?.model&&mode==='strength'?{form:initial.form}:{}),version: 2, mode, grades, ratings: Object.fromEntries(tournament.entries.map(e => [e.id, parseRating(ratings[e.id] ?? '')])) };
      const next = configureSimulation(tournament, config);
      if (next === tournament) { store.reportError('配置未改变。'); return; }
      baseline.current = JSON.stringify(tournament); saving.current = false; setProposal(next);
    } catch (error) { store.reportError(error instanceof Error ? error.message : '配置无效。'); }
  }}><StrengthFields entries={tournament.entries} mode={mode} ratings={ratings} grades={grades} onGrade={(id, value) => setGrades({ ...grades, [id]: value })} onMode={setMode} onRating={(id, value) => setRatings({ ...ratings, [id]: value })} />
    <p className="warning-notice">保存只影响后续未完成小局。修改后原模拟预览失效，最近模拟批次将不能撤销；已完成小局、人工记录和历史保持原样。实力配置使用新版存档，旧版软件不支持读取。</p>
    <button className="secondary-button" disabled={store.blocked}>预览保存模拟设置</button>
  </form>
    {proposal && <Modal title="确认修改模拟设置" onCancel={() => setProposal(null)}>
      <p>模式：{mode === 'grade' ? '等级实力模拟' : '数值实力模拟'}。已录入结果不会改变。</p>
      <p>此次修改将使原模拟预览及最近模拟撤销失效，请确认无需先撤销。</p>
      {tournament.entries.map(e => <p key={e.id}>{e.displayName}：{mode === 'grade' ? (initial.grades?.[e.id] ?? 'B') : initial.ratings[e.id]} → {mode === 'grade' ? proposal.simulationConfig!.grades![e.id] : proposal.simulationConfig!.ratings[e.id]}</p>)}
      <div className="dialog-actions"><button className="secondary-button" onClick={() => setProposal(null)}>取消</button><button className="primary-button" onClick={async () => {
        if (saving.current) return; saving.current = true;
        if (savePanel ? await savePanel({kind:'strength',at:proposal.updatedAt,config:proposal.simulationConfig!},baseline.current) : await store.update?.(s => ({ ...s, tournaments: s.tournaments.map(t => t.id === tournament.id ? commitSeriesPreview(t, baseline.current, proposal) : t) }), '模拟设置已保存；旧预览及最近模拟撤销失效，已有小局未改变。')) setProposal(null);
        else saving.current = false;
      }}>确认保存模拟设置</button></div>
    </Modal>}
    {tournament.strengthHistory && <details><summary>实力配置历史（{tournament.strengthHistory.length} 次）</summary>{tournament.strengthHistory.map((h, i) => <p key={i}>{new Date(h.at).toLocaleString('zh-CN')} · {h.after.mode === 'grade' ? '等级实力' : h.after.mode === 'strength' ? '数值实力' : '随机50%'} · {tournament.entries.map(e => `${e.displayName} ${h.after.mode === 'grade' ? (h.before.grades?.[e.id] ?? 'B') : h.before.ratings[e.id]}→${h.after.mode === 'grade' ? h.after.grades![e.id] : h.after.ratings[e.id]}`).join('；')}</p>)}</details>}
  </details></div>;
}
