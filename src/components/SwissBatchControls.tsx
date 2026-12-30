import { useState } from 'react';
import type { SwissEvent } from '../domain/swissEvent';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { prepareSwissBatch, type SimulationTarget } from '../application/swissBatchSimulation';
import { appendSwissAction, replaySwissEvent } from '../application/swissActions';
import { Modal } from './Modal';

export function SwissBatchControls({ source, store, playoffsOnly = false, selectedTarget }: { source: SwissEvent; store: MultiStageController; playoffsOnly?: boolean; selectedTarget?: { matchId: string; roundNumber?: number } }) {
  const [target, setTarget] = useState(playoffsOnly ? 'playoffs' : 'current');
  const event = replaySwissEvent(source).event;
  const title = event.swiss.rules.qualifiersCount === 4 ? '四强' : '八强';
  const finished = source.standalone && event.swiss.status==='completed';
  const playoffs = event.playoffs;
  const tournament = 'tournament' in playoffs ? playoffs.tournament : undefined;
  const [preview, setPreview] = useState<{ plan: ReturnType<typeof prepareSwissBatch>; baseline: string } | null>(null);
  const [undo, setUndo] = useState<string | null>(null);
  const last = source.actions.at(-1);
  const plan = (to: SimulationTarget) => {
    try { const result = prepareSwissBatch(source, to, crypto.getRandomValues(new Uint32Array(1))[0]!, crypto.randomUUID(), new Date().toISOString()); setPreview({ plan: result, baseline: JSON.stringify(source) }); store.reportError(''); }
    catch (e) { store.reportError(e instanceof Error ? e.message : '无法模拟'); }
  };
  return <section className="info-panel" aria-label={playoffsOnly ? `${title}批量模拟` : '赛事批量模拟'}><h2>{playoffsOnly ? `${title}模拟` : '赛事模拟'}</h2>
    <p>{source.standalone ? '保留已打完的比赛，逐轮模拟到晋级名单确定。遇到无法避免的重赛时暂停，等待确认。' : '保留已有比赛与小局，按实际结果逐轮推进，'+title+'未配置或需要异常重赛确认时停止。每次确认作为一个独立批次保存。'}</p>
    <p className="form-help">建议先导出统一备份。使用批量模拟后请用当前版本打开存档，旧版软件不支持这些批次记录。</p>
    <div className="dialog-actions"><button className="primary-button" disabled={store.blocked || finished} onClick={() => plan(source.standalone?'swiss':'champion')}>一键模拟</button></div>
    {!finished && selectedTarget && <button className="secondary-button" disabled={store.blocked} onClick={() => plan(selectedTarget)}>模拟至此（仅必要前序）</button>}
    <div className="inline-form"><label className="field">模拟终点<select aria-label="模拟终点" value={target} onChange={e => setTarget(e.target.value)}>{!playoffsOnly && <><option value="current">当前瑞士轮结束</option>{Array.from({ length: event.swiss.rules.maxRounds }, (_, i) => i + 1).map(n => <option key={n} value={n}>瑞士轮第 {n} 轮结束</option>)}<option value="swiss">瑞士轮全部结束</option></>}{!source.standalone && <><option value="playoffs">{title}阶段结束</option><option value="champion">整届赛事结束</option></>}{tournament && <optgroup label={`${title}真实比赛节点`}>{tournament.template.matches.map(m => <option key={m.id} value={`match:${m.id}`}>{m.id} · {tournament.template.stages.flatMap(s => s.rounds).find(r => r.id === m.roundId)?.name}{tournament.matches.find(live => live.id === m.id)?.status === 'completed' ? '（已完成）' : ''}</option>)}</optgroup>}</select></label><button className="secondary-button" disabled={store.blocked || finished} onClick={() => plan(target.startsWith('match:') ? { matchId: target.slice(6) } : /^\d$/.test(target) ? Number(target) : target as SimulationTarget)}>模拟至指定终点</button></div>
    {tournament && <p className="form-help">节点终点只完成目标及必要前序比赛，完成目标后立即停止。{tournament.template.stages.some(s => s.format.config.sequentialExecution === true) ? '本赛制有严格执行顺序，前序包含目标之前尚未完成的赛程节点。' : '不模拟与目标无关的分支。'}</p>}
    <button className="secondary-button" disabled={store.blocked || last?.type !== 'simulation-batch'} onClick={() => setUndo(JSON.stringify(source))}>撤销最近批量模拟</button>
    <p className="form-help">只可撤销该赛事最后一次批量模拟；之后有录入、配置或其他操作时禁止覆盖。撤销恢复模拟前进度，但已触发的首轮/当前轮重抽锁定保留。单场逐局撤销仍在比赛控制台。</p>
    {store.error && !preview && !undo && <p className="warning-notice" role="alert">{store.error}</p>}
    <details><summary>批量模拟记录</summary>{source.actions.filter(a => a.type === 'simulation-batch' || a.type === 'simulation-batch-undo').map((a, i) => <p key={i}>{a.type === 'simulation-batch' ? `批量模拟 · ${a.actions.filter(c => c.type !== 'draw').length} 场 · ${a.actions.filter(c => c.type === 'draw').length} 次抽签 · ${a.id}` : `撤销批次 · ${a.batchId}`} · {new Date(a.at).toLocaleString('zh-CN')}</p>)}</details>
    {preview && <Modal title="确认批量模拟" onCancel={() => setPreview(null)}><p>本次继续模拟 {preview.plan.matches} 场，生成 {preview.plan.draws} 轮对阵。已有结果不覆盖。</p><p>{preview.plan.stop}</p>{preview.plan.action.actions.some(a => a.type === 'playoff-simulation') && <p>{title}执行节点：{preview.plan.action.actions.flatMap(a => a.type === 'playoff-simulation' ? [a.matchId] : []).join(' → ')}</p>}<p>本次采用当前模拟模式和实力；确认前的预览不写入存档。</p>{store.error && <p role="alert">{store.error}</p>}<div className="dialog-actions"><button className="secondary-button" onClick={() => setPreview(null)}>取消</button><button className="primary-button" disabled={store.blocked} onClick={async () => {
      if (await store.update(s => ({ ...s, events: s.events.map(e => { if (e.id !== source.id) return e; if (JSON.stringify(e) !== preview.baseline) throw new Error('赛事已变化，预览失效'); return preview.plan.next; }) }), `批量模拟已保存。${preview.plan.stop}`)) setPreview(null);
    }}>确认保存批量模拟</button></div></Modal>}
    {undo && <Modal title="确认撤销批量模拟" onCancel={() => setUndo(null)}><p>只撤销最近批次生成的结果和后续抽签，保留批次前的小局、配置及历史。重抽锁定不会恢复。</p>{store.error && <p role="alert">{store.error}</p>}<div className="dialog-actions"><button className="secondary-button" onClick={() => setUndo(null)}>取消</button><button className="primary-button" disabled={store.blocked} onClick={async () => {
      if (await store.update(s => ({ ...s, events: s.events.map(e => { if (e.id !== source.id) return e; if (JSON.stringify(e) !== undo) throw new Error('赛事已变化，不能安全撤销'); const batch = e.actions.at(-1); if (batch?.type !== 'simulation-batch') throw new Error('该批次已不能撤销'); return appendSwissAction(e, e.actions.length, { type: 'simulation-batch-undo', batchId: batch.id, at: new Date().toISOString() }); }) }), '批量模拟已撤销；原有结果与重抽锁定保留。')) setUndo(null);
    }}>确认撤销批量模拟</button></div></Modal>}
  </section>;
}
