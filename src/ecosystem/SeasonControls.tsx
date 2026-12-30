import {useState} from 'react'
import {allocate,capacities,pendingStage,systemPool,type Node,type System} from './model'
import {resolve,type Context} from './results'
import {source} from './Graph'
import {labels} from '../flow/plan'
import {Badge} from './icons'

type Props={s:System;n:Node;c:Context;closed:boolean;save:(v:Node)=>void;fill:()=>void;add:()=>void;launch:()=>void}
export function SeatControls({s,n,c,closed,save,fill,add,launch}:Props){
 const [edit,set]=useState<Node>()
 const v=edit??n,auto=allocate(s,v),caps=capacities(v.plan!)
 const r=resolve(s,v,c),boundary=pendingStage(n),manual=!v.dynamic
 const total=v.links.filter(l=>!l.at).reduce((k,l)=>k+l.n,0),limit=caps[0]!
 const show=auto.list.length>=2&&!n.event
 const late=caps.slice(1).some(Boolean)&&(!n.event||boundary>=0)
 if(!show&&!late)return null
 const adjust=(i:number,d:number)=>set({...v,links:v.links.map((l,j)=>i===j?{...l,n:l.n+d}:l)})
 return <div className="grid2 season-controls">
  {show&&<section className="box">
   <div className="row bar spread"><h3>跨赛区名额</h3><b className={total===limit?'ok':'warn'}>首阶段 {total} / {limit} 席</b></div>
   <div className="pad stack">
    <div className="row"><button disabled={closed||!!auto.error} aria-pressed={!manual} onClick={()=>set({...n,dynamic:true,links:allocate(s,n).links})}>按上季排名分配</button>
    <button disabled={closed} aria-pressed={manual} onClick={()=>set({...v,dynamic:false})}>手动调整</button></div>
    {auto.list.map(({i,rank,capacity},j)=>{
     const l=v.links[i]!,title=source(s,l)
     return <div className="row divtop" key={i}><Badge index={j}/><b className="grow">{title}</b><small>{Number.isFinite(rank)?'上届第 '+(rank+1)+' 名':'暂无上届成绩'}</small>
      <button disabled={!manual||closed||l.n<=1} aria-label={'减少'+title+'名额'} onClick={()=>adjust(i,-1)}>−</button><b>{l.n}</b>
      <button disabled={!manual||closed||l.n>=capacity} aria-label={'增加'+title+'名额'} onClick={()=>adjust(i,1)}>＋</button></div>
    })}
    <small>{manual?'仅调整首阶段的前 N 名晋级来源，其他席位不变。':'按各赛区队伍在上届目标赛事的最好名次分配，缺少成绩时沿用来源顺序。复制赛年时重新分配。'}</small>
    {edit&&<div className="row">{total!==limit&&<span className="warn">{total>limit?'超出':'还差'} {Math.abs(total-limit)} 席</span>}
    <button className="push" onClick={()=>set(undefined)}>取消调整</button><button className="main" disabled={total!==limit||closed} onClick={()=>{save(v);set(undefined)}}>保存名额</button></div>}
   </div>
  </section>}
  <section className="box"><div className="bar"><h3>开赛检查 · {n.name}</h3></div><div className="pad stack">
   {caps.map((k,i)=>{
    const count=r.slots[i]!.filter(t=>t.id).length
    return k?<div key={i}><div className="row spread"><b>{i+1}　{labels[v.plan!.stages[i]!.kind]}</b><b className={count===k?'ok':'warn'}>{count} / {k} {i?'直邀':'首发'}</b></div>
     <div className="seatbar">{Array.from({length:k},(_,j)=><i key={j} style={j<count?{background:'var(--blue)'}:{}}/>)}</div></div>:null
   })}
   {late&&<label className="row"><input type="checkbox" checked={!!v.late} disabled={closed||!!n.event||!!edit} onChange={e=>save({...n,late:e.target.checked})}/>允许后续直邀待定时先开赛</label>}
   <div className={r.conflict?'err':r.ready?'ok':'warn'}>{r.conflict?'席位冲突，请更换重复或缺失的队伍。':r.partial?'首批名单可确认，后续阶段将等待补位。':r.ready?'席位检查通过，无重复队伍。':r.errors.join(' · ')}</div>
   {!closed&&!edit&&(boundary>=0?<div className="row"><button onClick={add}>调整直邀来源</button><button className="main" disabled={!r.ready} onClick={fill}>确认补齐直邀</button></div>:<button className="main" disabled={!r.ready} onClick={launch}>{r.partial?'先启动已就绪阶段':'确认名单'}</button>)}
  </div></section>
 </div>
}
export function PeakSettings({s,c,closed,save}:{s:System;c:Context;closed:boolean;save:(v:System)=>void}){
 const y=c.league.seasons.find(y=>y.id===s.season)!
 const frozen=!!(closed||y.items.length||s.nodes.some(t=>t.event))
 const n=s.pool?systemPool(s).filter(id=>Object.hasOwn(y.g2?.teams??{},id)).length:Object.keys(y.g2?.teams??{}).length
 return <section className="box pad stack"><div className="row spread"><h2>G2+ 年度巅峰</h2><small>{frozen?'本赛年已冻结，调整将在复制至下一赛年时生效':'首次开赛前可调整'}</small></div>
 <div className="row"><button aria-pressed={!!s.pool} disabled={closed} onClick={()=>save({...s,pool:true})}>仅本体系</button><button aria-pressed={!s.pool} disabled={closed} onClick={()=>save({...s,pool:false})}>全部队伍库</button></div>
 <div className="row spread"><span>按基础实力选取 · {n} 队中前 {Math.min(16,n)} 队</span><b>每年 79% · 至多 1 队</b></div>
 <small>本体系按已指定的参赛队伍去重。共用系列赛时，整个赛年共用一次年度抽取。积分与战绩不改变基础实力。</small></section>
}
