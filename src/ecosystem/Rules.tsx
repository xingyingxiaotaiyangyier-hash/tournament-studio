import {useState} from 'react'
import {Modal} from '../components/Modal'
import {capacities,pendingStage,types,policies,link,validateSystem,type Link,type System,type Node} from './model'
import {nm,resolve,eventOf,type Context} from './results'
import {labels} from '../flow/plan'
import {I} from './icons'

export function Pick({c,value,set}:{c:Context,value:string[],set:(v:string[])=>void}){
 const [q,filter]=useState(''),[region,choose]=useState('')
 const teams=c.w.participants.filter(t=>(!region||t.regionId===region)&&t.name.toLowerCase().includes(q.trim().toLowerCase()))
 return <div className="stack"><div className="split"><input placeholder="搜索队伍" aria-label="搜索队伍" value={q} onChange={e=>filter(e.target.value)}/><select aria-label="赛区" value={region} onChange={e=>choose(e.target.value)}><option value="">全部赛区</option>{c.w.regions?.filter(r=>!r.archivedAt).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
 <div className="row"><b>已选 {value.length} 队</b><button onClick={()=>set([...new Set([...value,...teams.map(t=>t.id)])])}>全选当前</button><button onClick={()=>set([])}>清空</button></div>
 <div className="picklist">{teams.map(t=><button key={t.id} aria-pressed={value.includes(t.id)} onClick={()=>set(value.includes(t.id)?value.filter(p=>p!==t.id):[...value,t.id])}>{value.includes(t.id)?'✓ ':''}{t.name}</button>)}</div></div>
}
export function Rules({s,c,n,index,save,close,closed,stageIndex}:{stageIndex?:number;closed:boolean,s:System,c:Context,n:Node,index:number,save:(n:Node)=>void,close:()=>void}){
 const choices=s.nodes.filter(t=>t.period<n.period)
 const current=n.links[index],plan=n.plan!,caps=capacities(plan)
 const boundary=pendingStage(n)
 const [l,set]=useState<Link>(()=>current??{...link(boundary>=0?'team':choices.length?'rank':'team',1,boundary>=0?'':choices[0]?.id),at:stageIndex??Math.max(0,boundary)})
 const patch=(p:Partial<Link>)=>set({...l,...p})
 const links=[...n.links];links[index]=l
 const target={...n,links,...(current?.kind==='rank'&&current.at===0&&l.n!==current.n?{dynamic:false}:{})},origin=s.nodes.find(o=>o.id===l.from)
 const events=origin?eventOf(origin,c)?.results??[]:[]
 const match=l.kind==='winner'||l.kind==='loser'
 const source=['rank','group','output','winner','loser','previous'].includes(l.kind)
 const stage=l.kind==='group'||l.kind==='output'
 const rows=l.kind==='previous'?s.nodes:choices
 const occupied=links.filter(a=>a.at===l.at).reduce((a,b)=>a+b.n,0)
 const first=plan.stages[0]!,k=['group','gsl'].includes(first.kind)?Math.floor(caps[0]!/first.groups):2
 let error='',preview:ReturnType<typeof resolve>['rows'][number]=[]
 try{
  validateSystem({...s,nodes:s.nodes.map(o=>o===n?target:o)})
  if(match&&!l.match.trim())throw Error('请输入比赛编号')
  if(l.kind==='rank'&&origin&&l.start+l.n-1>(origin.plan?.size??eventOf(origin,c)?.teams.length??64))throw Error('名次范围超过来源赛事队数')
  if(l.pot&&links.filter(a=>a.pot===l.pot).reduce((v,a)=>v+a.n,0)>Math.ceil(caps[0]!/k))throw Error('该档位已满')
  preview=resolve(s,target,c).rows[index]!
 }catch(e){error=(e as Error).message}
 const frozen=closed||!!n.event&&(boundary<0||!!current&&current.at<boundary)
 return <Modal title={current?'晋级规则 · '+n.name:'建立赛事关联'} className="dialog" onCancel={close}>
 <div className="form">
 <div className="row small"><I k="link"/>{n.name} <I k="right"/>{s.periods[n.period]}　{frozen?'名单已冻结':''}</div>
 <fieldset className="stack" style={{border:0,padding:0,margin:0}} disabled={frozen}>
 <div className="split"><label>资格来源<select value={l.kind} onChange={e=>{
 const kind=e.target.value as Link['kind'];set({...link(kind,1,kind==='previous'?s.nodes[0]?.id:['rank','group','output','winner','loser'].includes(kind)?choices[0]?.id:''),at:l.at})
 }}>{Object.entries(types).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
 <label>进入阶段<select value={l.at} onChange={e=>patch({at:+e.target.value,pot:0})}>{plan.stages.map((st,i)=>caps[i]&&(i>=boundary||frozen)?<option key={i} value={i}>{i+1} · {labels[st.kind]} · {caps[i]} 席</option>:null)}</select></label></div>
 {source&&<label>来源赛事<select value={l.from} onChange={e=>patch({from:e.target.value,stage:0,match:''})}><option value="">请选择来源赛事</option>{rows.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
 {stage&&<label>来源阶段<select value={l.stage} onChange={e=>patch({stage:+e.target.value})}>{(origin?.plan?.stages??[{kind:'group' as const}]).map((a,i)=><option key={i} value={i}>{i+1} · {labels[a.kind]}</option>)}</select></label>}
 {match&&<label>比赛编号<input list="tsmatches" value={l.match} onChange={e=>patch({match:e.target.value})} placeholder="如 GF、W1，或从已完成比赛中选取"/><datalist id="tsmatches">{events.map((a,i)=><option key={i} value={a.stage+'|'+a.match}>{a.match} · {nm(c,a.a)} vs {nm(c,a.b)}</option>)}</datalist></label>}
 {l.kind==='team'?<Pick c={c} value={l.teams} set={teams=>patch({teams,n:teams.length||1})}/>:!match&&<div className="split">
 {l.kind!=='output'&&<label>{l.kind==='group'?'各组第几名':'从第几名开始'}<input type="number" min="1" value={l.start||''} onChange={e=>patch({start:+e.target.value})}/></label>}
 <label>晋级席位<input type="number" min="1" max={caps[l.at]} value={l.n||''} onChange={e=>patch({n:+e.target.value})}/></label></div>}
 <details><summary>高级选项 · 递补、档位与优先级</summary><div className="split"><label>重复晋级时<select value={l.policy} onChange={e=>patch({policy:e.target.value as Link['policy'],alt:''})}>{Object.entries(policies).filter(([k])=>l.kind!=='team'||k!=='manual').map(([k,t])=><option key={k} value={k}>{t}</option>)}</select></label>
 <label>抽签档位<select value={l.pot} disabled={!!l.at} onChange={e=>patch({pot:+e.target.value})}><option value="0">跟随赛制</option>{Array.from({length:k},(_,i)=><option key={i} value={i+1}>第 {i+1} 档</option>)}</select></label></div>
 {l.policy==='other'&&<label>递补来源<select value={l.alt} onChange={e=>patch({alt:e.target.value})}><option value="">请选择</option>{choices.map(a=><option value={a.id} key={a.id}>{a.name}</option>)}</select></label>}
 {l.policy==='manual'&&<Pick c={c} value={l.teams} set={teams=>patch({teams})}/>}
 <details><summary>资格优先级 · {l.priority}（数字小的优先）</summary><input type="number" min="0" aria-label="优先级" value={l.priority} onChange={e=>patch({priority:+e.target.value})}/></details>
 </details></fieldset>
 <div className="preview" aria-live="polite"><div className="row spread"><b>席位预览</b><span className="dim">当前阶段已分配 {occupied} / {caps[l.at]}</span></div>
 {error?<div className="err">{error}</div>:<div className="row">{preview.map((a,i)=><span key={i} className={'tag '+(a.reason==='已确定'?'blue':'warn')}>{a.id?nm(c,a.id):''} {a.reason==='已确定'?'':a.reason}</span>)}</div>}</div>
 <div className="foot row">{!frozen&&current&&<button className="plain danger" onClick={()=>save({...n,links:n.links.filter((_,i)=>i!==index)})}>解除关联</button>}
 <button className="push" onClick={close}>{frozen?'关闭':'取消'}</button>{!frozen&&<button className="main" disabled={!!error} onClick={()=>save(target)}>保存规则</button>}</div>
 </div></Modal>
}
