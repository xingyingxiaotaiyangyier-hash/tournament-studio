import {useState} from 'react'
import {labels} from '../flow/plan'
import {weights} from '../circuit/league'
import {source,desc} from './Graph'
import {Rules,Pick} from './Rules'
import {link,capacities,type System,type Node} from './model'
import type {Context} from './results'

type Props={tab:number;s:System;c:Context;n:Node;change:(n:Node)=>void}
export function Participants({tab,s,c,n,change}:Props){
 const [manual,mode]=useState(!n.links.some(l=>l.kind!=='team'))
 const [edit,select]=useState<{index:number;at:number}>()
 const [at,stage]=useState(0)
 const caps=capacities(n.plan!)
 const target=caps[at]?at:0
 const assigned=(i:number)=>n.links.filter(l=>l.at===i).reduce((v,l)=>v+l.n,0)
 const missing=n.links.some(l=>!caps[l.at])
 const curr=n.links.flatMap(l=>l.kind==='team'&&l.at===target?l.teams:[])
 const rest=n.links.filter(l=>l.kind!=='team'||l.at!==target)
 const room=caps[target]!-assigned(target)+curr.length
 const other=new Set(rest.flatMap(l=>l.kind==='team'?l.teams:[]))
 const summary=<div className="stack">{caps.map((count,i)=>count?<section key={i} className="box">
  <div className="row bar"><h3>第 {i+1} 阶段 · {labels[n.plan!.stages[i]!.kind]}</h3>
  <span className={assigned(i)===count?'ok':'warn'}>{assigned(i)} / {count} 席</span>
  {tab===1&&!manual&&<button className="push" disabled={assigned(i)>=count} onClick={()=>select({at:i,index:n.links.length})}>＋ 添加队伍来源</button>}</div>
  {n.links.map((l,j)=>l.at===i&&<div key={j} className="listrow"><b className="grow">{l.kind==='team'?l.teams.map(id=>c.w.participants.find(p=>p.id===id)?.name??'队伍缺失').join('、'):source(s,l)}</b><span>{desc(l)}</span>
   {tab===1&&<><button onClick={()=>select({at:i,index:j})}>编辑</button><button onClick={()=>change({...n,links:n.links.filter((_,k)=>j!==k)})}>移除</button></>}</div>)}
 </section>:null)}</div>
 return <section className="ts-eco"><div className="stack box pad">
 {tab===1?<><div className="row"><h2>参赛队伍</h2><button aria-pressed={manual} onClick={()=>mode(true)}>手动选择</button><button aria-pressed={!manual} onClick={()=>mode(false)}>自动晋级</button><small>两种来源可混用，未满的席位可稍后补齐。</small></div>
 {missing&&<div className="alert">赛制已变化。<button onClick={()=>change({...n,links:n.links.filter(l=>caps[l.at])})}>移除无效阶段的来源</button></div>}
 {manual&&<><div className="row"><select aria-label="直邀阶段" value={target} onChange={e=>stage(+e.target.value)}>{caps.map((count,i)=>count?<option key={i} value={i}>第 {i+1} 阶段 · 可指定 {count} 队</option>:null)}</select><span>已选 {curr.length} / {room}</span></div>
 <Pick c={c} value={curr} set={ids=>{
  const teams=ids.filter(t=>!other.has(t)).slice(0,Math.max(0,room))
  change({...n,links:teams.length?[...rest,{...link('team',teams.length,'',teams),at:target}]:rest})
 }}/></>}
 {summary}
 {edit&&<Rules key={edit.index} s={{...s,nodes:[...s.nodes.filter(a=>a.id!==n.id),n]}} n={n} c={c} closed={false} index={edit.index} stageIndex={edit.at} close={()=>select(undefined)} save={v=>{change(v);select(undefined)}}/>}
 </>:tab===3?<><h2>模拟设置</h2><p>自动载入本系列的赛前实力。同一时期共用开赛前的结算分。</p>
 <div className="split"><label>所属时期<select value={n.period} onChange={e=>change({...n,period:+e.target.value})}>{s.periods.map((v,i)=><option key={i} value={i}>{v}</option>)}</select></label>
 <label>赛事级别<select value={n.level} onChange={e=>change({...n,level:e.target.value as Node['level']})}>{Object.keys(weights).map(v=><option key={v}>{v}</option>)}</select></label></div>
 {caps.slice(1).some(Boolean)&&<label className="row"><input type="checkbox" checked={!!n.late} onChange={e=>change({...n,late:e.target.checked})}/>直邀待定时允许先开赛</label>}</>:<><h2>{s.periods[n.period]} · {n.level} 级 · {n.plan!.size} 队</h2>{summary}<small>保存后自动加入赛程，开赛时确认名单并锁定实力。</small></>}
 </div></section>
}
