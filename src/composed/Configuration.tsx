import { useState } from 'react';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { StrengthFields } from '../components/StrengthSettings';
import { defaultSimulationConfig, parseRating, type SimulationConfig } from '../core/strength';
import type { Grade } from '../core/grade';
import { SeriesConfigEditor } from '../components/SeriesConfigEditor';
import { championshipSeriesConfig, newEventBo } from '../core/scorekeeping/config';
import { playoffTemplate } from '../application/playoffDraw';
import type { AdvancementRules, PlayoffSettings } from './model';
import { createComposed } from './registration';
import { insertComposed } from './storage';

export function SimulationFields({ entries, config, onChange }: { entries: { id: string; displayName: string }[]; config: SimulationConfig; onChange: (v: SimulationConfig) => void }) {
  const [error, setError] = useState('');
  const ratings = Object.fromEntries(entries.map(e => [e.id, Number.isFinite(config.ratings[e.id] ?? 1500) ? String(config.ratings[e.id] ?? 1500) : '']));
  const grades = Object.fromEntries(entries.map(e => [e.id, config.grades?.[e.id] ?? 'B'])) as Record<string, Grade>;
  const save = (mode: SimulationConfig['mode'], r: Record<string, number>, g: Record<string, Grade>) => onChange({ version: 2, mode, ratings: r, grades: g });
  return <><StrengthFields entries={entries} mode={config.mode} ratings={ratings} grades={grades} onMode={mode => save(mode, Object.fromEntries(entries.map(e => [e.id, config.ratings[e.id] ?? 1500])), grades)} onRating={(id, value) => { try { save(config.mode, { ...config.ratings, [id]: parseRating(value) }, grades); setError(''); } catch (e) { save(config.mode, { ...config.ratings, [id]: NaN }, grades); setError((e as Error).message); } }} onGrade={(id, grade) => save(config.mode, { ...config.ratings }, { ...grades, [id]: grade })} />{error && <p className="warning-notice" role="alert">{error}；请填写有效实力后保存。</p>}</>;
}
export function RulesFields({ groups, rules, onChange }: { groups: { id: string; count: number }[]; rules: AdvancementRules; onChange: (r: AdvancementRules) => void }) {
  return <div className="score-inputs"><label className="field">BO 排名依据<select aria-label="BO 排名依据" value={rules.boRanking ?? ''} onChange={e => onChange({ ...rules, boRanking: e.target.value === '' ? null : e.target.value as 'wins' | 'difference' })}><option value="">尚未配置</option><option value="wins">胜场</option><option value="difference">净胜分</option></select></label>{groups.map(g => <label className="field" key={g.id}>{g.id}组晋级名额<input aria-label={g.id + '组晋级名额'} type="number" min="1" max={g.count} value={rules.perGroup[g.id] ?? ''} onChange={e => { const perGroup = { ...rules.perGroup }; if (e.target.value === '') delete perGroup[g.id]; else perGroup[g.id] = Number(e.target.value); onChange({ ...rules, perGroup }); }} /></label>)}</div>;
}
export function PlayoffFields({ entries, value, onChange }: { entries: { id: string; displayName: string }[]; value: PlayoffSettings | null; onChange: (v: PlayoffSettings | null) => void }) {
  return <section><label className="field">下游阶段<select aria-label="下游阶段" value={value?.format ?? ''} onChange={e => onChange(e.target.value === '' ? null : { ...(value ?? { scoring: 'winner', draw: 'group-seeded-avoid-rematch', simulation: { ...defaultSimulationConfig({ entries: entries.map((e, i) => ({ ...e, participantId: e.id, seed: i + 1 })) }), mode: 'strength' } }), series: championshipSeriesConfig(playoffTemplate(e.target.value as PlayoffSettings['format'])), format: e.target.value as PlayoffSettings['format'] })}><option value="">尚未配置（整届模拟将阻断）</option><option value="single-elimination-8">八强单败 · 7 场</option><option value="modified-double-elimination-8-a">八强双败 · 14 场</option></select></label>{value && <><p className="notice">已确认的衔接：四组各前二。小组第一对第二，首轮回避同组。点击一键模拟即按此配置自动抽签；也可在小组结束后单独预览并确认。</p><p>BO赛制</p>{value.scoring !== 'score' && <SeriesConfigEditor config={value.series} onChange={series => onChange({ ...value, series })} template={playoffTemplate(value.format)} />}<details><summary>八强模拟模式与实力（独立配置）</summary><SimulationFields entries={entries} config={value.simulation} onChange={simulation => onChange({ ...value, simulation })} /></details></>}</section>;
}
export function ComposedCreation({ store, multi, onCreated }: { store: WorkspaceController; multi: MultiStageController; onCreated: () => void }) {
  const [name, setName] = useState(''), [groups, setGroups] = useState(Array.from({ length: 4 }, () => Array<string>(4).fill('')));
  const [bo, setBo] = useState<number>(newEventBo.group), [regionSeeds, setRegionSeeds] = useState<Record<string, number>>({});
  const [rules, setRules] = useState<AdvancementRules>({ points: null, boRanking: null, perGroup: {} }), [playoffs, setPlayoffs] = useState<PlayoffSettings | null>(null);
  const [simulation, setSimulation] = useState<SimulationConfig>({ version: 2, mode: 'strength', ratings: {}, grades: {} }), [error, setError] = useState('');
  const label = (i: number) => String.fromCharCode(65 + i);
  const entrants = groups.flat().filter(Boolean).map(id => ({ id, displayName: store.state.participants.find(p => p.id === id)?.name ?? id }));
  const resize = (index: number, count: number) => { if (!Number.isSafeInteger(count) || count < 2 || count > 32) { setError('每组人数须为2–32'); return; } if (groups[index]!.slice(count).some(Boolean)) { setError('缩减会影响已选队伍，请先手动清空超出的席位'); return; } setGroups(groups.map((g, i) => i === index ? Array.from({ length: count }, (_, n) => g[n] ?? '') : g)); setError(''); };
  const remap = (config: SimulationConfig, entryIds: string[]): SimulationConfig => ({ version: 2, mode: config.mode, ratings: Object.fromEntries(entrants.map((e, i) => [entryIds[i]!, config.ratings[e.id] ?? 1500])), grades: Object.fromEntries(entrants.map((e, i) => [entryIds[i]!, config.grades?.[e.id] ?? 'B'])) });
  return <form className="panel-card page-stack" data-draft-values={JSON.stringify({name,groups,bo,regionSeeds,rules,playoffs,simulation})} onSubmit={async e => { e.preventDefault(); try {
    if (groups.some(g => g.some(id => !id))) throw new Error('请安排所有小组席位');
    const id = crypto.randomUUID(), entryIds = entrants.map((_, i) => `${id}:entry:${i + 1}`);
    const event = createComposed(store.state, { id, name, at: new Date().toISOString(), groups: groups.map((g, i) => ({ id: label(i), participantIds: g })), scoring: { mode: 'bo', bestOf: bo }, regionSeeds, rules, simulation: remap(simulation, entryIds), playoffs: playoffs ? { ...playoffs, simulation: remap(playoffs.simulation, entryIds) } : null });
    if (await multi.update(s => { if (store.state.tournaments.some(t => t.id === id)) throw new Error('赛事编号冲突'); return insertComposed(s, event); }, '组合赛事已创建，报名快照已保存。')) onCreated();
  } catch (err) { setError((err as Error).message); } }}>
    <header><h2>组合赛事 · 小组赛 → 八强</h2><p>使用真实队伍。排名依据、名额与下游配置允许暂缺，保存后明确阻断相关模拟。仅需小组排名时请选择「独立小组赛」。</p></header>
    <label className="field">组合赛事名称<input aria-label="组合赛事名称" required value={name} onChange={e => setName(e.target.value)} /></label>
    <button type="button" className="secondary-button" onClick={() => {
      if (groups.some((group, i) => (i >= 4 ? group : group.slice(6)).some(Boolean))) {
        setError('请先清空预设范围以外的已选席位'); return;
      }
      setGroups(Array.from({ length: 4 }, (_, i) => Array.from({ length: 6 }, (_, j) => groups[i]?.[j] ?? '')));
      setRules(previous => ({ ...previous, perGroup: { A: 2, B: 2, C: 2, D: 2 } }));
      setError('');
    }}>使用预设：4 组 × 6 队，每组前二晋级八强</button>
    <label className="field">小组数量<input aria-label="小组数量" type="number" min="1" max="26" value={groups.length} onChange={e => { const n = Number(e.target.value); if (!Number.isInteger(n) || n < 1 || n > 26) return; if (groups.slice(n).flat().some(Boolean)) { setError('请先清空将被移除的小组席位'); return; } setGroups(Array.from({ length: n }, (_, i) => groups[i] ?? Array<string>(4).fill(''))); setRules(r => ({ ...r, perGroup: Object.fromEntries(Object.entries(r.perGroup).filter(([id]) => id.charCodeAt(0) - 65 < n)) })); }} /></label>
    <div className="combo-groups">{groups.map((g, i) => <section className="panel-card" key={i}><h3>{label(i)}组</h3><label className="field">人数<input aria-label={label(i) + '组人数'} type="number" min="2" max="32" value={g.length} onChange={e => resize(i, Number(e.target.value))} /></label>{g.map((id, j) => <label className="field" key={j}>席位 {j + 1}<select aria-label={`${label(i)}组席位${j + 1}`} value={id} onChange={e => setGroups(groups.map((x, gi) => gi === i ? x.map((v, si) => si === j ? e.target.value : v) : x))}><option value="">选择真实队伍</option>{(store.state.regions ?? []).map(r => <optgroup key={r.id} label={r.name}>{store.state.participants.filter(p => p.regionId === r.id).map(p => <option key={p.id} value={p.id} disabled={p.id !== id && groups.flat().includes(p.id)}>{p.name}</option>)}</optgroup>)}<optgroup label="未分配赛区">{store.state.participants.filter(p => !p.regionId).map(p => <option key={p.id} value={p.id} disabled={p.id !== id && groups.flat().includes(p.id)}>{p.name}</option>)}</optgroup></select></label>)}</section>)}</div>
    <details><summary>赛区种子快照（不自动分组）</summary>{entrants.map(e => { const p = store.state.participants.find(p => p.id === e.id)!; return p.regionId ? <label className="field" key={e.id}>{store.state.regions?.find(r => r.id === p.regionId)?.name} · {e.displayName}<select value={regionSeeds[e.id] ?? ''} onChange={v => { const next = { ...regionSeeds }; if (v.target.value) next[e.id] = Number(v.target.value); else delete next[e.id]; setRegionSeeds(next); }}><option value="">未指定种子</option>{[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}号种子</option>)}</select></label> : null; })}</details>
    <p>BO赛制</p><label className="field">小组 BO<input aria-label="小组 BO" type="number" min="1" step="2" value={bo} onChange={e => setBo(Number(e.target.value))} /></label>
    <RulesFields groups={groups.map((g, i) => ({ id: label(i), count: g.length }))} rules={rules} onChange={setRules} />
    <p>影响晋级或种子顺位的两队同分比较胜负关系；三队以上或平局进入循环加赛，直到分出结果。计分模式和 BO 创建后固定。</p>
    <details><summary>小组赛模拟模式与实力</summary><SimulationFields entries={entrants} config={simulation} onChange={setSimulation} /></details>
    <PlayoffFields entries={entrants} value={playoffs} onChange={setPlayoffs} />
    {error && <p role="alert" className="warning-notice">{error}</p>}<button className="primary-button" disabled={store.blocked || multi.blocked}>创建组合赛事</button>
  </form>;
}
