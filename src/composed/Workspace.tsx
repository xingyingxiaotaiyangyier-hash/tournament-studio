import {GroupQuick} from '../flow/GroupQuick';
import {GroupTable} from './GroupTable';
import { useEffect, useRef, useState } from 'react';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { playoffTemplate } from '../application/playoffDraw';
import { Modal } from '../components/Modal';
import { SeriesForm } from '../components/SeriesConsole';
import { BracketPreview } from '../components/BracketPreview';
import { groupMatchCompleted, replayGroupStage } from '../groupStage/engine';
import { appendComposed, buildPlayoffs, replayComposed } from './engine';
import type { SimulationPreview } from './simulation.worker';
import { advancementError, qualification, ruleError } from './qualification';
import type { ComposedAction, ComposedEvent, ComposedStep } from './model';
import type { GroupAction } from '../groupStage/model';
import { PlayoffFields, RulesFields, SimulationFields } from './Configuration';
import type { Tournament } from '../domain/models';
import { lastGameUndoError } from '../application/simulation';
import { matchupProbability, defaultSimulationConfig, type SimulationConfig } from '../core/strength';
import { EventSummaryCard } from '../components/EventSummaryCard';
import './composed.css';
import { EventWorkspace } from '../app/EventWorkspace';
import { StageShell, SidePanel } from '../components/stage/StagePanel';
import { MultiStageSimulation } from '../components/MultiStageSimulation';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import { GroupResults } from './GroupResults';
import { composedStages } from './stages';
import type { CombinedEvent } from './model';
import { combinedSummary, combinedFormat, composedSummary } from './summary';
export { composedSummary } from './summary';

const now = () => new Date().toISOString();
const seed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;
export function ComposedCards({ store, onOpen, onDeleted }: { store: MultiStageController; onOpen: () => void; onDeleted: () => void }) {
  const [deleting, setDeleting] = useState<CombinedEvent | null>(null);
  return <>{(store.state.composedEvents ?? []).map(e => { const s = combinedSummary(e); return <EventSummaryCard key={e.id} name={e.name} format={combinedFormat(e)} stage={s.stage} status={s.done ? '已完成' : s.started ? '进行中' : '未开始'} completed={s.completed} total={s.total} progress={`${s.completed}/${s.total} 场${s.winner ? ' · 冠军 ' + s.winner.displayName : ''}`} current={store.state.activeComposedId === e.id}><button className="primary-button" onClick={async () => { if (await store.update(state => ({ ...state, activeComposedId: e.id }), '已打开赛事')) onOpen(); }}>{e.kind==='flow-event'?'打开自由组合赛事':e.standalone ? '打开独立小组赛' : '打开组合赛事'}</button>{e.lockedAt ? <span>已锁定</span> : <button className="secondary-button" onClick={() => setDeleting(e)}>删除赛事</button>}</EventSummaryCard>; })}{deleting && <Modal title={deleting.standalone ? '确认删除独立小组赛' : '确认删除组合赛事'} onCancel={() => setDeleting(null)}><p>删除「{deleting.name}」及其全部阶段、历史和撤销记录。其他赛事保留。</p><button onClick={() => setDeleting(null)}>取消</button><button onClick={async () => { if (await store.update(s => { const current = s.composedEvents?.find(e => e.id === deleting.id); if (!current || current.lockedAt || JSON.stringify(current) !== JSON.stringify(deleting)) throw new Error('赛事已变化或锁定，请重新确认'); return { ...s, composedEvents: s.composedEvents!.filter(e => e.id !== deleting.id), activeComposedId: s.activeComposedId === deleting.id ? null : s.activeComposedId }; }, '赛事已删除', undefined, deleting)) { setDeleting(null); onDeleted(); } }}>确认删除赛事</button></Modal>}</>;
}
export function ComposedWorkspace({ event, store, legacyStore, onSwitch, onBack, onArchive }: { event: ComposedEvent; store: MultiStageController; legacyStore: WorkspaceController; onSwitch: (key: string) => void; onBack: () => void; onArchive: () => void }) {
  const workerRef = useRef<Worker | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => workerRef.current?.terminate(), []);
  const summary = composedSummary(event), view = summary.view;
  const [tab, setTab] = useState('group'), [selected, setSelected] = useState<string | null>(null), [groupId, setGroupId] = useState(view.group.groups[0]!.id);
  const [review, setReview] = useState<{ action: ComposedAction; baseline: string; note: string; preview?: Tournament } | null>(null);
  const [navigationNote, setNavigationNote] = useState('');
  const [rules, setRules] = useState(view.rules), [settings, setSettings] = useState(view.settings);
  const stageModels = composedStages(view);
  const currentTie = view.tiebreaks.at(-1), isTie = tab === 'tie', group = isTie ? currentTie : view.group;
  const shownGroup = group?.groups.find(g => g.id === groupId) ?? group?.groups[0];
  const tournament = stageModels.find(s => s.id === (tab === 'playoffs' ? 'playoffs' : group?.id))?.tournament ?? null;
  const groupConfig = tab === 'group' ? tournament?.simulationConfig : undefined;
  const playoffConfig = view.settings?.simulation;
  const differentRatings = groupConfig?.mode === 'strength' && playoffConfig?.mode === 'strength'
    ? view.group.entries.filter(entry => groupConfig.ratings[entry.id] !== playoffConfig.ratings[entry.id])
    : [];
  const match = tournament?.matches.find(m => m.id === selected);
  const seriesOdds = tournament?.simulationConfig?.form && match?.entryIds.every(Boolean)
    ? matchupProbability(tournament,match.entryIds as [string,string],match.id) : null;
  const [running,setRunning]=useState(false);
  const locked = !!event.lockedAt || store.blocked || running;
  const error = ruleError(view.group, view.rules), q = summary.ranks ?? qualification(view);
  const report = (e: unknown) => store.reportError(e instanceof Error ? e.message : String(e));
  const commit = (action: ComposedAction, expected = event.actions.length, baseline?: string) => store.update(s => ({ ...s, composedEvents: s.composedEvents!.map(e => { if (e.id !== event.id || e.kind==='flow-event') return e; if (baseline && JSON.stringify(e) !== baseline) throw new Error('赛事已变化，请重新预览'); return appendComposed(e, expected, action); }) }), '操作已保存');
  const propose = (action: ComposedAction, note: string, preview?: Tournament) => { try { const nextView = replayComposed(appendComposed(event, event.actions.length, action)); const affected = view.tournament?.matches.filter(m => m.result && JSON.stringify(m.result) !== JSON.stringify(nextView.tournament?.matches.find(n => n.id === m.id)?.result)).map(m => m.id) ?? []; if (affected.length) note += ' 受影响的已有结果：' + affected.join('、') + '。'; setReview({ action, baseline: JSON.stringify(event), note, preview }); store.reportError(''); } catch (e) { report(e); } };
  const wrap = (action: GroupAction): ComposedStep => isTie ? { type: 'tiebreak', index: view.tiebreaks.length - 1, action } : { type: 'group', action };
  const choose = (id: string) => { setSelected(id); const fixture = group && replayGroupStage(group).fixtures.find(f => f.id === id); if (fixture) setGroupId(fixture.groupId); };
  const next = () => { if (!tournament) return; const pending = tournament.matches.filter(m => tab === 'playoffs' ? m.status !== 'completed' && m.status !== 'blocked' : !groupMatchCompleted(group!, tournament, m.id)); if (!pending.length) { setNavigationNote(summary.done ? '赛事已完成' : '当前阶段已完成，可继续加赛或一键模拟整届赛事'); return; } const index = tournament.matches.findIndex(m => m.id === selected); const target = (pending.find(m => tournament.matches.indexOf(m) > index) ?? pending[0]!); choose(target.id); setNavigationNote(target.id === selected ? '当前已是本阶段最后一场待进行比赛' : '已跳转：' + target.id + ' · ' + target.roundId); };
  const runSimulation = (target?: import('./engine').ComposedTarget) => { const baseline = JSON.stringify(event); setBusy(true); const worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), { type: 'module' }); workerRef.current = worker; worker.onerror = () => { setBusy(false); report(new Error('后台模拟失败，存档未改变')); worker.terminate(); }; worker.onmessage = message => { setBusy(false); worker.terminate(); if (message.data.error) report(new Error(message.data.error)); else { const batch = message.data.result as SimulationPreview; setReview({ action: batch.action, baseline, note: batch.steps + ' 项推进操作；' + batch.stop + '。确认后整批保存，可整体撤销。', preview: batch.preview }); } }; worker.postMessage({ event, seed: seed(), at: now(), target }); };
  const layout=(main:React.ReactNode,side:React.ReactNode)=> tournament&&tab!=='playoffs'&&group?.scoring.mode==='bo'&&!view.tournament&&(isTie||!view.tiebreaks.length)
    ? <GroupQuick onRunning={setRunning} key={group.id} t={tournament} view={view} stage={0} part={isTie?view.tiebreaks.length:0} event={event}
        disabled={locked||busy||summary.done} groupId={groupId} pick={(g,id)=>{setGroupId(g);setSelected(id||null)}} detail={match?side:null} report={store.reportError}
        save={async steps=>Array.isArray(steps)&&commit({type:'batch',id:event.id+':batch:'+event.actions.length,steps,at:now(),stop:'小组快速模拟'},event.actions.length,JSON.stringify(event))}/>
    : <StageShell main={main} side={side}/>;
  return <EventWorkspace family="legacy" composed={event} store={legacyStore} swissStore={store} tab={tab === 'overview' ? 'overview' : tab === 'settings' ? 'settings' : tab === 'history' ? 'data' : 'stage'} onTab={next => { setTab(next === 'overview' ? 'overview' : next === 'settings' ? 'settings' : next === 'data' ? 'history' : 'group'); setSelected(null); }} onBack={onBack} onArchive={onArchive} onSwitch={onSwitch}><div className="page-stack combo-workspace">
    {advancementError(view.group, view.rules, view.settings) && <p className="warning-notice" role="alert">{advancementError(view.group, view.rules, view.settings)} 已有历史保留。未开赛请到赛事设置修正；已有结果且名额已锁定时，请先导出备份，保留原赛事，另建正确配置的赛事。</p>}
    <div className="dialog-actions"><button className="primary-button" disabled={locked || busy || summary.done} onClick={() => runSimulation()}>一键模拟整届赛事</button>{busy && <><span role="status">正在后台推演，当前存档未改变…</span><button onClick={() => { workerRef.current?.terminate(); setBusy(false); }}>取消模拟计算</button></>}<button disabled={locked || !event.actions.length || ['undo', 'rules'].includes(event.actions.at(-1)!.type)} onClick={() => propose({ type: 'undo', target: event.actions.length - 1, at: now(), reason: '用户撤销最近操作/批次' }, '仅恢复最近一次操作之前的比赛和阶段；保留审计记录。')}>撤销最近操作 / 模拟批次</button><button disabled={locked || !summary.done} onClick={() => { if (window.confirm('锁定赛事后不可修改或删除，确认锁定？')) store.update(s => ({ ...s, composedEvents: s.composedEvents!.map(e => e.id === event.id ? { ...e, lockedAt: now() } : e) }), '赛事已锁定'); }}>锁定赛事</button></div>
    {event.standalone && ['overview','group','tie'].includes(tab) && (summary.done
      ? <GroupResults view={view} rows={q.rows}/>
      : <p className="notice">{view.group.groups.map(g=>g.id+' 组取前 '+view.rules.perGroup[g.id]+' 名').join(' · ')}
          {summary.groupDone && '。出线名次仍有同分，请完成循环加赛。'}</p>)}
    {error && <p className="warning-notice">{error}；请到阶段设置补齐后再执行整届模拟。</p>}
    {['group', 'tie', 'playoffs'].includes(tab) && <nav className="stage-switchbar" aria-label="赛事阶段">{[['group', '小组赛'], ['tie', '循环加赛'], ['playoffs', '八强淘汰赛']].filter(([id])=>!event.standalone || (id!=='playoffs' && (id!=='tie'||!!currentTie||(summary.groupDone && q.pending.length>0)))).map(([id, name]) => <button key={id} className={tab === id ? 'is-active' : ''} onClick={() => { setTab(id!); setSelected(null); }}>{name}</button>)}</nav>}
    {tab === 'overview' ? <section className="panel-card"><h2>赛事概览</h2><p>{summary.stage} · {summary.completed} / {summary.total} 场</p><p>{event.standalone ? '组内单循环，按胜场排名。两队同分看直接交手，多队同分且影响出线名次时进行循环加赛。' : '小组赛与八强共用本届报名快照、历史和存档。上游已有下游依赖时拒绝直接修改。'}</p>{stageModels.map(stage => <p key={stage.id}>{stage.kind === 'knockout' ? '淘汰赛' : '小组 / 加赛'} · {stage.inputEntryIds.length} 支队伍 · {stage.state === 'completed' ? '已完成' : stage.state === 'waiting' ? '等待上游晋级' : '待完成'}</p>)}<button className="primary-button" onClick={() => setTab('group')}>进入赛事阶段</button></section> : tab === 'settings' ? <section className="panel-card page-stack">{event.standalone ? <><h2>小组排名与出线名额</h2><p>可在比赛开始前调整。小组赛模拟实力可在比赛操作中设置。</p></> : <><h2>晋级与下游配置</h2><p>这里的模拟实力只用于八强。小组赛实力在「小组赛 → 比赛操作」中设置。已有结果后不可改写已确认的积分、排名及名额；缺失项可以补齐。八强对阵确认后配置锁定。</p></>}<RulesFields groups={view.group.groups.map(g => ({ id: g.id, count: g.entryIds.length }))} rules={rules} onChange={setRules} />{!event.standalone && <PlayoffFields entries={view.group.entries} value={settings} onChange={setSettings} />}<button disabled={locked || !!view.tournament || (event.standalone && view.group.actions.some(a=>a.type!=='configure-simulation'))} onClick={() => propose({ type: 'rules', rules, playoffs: settings, at: now() }, event.standalone ? '保存排名依据与各组出线名额。' : '保存明确填写的规则，缺失规则仍会阻断推进。')}>保存阶段设置</button></section> : tab === 'history' ? <section className="panel-card"><h2>完整操作历史</h2>{view.audit.map(a => <details key={a.index}><summary>#{a.index + 1} · {a.description}</summary><pre className="combo-json">{JSON.stringify(event.actions[a.index], null, 2)}</pre></details>)}<p>撤销操作也保留在日志中；小局胜者、实力和概率可在相应比赛的模拟记录中查看。</p></section> : <>
      {tab === 'tie' && !currentTie && <section className="panel-card"><p>{q.pending.length ? `有 ${q.pending.length} 组需要循环加赛。` : '当前没有待处理的晋级同分。'}</p><button disabled={locked || !q.pending.length} onClick={() => propose({ type: 'tiebreak-start', at: now() }, '按当前同分队伍生成循环加赛，沿用原计分与 BO。')}>生成循环加赛</button></section>}
      {isTie && currentTie && <div className="panel-card"><p>第 {view.tiebreaks.length} 轮加赛；仍同分时继续加赛，不随机裁定名次。</p><button disabled={locked || replayGroupStage(currentTie).status !== 'completed' || !q.pending.length} onClick={() => propose({ type: 'tiebreak-start', at: now() }, '当前加赛仍无法区分晋级/种子顺序，将生成下一轮循环加赛。')}>继续循环加赛</button><details><summary>历史加赛（只读）</summary>{view.tiebreaks.slice(0, -1).map(t => <div key={t.id}><h3>{t.name}</h3>{replayGroupStage(t).tournament.matches.map(m => <p key={m.id}>{m.id} · {m.entryIds.map(id => t.entries.find(e => e.id === id)?.displayName).join(' vs ')} · {m.result ? `${m.result.payload.left}:${m.result.payload.right}` : '未完成'}</p>)}</div>)}</details></div>}
      {tab === 'playoffs' && !view.tournament && <section className="panel-card"><h2>八强尚未生成</h2>
        {view.settings && <div className="dialog-actions">
          <label>目标淘汰赛节点<select value={selected ?? ''} onChange={e => setSelected(e.target.value)}>
            <option value="">选择比赛</option>
            {playoffTemplate(view.settings.format).matches.map(m => <option key={m.id} value={m.id}>{m.id}</option>)}
          </select></label>
          <button disabled={locked || busy || !selected} onClick={() => selected && runSimulation({ stageId: 'playoffs', matchId: selected })}>模拟至此（仅必要前序）</button>
        </div>}<p>小组第一对第二、回避同组；同分加赛完成后才能抽签。</p><button disabled={locked} onClick={() => { try { const action: ComposedStep = { type: 'playoff-start', seed: seed(), at: now() }; const t = buildPlayoffs(event, view, action.seed, action.at); propose(action, '确认后八强对阵永久锁定；可取消并重新预览抽签。', t); } catch (e) { report(e); } }}>预览八强抽签</button></section>}
      {tournament && layout(<div className="page-stack">{tab === 'playoffs' ? <BracketPreview tournament={tournament} onSelect={choose} selectedId={selected ?? undefined} /> : group && <GroupTable group={group} view={view} groupId={groupId} choose={id=>{setGroupId(id);setSelected(null)}} isTie={isTie} done={summary.groupDone} standalone={!!event.standalone}/>}
        <section className="panel-card"><h2>比赛赛程</h2><div className="combo-matches">{tournament.matches.filter(m=>!event.standalone || m.roundId.startsWith(shownGroup!.id+":round:")).map(m => <button className={selected === m.id ? 'is-active' : ''} key={m.id} onClick={() => choose(m.id)}><small>{m.id} · {m.roundId} · {m.status === 'blocked' ? '等待前序' : m.result ? (tab !== 'playoffs' && groupMatchCompleted(group!, tournament, m.id)) || m.status === 'completed' ? '已完成' : '进行中' : '待进行'}</small><strong>{m.entryIds.map(id => tournament.entries.find(e => e.id === id)?.displayName ?? '待定').join(' vs ')}</strong><b>{m.result ? `${m.result.payload.left} : ${m.result.payload.right}` : '— : —'}</b></button>)}</div></section>
      </div>,<SidePanel eyebrow="MATCH CONTROL" title="比赛操作" onClose={match ? () => setSelected(null) : undefined}><div className="combo-detail" data-draft-context={event.name+" · "+tab+" · "+(selected??"")}><button className="primary-button" onClick={next}>下一场待进行比赛</button>{navigationNote && <p role="status">{navigationNote}</p>}{match ? <>
        <button className="secondary-button" disabled={locked || busy || match.status === "completed"} onClick={() => runSimulation({ stageId: tab === "playoffs" ? "playoffs" : group!.id, matchId: match.id })}>模拟至此（仅必要前序）</button><h3>{match.id}</h3><p>{match.entryIds.map(id => tournament.entries.find(e => e.id === id)?.displayName ?? '待定').join(' vs ')}</p>
        {seriesOdds&&<p>{tournament.simulationConfig?.form?.g2?'G2+':tournament.simulationConfig?.form?.model?'稳定版':'系列赛'} · 本届基础 → 本场有效 {match.entryIds.map((id,i)=>Math.round(tournament.simulationConfig!.ratings[id!]!)+' → '+Math.round(seriesOdds.ratings[i]!)).join(' / ')} · 左方单局胜率 {(100*seriesOdds.probability).toFixed(1)}%</p>}
        <p>胜率使用{tab === 'playoffs' ? '八强' : isTie ? '加赛' : '小组赛'}当前生效的实力配置。</p>
        <MultiStageSimulation tournament={tournament} matchId={match.id} store={store} disabled={locked} adapter={{ completed: tab === 'playoffs' ? match.status === 'completed' : groupMatchCompleted(group!, tournament, match.id), canUndo: !lastGameUndoError(tournament, match.id), strength: null, run: mode => { if (mode === 'undo') { commit(tab === 'playoffs' ? { type: 'playoff', action: { type: 'simulate', mode, matchId: match.id, seed: seed(), at: now() } } : wrap({ type: 'undo-game', matchId: match.id, at: now() })); return; } commit(tab === 'playoffs' ? { type: 'playoff', action: { type: 'simulate', mode, matchId: match.id, seed: seed(), at: now() } } : wrap({ type: mode === 'next' ? 'simulate-next' : 'simulate', matchId: match.id, seed: seed(), at: now() })); } }} />
        <SeriesForm key={tab + match.id + (match.result?.revision ?? 0)} tournament={tournament} match={match} store={{ blocked: locked, error: store.error, reportError: store.reportError }} onCommit={(command, operation, baseline) => { if (JSON.stringify(tournament) !== baseline) { store.reportError('比赛已变化'); return false; } return commit(tab === 'playoffs' ? { type: 'playoff', action: { type: 'series', matchId: match.id, command, operation } } : wrap({ type: 'series', matchId: match.id, command, operation })); }} />
        <details><summary>逐局模拟与比赛历史</summary>{tournament.simulation?.history.flatMap(h => h.draws ?? []).filter(d => d.matchId === match.id).map((d, i) => <p key={i}>第{d.gameIndex}局 · {tournament.entries.find(e => e.id === d.winnerEntryId)?.displayName}胜 · 左方{(d.probability * 100).toFixed(1)}% · {d.algorithm} · {d.grades?.join('/') ?? d.ratings.join('/')}</p>)}{tournament.history.filter(h => h.matchId === match.id).map((h, i) => <pre className="combo-json" key={i}>{JSON.stringify(h, null, 2)}</pre>)}</details>
      </> : <p>选择一场比赛，或点击下一场待进行比赛。</p>}
      {differentRatings.length > 0 && groupConfig && playoffConfig && <div className="notice">
        <p>有 {differentRatings.length} 支队伍的小组赛实力与八强设置不同。</p>
        <button type="button" disabled={locked || busy || !!view.tournament || view.tiebreaks.length > 0}
          onClick={() => propose({ type: 'group', action: { type: 'configure-simulation',
            config: { ...groupConfig, ratings: { ...playoffConfig.ratings } }, at: now() } },
            '将八强设置中的数值用于后续小组赛模拟。已录入的小局和历史抽样保留。变更：' +
            differentRatings.map(e => e.displayName + ' ' + groupConfig.ratings[e.id] + ' → ' + playoffConfig.ratings[e.id]).join('、'))}>
          将八强实力用于小组赛
        </button>
      </div>}
      <details><summary>当前阶段模拟模式 / 实力</summary><StrengthEditor key={tab + (group?.id ?? tournament.id)} tournament={tournament} disabled={locked} onSave={config => propose(tab === 'playoffs' ? { type: 'playoff', action: { type: 'strength', config, at: now() } } : wrap({ type: 'configure-simulation', config, at: now() }), '只影响后续未完成小局，旧结果不变；此前模拟不能再直接撤销。')} /></details>
      </div></SidePanel>)}
    </>}
    {review && <Modal title={event.standalone ? '确认小组赛操作' : '确认组合赛事操作'} onCancel={() => setReview(null)}><p>{review.note}</p>{review.preview && <div className="combo-preview"><BracketPreview tournament={review.preview} /></div>}<button onClick={() => setReview(null)}>取消</button><button className="primary-button" disabled={locked} onClick={async () => { if (await commit(review.action, event.actions.length, review.baseline)) {
        setReview(null);
        if(event.standalone && (review.action.type==='undo'||review.action.type==='batch'||review.action.type==='tiebreak-start')){
          setTab(review.action.type==='tiebreak-start'?'tie':'group');setSelected(null);setNavigationNote('');
        }
      } }}>确认并保存</button></Modal>}
  </div></EventWorkspace>;
}

import {Breakdown} from '../circuit/G2Panel';
function StrengthEditor({ tournament, disabled, onSave }: {
  tournament: Tournament; disabled: boolean; onSave: (config: SimulationConfig) => void;
}) {
  const initial = tournament.simulationConfig ?? defaultSimulationConfig(tournament);
  const [config, setConfig] = useState(initial);
  useEffect(() => setConfig(initial), [tournament.simulationConfig]);
  if(initial.form?.g2)return <Breakdown open frame={initial.form.g2} entries={tournament.entries}/>;
  return <fieldset disabled={disabled}><SimulationFields entries={tournament.entries} config={config} onChange={setConfig} />
    <button type="button" onClick={() => onSave(initial.form?.model&&config.mode==='strength'?{...config,form:initial.form}:config)}>保存实力设置</button></fieldset>;
}
