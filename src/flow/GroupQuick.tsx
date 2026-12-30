import {useEffect,useMemo,useState,useRef,type ReactNode} from 'react'
import {StageShell} from '../components/stage/StagePanel'
import type {Match,Tournament} from '../domain/models'
import type {ComposedEvent,ComposedStep,ComposedView} from '../composed/model'
import type {FlowEvent,QuickAction} from './plan'
import {rememberFlow,type FlowView} from './engine'
import {groupTotals} from '../groupStage/engine'
import {qualification} from '../composed/qualification'
import {choices,quickPlan} from './quick'
import './quick.css'

type Input={
 t:Tournament;view:ComposedView;stage:number;part:number;event:FlowEvent|ComposedEvent;
 disabled:boolean;groupId:string;pick:(g:string,id:string)=>void;detail:ReactNode;
 save:(result:FlowEvent|ComposedStep[])=>Promise<boolean>;report:(message:string)=>void;
 onRunning:(value:boolean)=>void
}
const groupOf=(m:Match)=>m.roundId.split(':round:')[0]!
const info=(m:Match)=>m.roundId.replace(':round:','组 · R')
const rnd=()=>crypto.getRandomValues(new Uint32Array(1))[0]!
function FastIcon(){return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M3 5v14l9-7zM12 5v14l9-7z"/></svg>}
export function GroupQuick({t,view,stage,part,event,disabled,groupId,pick,detail,save,report,onRunning}:Input){
 const group=part?view.tiebreaks[part-1]!:view.group
 const active=group.groups.find(g=>g.id===groupId)??group.groups[0]!
 const [mode,setMode]=useState(0),[selected,set]=useState<string[]>([]),[expanded,expand]=useState(false)
 const [round,filter]=useState(''),[last,recap]=useState<string[]>([])
 const [job,progress]=useState<{count:number,paused:boolean,ending?:boolean}>()
 const worker=useRef<Worker|null>(null)
 useEffect(()=>()=>{worker.current?.terminate();onRunning(false)},[onRunning])
 const {live,picks,todo,target}=useMemo(()=>quickPlan(t,selected,mode),[t,selected,mode])
 const busy=disabled||!!job
 const pool=live.filter(m=>groupOf(m)===active.id),all=pool.length>0&&pool.every(m=>selected.includes(m.id))
 const total=t.matches.filter(m=>m.status==='completed').length
 const current=t.matches.filter(m=>groupOf(m)===active.id)
 const rounds=t.template.stages.find(st=>st.id===active.id)!.rounds
 const ranks=useMemo(()=>qualification(view),[view]),stats=useMemo(()=>groupTotals(group),[group])
 const order=part||ranks.error?active.entryIds:ranks.rows.filter(r=>r.groupId===active.id).map(r=>r.entryId)
 const teams=new Map(t.entries.map(e=>[e.id,e]))
 const name=(id:string|null)=>teams.get(id??'')?.displayName??'待定'
 function team(id:string|null){
  const e=teams.get(id??'')
  return <span className="q-team">{e?.avatarUrl?<img alt="" src={e.avatarUrl}/>:e&&<i style={{color:['#ff8692','#fac972','#57d8d7','#c6a5ff','#80b8ff','#67dfb1'][e.seed%6]}}>{e.displayName.slice(0,1)}</i>}<b>{name(id)}</b></span>
 }
 const jump=(m:Match)=>{filter('');pick(groupOf(m),m.id)}
 const change=(ids:string[],g=active.id)=>{set(ids);pick(g,'');if(g!==active.id)filter('')}
 const add=(ms:Match[],g=active.id)=>change([...new Set([...picks.map(m=>m.id),...ms.map(m=>m.id)])],g)
 const remove=(ms:Match[])=>change(picks.filter(m=>!ms.includes(m)).map(m=>m.id))
 const duel=(m:Match)=>m.entryIds.map(name).join(' vs ')
 const n=picks.length,k=todo.length
 const completedSet=new Set(last)
 const left=new Set(live.flatMap(m=>m.entryIds))
 const partial=t.matches.filter(m=>m.result&&m.status!=='completed').length
 const acts=['模拟所选 '+k+' 场',k?'快进 '+k+' 场后停下':'直接进入所选对决',k?'模拟其余 '+k+' 场':'其余对决已处理']
 const hints=['只结算勾选的 '+n+' 场，其他场次不动。','按赛程顺序快进 '+k+' 场，停在 '+(picks[0]?duel(picks[0]):'')+' 开赛前。','保留勾选的 '+n+' 场，模拟全部小组中未选的 '+k+' 场。']
 function control(cmd:'pause'|'resume'|'stop'){
  if(!job)return
  worker.current?.postMessage({cmd})
  progress({...job,paused:cmd==='pause',ending:cmd==='stop'})
 }
 function run(){
  if(!n||busy||worker.current)return
  if(!k){if(target)jump(picks[0]!);return}
  if(event.kind==='composed-event'&&k>200){report('旧版小组赛每批最多 200 场，请分批勾选。');return}
  const action:QuickAction={type:'quick',stage,part,ids:todo.map(m=>m.id),at:new Date().toISOString(),seed:rnd()}
  const end=()=>{worker.current?.terminate();worker.current=null;progress(undefined);onRunning(false)}
  try{
   report('');onRunning(true);progress({count:0,paused:false})
   const w=worker.current=new Worker(new URL('./quick.worker.ts',import.meta.url),{type:'module'})
   w.onerror=()=>{end();report('快速模拟失败，本批次未写入。')}
   w.onmessage=async({data}:{data:{error?:string;cancel?:boolean;progress?:number;count:number;next?:FlowEvent;view?:FlowView;steps?:ComposedStep[]}})=>{
    if(data.progress!==undefined){progress(j=>j&&({...j,count:data.progress!}));return}
    try{
     if(data.cancel)return
     if(data.error)throw Error(data.error)
     progress({count:data.count,paused:false,ending:true})
     if(data.next&&data.view)rememberFlow(data.next,data.view)
     if(await save(data.next??data.steps!)){
      const done=todo.slice(0,data.count)
      set(picks.filter(m=>!done.includes(m)).map(m=>m.id))
      recap(done.map(m=>m.id))
      if(target&&data.count===k)jump(picks[0]!)
      else if(mode===2&&picks.length){filter('');pick(groupOf(picks[0]!),'')}
      else if(done.length){filter('');pick(groupOf(done[0]!),'')}
     }
    }catch(e){report((e as Error).message)}finally{end()}
   }
   w.postMessage({event,action})
  }catch(e){end();report((e as Error).message)}
 }
 const lastRows=t.matches.filter(m=>completedSet.has(m.id)&&m.status==='completed')
 const chosen=picks.length?picks:lastRows
 const main=<section className="q-box">
  <div className="q-head"><strong>{active.id} 组赛程</strong><small>{group.format==='gsl'?'GSL':group.format==='double'?'双循环':'单循环'} · {group.scoring.mode==='bo'?'BO'+group.scoring.bestOf:''} · {current.filter(m=>m.status==='completed').length} / {current.length} 场完成</small></div>
  <div className="q-groups">{group.groups.map(g=><button key={g.id} disabled={!!job} aria-pressed={g===active} onClick={()=>{filter('');pick(g.id,'')}}>{g.id}组{picks.some(m=>groupOf(m)===g.id)&&<i/>}</button>)}</div>
  <div className="q-tools"><select aria-label="按队伍加选" disabled={busy} value="" onChange={e=>{const id=e.target.value;const ms=live.filter(m=>m.entryIds.includes(id));if(ms.length)add(ms,groupOf(ms[0]!))}}>
   <option value="" disabled>按队伍加选</option>{group.groups.map(g=><optgroup key={g.id} label={g.id+' 组'}>{g.entryIds.map(id=><option key={id} value={id} disabled={!left.has(id)}>{name(id)}</option>)}</optgroup>)}</select>
   <button disabled={!pool.length||busy} onClick={()=>all?remove(pool):add(pool)}>{all?'取消本组':'全选本组'}</button>
   <select aria-label="查看比赛轮次" value={round} onChange={e=>filter(e.target.value)}><option value="">全部轮次</option>{rounds.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>
   <small>本组选中 {picks.filter(m=>pool.includes(m)).length} 场 · 可跨组</small>
  </div>
  {rounds.filter(r=>!round||round===r.id).map(r=>{
   const ms=current.filter(m=>m.roundId===r.id)
   return <div key={r.id}><div className="q-round"><b>{r.name}</b><small>{ms.filter(m=>m.status==='completed').length} / {ms.length} 完成</small></div>
    {ms.map(m=>{
     const checked=picks.includes(m),done=m.status==='completed',d=m.result?.decision
     const text=done?'详情':m.status==='blocked'?'待定':m.result?'继续':'单场'
     return <div className={'q-match'+(checked?' chosen':'')} key={m.id}>
      <label>{live.includes(m)?<input type="checkbox" checked={checked} disabled={busy} aria-label={'选择 '+m.id+' '+duel(m)} onChange={()=>checked?remove([m]):add([m])}/>:done?'✓':m.result?'Ⅱ':'—'}</label>
      <button disabled={!!job||m.status==='blocked'} onClick={()=>jump(m)} aria-label={m.id+' '+duel(m)+' '+text}>
       {team(m.entryIds[0])}{m.result?<strong>{['left','right'].map((side,i)=><span key={side}>{i?' : ':''}<b className={d?.status==='decided'&&d.winnerEntryId===m.entryIds[i]?'won':''}>{String(m.result!.payload[side])}</b></span>)}</strong>:<small>VS</small>}{team(m.entryIds[1])}
       <span className="q-open">{text} ›</span>
      </button>
     </div>
    })}
   </div>
  })}
  <div className="q-tools">全部小组<progress value={total} max={t.matches.length}/>{total} / {t.matches.length} 场</div>
 </section>
 const side=<div className="q-stack">
  {!detail&&<section className="q-box"><div className="q-head"><strong>{active.id} 组排名</strong>{!part&&view.rules.perGroup[active.id]!==undefined&&<small className="won">前 {view.rules.perGroup[active.id]} 名晋级</small>}</div>
   <table><thead><tr><th>名次</th><th>队伍</th><th>胜负</th><th>小局</th><th>净胜</th></tr></thead>
   <tbody>{order.map(id=>{const row=stats.find(x=>x.entryId===id)!,rank=!part?ranks.rows.find(x=>x.entryId===id):null
    return <tr key={id}><td className={rank?.qualifies?'won':''}>{rank?.rank??'—'}{total>0&&rank?.tied?'=':''}</td><td>{team(id)}</td><td>{row.wins} – {row.losses}</td><td>{row.scored} : {row.conceded}</td><td className={row.difference>0?'won':''}>{row.difference>0?'+':''}{row.difference}</td></tr>
   })}</tbody></table>
  </section>}
  {detail||<section className="q-box q-fast">
   <div className="q-head"><strong><FastIcon/>快速模拟 <small>已选 {n} 场</small></strong><button disabled={busy||!n} onClick={()=>change([])}>清空</button></div>
   <div className="q-body">{job?<><b role="status">{job.ending?'正在结算':job.paused?'已暂停':'模拟中'} · {job.count} / {k} 场</b>
    <progress value={job.count} max={k}/><div className="q-mode"><button disabled={job.ending} onClick={()=>control(job.paused?'resume':'pause')}>{job.paused?'继续模拟':'暂停模拟'}</button><button disabled={job.ending} onClick={()=>control('stop')}>结束并保留进度</button></div></>:<>
    <div className="q-mode">{choices.map((v,i)=><button key={i} disabled={busy} aria-pressed={mode===i} onClick={()=>setMode(i)}>{v}</button>)}</div>
    {!n&&!!lastRows.length&&<small>上次模拟 · {lastRows.length} 场</small>}
    {!chosen.length&&<small>{live.length?'勾选对决，或按队伍加选。':'当前无可批量模拟的对决。'}</small>}
    {chosen.slice(0,expanded?chosen.length:3).map(m=><div key={m.id} className="q-item"><button onClick={()=>jump(m)}><small>{info(m)}</small>{m.result?name(m.entryIds[0])+' '+m.result.payload.left+' : '+m.result.payload.right+' '+name(m.entryIds[1]):duel(m)}</button>
     {!!n&&<button aria-label={'移除 '+duel(m)} onClick={()=>remove([m])}>×</button>}</div>)}
    {chosen.length>3&&<button onClick={()=>expand(!expanded)}>{expanded?'收起':'查看全部 '+chosen.length+' 场'}</button>}
    <div className="q-note" aria-live="polite">{n?hints[mode]:'仅模拟已确定对阵且尚未开赛的场次。'}{partial?' 跳过进行中的 '+partial+' 场。':''}</div>
    <button className="primary-button" disabled={busy||!n||(!k&&mode!==1)} onClick={run}><FastIcon/>{n?acts[mode]:'请选择对决'}</button>
   </>}</div>
  </section>}
 </div>
 return <div className="ts-quick"><StageShell main={main} side={side}/></div>
}
