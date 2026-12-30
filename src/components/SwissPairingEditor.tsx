import { useState } from 'react';
import type { SwissEvent, SwissEventAction, SwissEventView } from '../domain/swissEvent';
import { randomFirstRound } from '../application/swissBatchSimulation';

export function SwissPairingEditor({ source, view, disabled, saveDraft, preview }: {
  source: SwissEvent; view: SwissEventView; disabled: boolean;
  saveDraft: (action: SwissEventAction) => Promise<boolean>; preview: (action: SwissEventAction) => void;
}) {
  const [selections, setSelections] = useState([...view.draft]);
  const confirmed = view.event.swiss.rounds[0];
  const confirmedIds = confirmed?.matches.flatMap(m => [...m.entryIds]);
  const dirty = JSON.stringify(selections) !== JSON.stringify(view.draft);
  return <section className="info-panel"><h2>第一轮手动对阵</h2>
    <button className="secondary-button" disabled={disabled} onClick={() => preview(randomFirstRound(source, crypto.getRandomValues(new Uint32Array(1))[0]!, crypto.randomUUID(), new Date().toISOString()))}>{confirmed ? '随机重抽第一轮' : '第一轮随机抽签'}</button><p className="form-help">随机生成{source.entries.length / 2}组对阵，预览后由你确认保存；记录沿用“人工配置”，未确认时不替换已有对阵或草稿。</p>
    <p>{confirmed ? '已有已确认对阵。修改草稿不会替换对阵，必须再次预览并确认；首局保存后本轮锁定。' : '草稿和确认分开：草稿可留空，确认前必须完整安排全部参赛队伍。'}</p>
    <p role="status">{dirty ? '有未保存的草稿修改' : '草稿已保存'}{confirmedIds && JSON.stringify(confirmedIds) !== JSON.stringify(selections) ? ' · 草稿与已确认对阵不同' : ''}</p>
    <div className="swiss-pair-grid">{Array.from({ length: source.entries.length / 2 }, (_, i) => <fieldset key={i}><legend>第 {i + 1} 场</legend>{[0, 1].map(side => {
      const index = 2 * i + side;
      return <label className="field" key={side}>{side === 0 ? '左侧' : '右侧'}<select aria-label={`首轮第${i + 1}场${side === 0 ? '左侧' : '右侧'}`} disabled={disabled} value={selections[index]} onChange={e => setSelections(old => old.map((id, k) => k === index ? e.target.value : id))}>
        <option value="">请选择队伍</option>{source.entries.map(entry => <option key={entry.id} value={entry.id} disabled={selections.includes(entry.id) && selections[index] !== entry.id}>{entry.displayName}</option>)}
      </select></label>;
    })}</fieldset>)}</div>
    <div className="dialog-actions"><button className="secondary-button" disabled={disabled} onClick={() => saveDraft({ type: 'draft', selections, at: new Date().toISOString() })}>保存首轮草稿</button>
      <button className="primary-button" disabled={disabled || selections.some(id => !id) || new Set(selections).size !== source.entries.length} onClick={() => {
        const id = crypto.randomUUID();
        preview({ type: 'draw', proposal: { id, roundNumber: 1, baseRevision: view.event.swiss.revision, createdAt: new Date().toISOString(), method: 'manual',
          pairings: Array.from({ length: source.entries.length / 2 }, (_, i) => ({ matchId: `${id}:R1M${i + 1}`, entryIds: [selections[2 * i]!, selections[2 * i + 1]!] })) } });
      }}>{confirmed ? '预览替换首轮对阵' : '预览确认首轮对阵'}</button></div>
  </section>;
}
