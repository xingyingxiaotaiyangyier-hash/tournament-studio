import { useState } from 'react';
import type { SwissEvent } from '../domain/swissEvent';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { appendSwissAction } from '../application/swissActions';
import { Modal } from './Modal';

export function SwissHistoryUndo({ source, store }: { source: SwissEvent; store: MultiStageController }) {
  const [baseline, setBaseline] = useState<string | null>(null);
  const last = source.actions.at(-1);
  const history = source.actions.filter(a => a.type === 'history-change' || a.type === 'history-change-undo');
  if (!history.length) return <p className="empty-line">尚无历史重算记录。</p>;
  return <>
    <button className="secondary-button" disabled={store.blocked || last?.type !== 'history-change'} onClick={() => setBaseline(JSON.stringify(source))}>撤销最近历史重算</button>
    <details><summary>{history.length} 条审计记录</summary>{history.map((a, i) => <p key={i}>{a.type === 'history-change' ? `第${a.roundNumber}轮 ${a.matchId} · ${a.operation.actor} · ${a.operation.reason}` : `撤销重算 ${a.id}`}</p>)}</details>
    {baseline && <Modal title="确认撤销历史重算" onCancel={() => setBaseline(null)}><p>恢复本次重算前的比分、对阵和淘汰赛；历史记录保留。此后发生其他操作时不能撤销。</p>{store.error && <p role="alert">{store.error}</p>}<div className="dialog-actions"><button className="secondary-button" onClick={() => setBaseline(null)}>取消</button><button className="primary-button" disabled={store.blocked} onClick={async () => {
      if (await store.update(s => ({ ...s, events: s.events.map(e => { if (e.id !== source.id) return e; if (JSON.stringify(e) !== baseline || e.actions.at(-1)?.type !== 'history-change' || last?.type !== 'history-change') throw new Error('预览已过期，不能安全撤销'); return appendSwissAction(e, e.actions.length, { type: 'history-change-undo', id: last.id, at: new Date().toISOString() }); }) }), '历史重算已撤销，原结果已恢复。')) setBaseline(null);
    }}>确认撤销重算</button></div></Modal>}
  </>;
}
