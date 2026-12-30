import {Breakdown} from '../circuit/G2Panel';
import { useState } from 'react';
import type { SwissEvent } from '../domain/swissEvent';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { appendSwissAction, replaySwissEvent } from '../application/swissActions';
import { defaultSimulationConfig, parseRating, type SimulationConfig } from '../core/strength';
import type { Grade } from '../core/grade';
import { StrengthFields } from './StrengthSettings';
import { Modal } from './Modal';

export const simulationLabel = (mode: SimulationConfig['mode']) => ({ random: '随机模拟（双方50%）', strength: '数值实力模拟', grade: '等级实力模拟（S/A/B/C）' })[mode];
export function MultiStageStrengthSettings({ source, store }: { source: SwissEvent; store: MultiStageController }) {
  const initial = replaySwissEvent(source).simulationConfig ?? defaultSimulationConfig(source);
  const [edit, setEdit] = useState<{ revision: number; mode: SimulationConfig['mode']; ratings: Record<string, string>; grades: Record<string, Grade> } | null>(null);
  const [preview, setPreview] = useState<SimulationConfig | null>(null);
  if(initial.form?.g2)return <Breakdown frame={initial.form.g2} entries={source.entries}/>;
  return <div className="strength-settings-entry"><p>赛事模拟模式：<strong>{simulationLabel(initial.mode)}</strong>{!source.standalone && ' · 瑞士轮与淘汰赛共享实力'}</p><button className="secondary-button" disabled={store.blocked} onClick={() => { setEdit({ revision: source.actions.length, mode: initial.mode, ratings: Object.fromEntries(Object.entries(initial.ratings).map(([id, n]) => [id, String(n)])), grades: initial.grades ?? Object.fromEntries(source.entries.map(e => [e.id, 'B' as Grade])) }); setPreview(null); }}>比赛中修改实力 / 等级</button>
    <details><summary>赛事模拟设置历史</summary>{source.actions.filter(a => a.type === 'simulation-configure').map((a, i) => <details key={i}><summary>{new Date(a.at).toLocaleString('zh-CN')} · {simulationLabel(a.config.mode)}</summary><ul>{source.entries.map(e => <li key={e.id}>{e.displayName}：实力 {a.config.ratings[e.id]} · 等级 {a.config.grades?.[e.id] ?? '未设置'}</li>)}</ul></details>)}</details>
    {edit && <Modal title="赛事模拟设置" onCancel={() => setEdit(null)}>
      <p>只影响后续未完成小局。旧预览将失效；已有结果、概率记录与历史保持不变。仍可按原依赖规则撤销上一模拟小局，不会撤销实力修改。</p>
      {preview ? <><p>确认使用：{simulationLabel(preview.mode)}</p><ul>{source.entries.map(e => <li key={e.id}>{e.displayName}：{preview.mode === 'grade' ? preview.grades![e.id] : preview.ratings[e.id]}</li>)}</ul></> : <StrengthFields entries={source.entries} mode={edit.mode} ratings={edit.ratings} grades={edit.grades} onMode={mode => setEdit({ ...edit, mode })} onRating={(id, value) => setEdit({ ...edit, ratings: { ...edit.ratings, [id]: value } })} onGrade={(id, value) => setEdit({ ...edit, grades: { ...edit.grades, [id]: value } })} />}
      {store.error && <p role="alert">{store.error}</p>}<div className="dialog-actions"><button className="secondary-button" onClick={() => setEdit(null)}>取消</button><button className="primary-button" disabled={store.blocked} onClick={async () => {
        if (!preview) { try { setPreview({ ...(initial.form?.model&&edit.mode==='strength'?{form:initial.form}:{}),version: 2, mode: edit.mode, ratings: Object.fromEntries(source.entries.map(e => [e.id, parseRating(edit.ratings[e.id] ?? '')])), grades: edit.grades }); } catch (e) { store.reportError(e instanceof Error ? e.message : '配置无效'); } return; }
        if (await store.update(s => { if (!s.events.some(e => e.id === source.id)) throw new Error('赛事不存在'); return { ...s, events: s.events.map(e => e.id === source.id ? appendSwissAction(e, edit.revision, { type: 'simulation-configure', config: preview, at: new Date().toISOString() }) : e) }; }, '实力设置已保存，只影响未来小局。')) setEdit(null);
      }}>{preview ? '确认保存模拟设置' : '预览模拟设置'}</button></div>
    </Modal>}
  </div>;
}
