import {useRef,useState} from 'react'
import {I,Badge,Trophy} from './icons'
import {types,type Node,type System,type Link} from './model'
import {eventOf,nm,resolve,type Context} from './results'
import {labels} from '../flow/plan'

export function desc(l:Link){
 if(l.regionalSeed)return '本区 '+l.regionalSeed+' 号种子'
 if(l.kind==='team'||l.kind==='output')return l.n+' 席'
 if(l.kind==='winner'||l.kind==='loser')return l.kind==='winner'?'胜者':'败者'
 if(l.kind==='group')return '各组第 '+l.start
 return l.n===1?'第 '+l.start+' 名':l.start===1?'前 '+l.n+' 名':l.start+'–'+(l.start+l.n-1)+' 名'
}
export function source(s:System,l:Link){
 const from=s.nodes.find(t=>t.id===l.from)
 if(l.kind==='previous')return '上届 · '+from?.name
 return from?.name??types[l.kind]
}
export function icon(s:System,l:Link,j:number){
 const title=source(s,l)
 if(l.kind==='points'||l.kind==='series')return 4
 if(l.kind==='team')return 7
 if(l.kind==='previous')return 6
 if(title.includes('外卡'))return 5
 return j%4
}
export function Graph({s,c,n,edit,show,run,change,add}:{s:System,c:Context,n:Node,edit:(j:number)=>void,show:()=>void,run:(a:Node)=>void,change:(id:string)=>void,add:()=>void}){
 const [z,set]=useState({x:0,y:0,k:1}),drag=useRef<{x:number,y:number}|null>(null)
 const r=resolve(s,n,c),f=eventOf(n,c)
 const count=n.links.length,h=Math.max(458,count*81+20),max=n.plan!.size
 const entrants=f?f.teams.map(t=>t.name):r.ids.map(id=>id?nm(c,id):'')
 const ready=entrants.filter(Boolean).length
 const pos=(j:number)=>10+(h-20)*(j+.5)/count
 const live=(j:number)=>r.rows[j]!.every(t=>t.id)
 const changed=n.freeze&&n.freeze.join()!==r.ids.slice(0,n.freeze.length).join()
 const options=s.nodes.filter(a=>a.plan)
 return <div className="stack">
 {changed&&<div className="alert">上游资格发生变化。当前名单已冻结，比赛和比分保持原样。<button onClick={show}>核对差异</button></div>}
 <section className="box">
 <div className="bar row spread"><div className="row">
 <button onClick={add}><I k="link"/>建立关联</button>
 <button onClick={()=>edit(Math.max(0,n.links.findIndex(l=>l.kind==='points')))}><I k="settings"/>晋级规则</button>
 {options.length>1&&<select aria-label="目标赛事" value={n.id} onChange={e=>change(e.target.value)}>{options.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>}
 </div>
 <div className="row zoomTools"><div className="group"><button className="plain" aria-label="缩小" onClick={()=>set({...z,k:Math.max(.5,z.k-.1)})}><I k="minus"/></button><span>{Math.round(z.k*100)}%</span><button className="plain" aria-label="放大" onClick={()=>set({...z,k:Math.min(2,z.k+.1)})}><I k="plus"/></button></div><button className="plain" onClick={()=>set({x:0,y:0,k:1})}><I k="fit"/>适配窗口</button></div>
 </div>
 <div className="map" style={{height:h}} onPointerDown={e=>{if((e.target as HTMLElement).closest('button,.final'))return;drag.current={x:e.clientX-z.x,y:e.clientY-z.y};e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={e=>{if(drag.current)set({...z,x:e.clientX-drag.current.x,y:e.clientY-drag.current.y})}} onLostPointerCapture={()=>drag.current=null}>
 <div className="plane" style={{transform:'translate('+z.x+'px,'+z.y+'px) scale('+z.k+')'}}>
 <svg viewBox={'0 0 100 '+h} preserveAspectRatio="none" aria-hidden="true">{n.links.map((_,j)=>{
  const sy=pos(j),ty=h/2+((j+.5)/count-.5)*Math.min(206,40*count)
  return <path key={j} d={'M 34 '+sy+' H 49 C 55 '+sy+' 53 '+ty+' 57.8 '+ty+' H 61'} fill="none" stroke={live(j)?'var(--wire)':'var(--soft)'} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeDasharray={live(j)?undefined:'5 4'}/>
 })}</svg>
 {n.links.map((l,j)=>{
  const from=s.nodes.find(t=>t.id===l.from),ev=from&&eventOf(from,c),title=source(s,l),done=live(j)
  return <div className="pair" key={j}><button className="node" style={{top:pos(j)}} title={title} onClick={()=>edit(j)}>
  <Badge index={icon(s,l,j)}/><span className="desc"><b>{title}</b><small><span className={l.kind==='points'?'warn':done?'ok':ev?'blue':'dim'}>{l.kind==='points'?'积分直邀':done?(from?'已完成':'已指定'):ev?.done?'需处理':ev?'进行中':'待确定'}</span><span>{l.n} 席{l.at?' · 阶段 '+(l.at+1):done?'确定':''}</span></small></span><span className="port"/></button>
  <button className={'edge '+(done?'':'wait')} style={{top:pos(j)}} onClick={()=>edit(j)}>{desc(l)}<I k="edit"/></button></div>
 })}
 {!count&&<button className="node" style={{top:'50%'}} onClick={add}><I k="plus"/>添加资格来源</button>}
 <div className="final"><div className="banner"><Trophy/><div className="eyebrow">TOURNAMENT STUDIO</div><h2>{n.name}</h2><small>{max} 队 · {n.plan!.stages.map(a=>labels[a.kind]).join(' → ')}</small></div>
 <div className="pad"><div className="row spread"><b>{f?'参赛名单':'参赛席位'}</b><span className="dim"><b className="blue">{ready}</b> / {max} 已确定</span></div>
 <div className="seatbar">{Array.from({length:max},(_,i)=><i key={i} style={i<ready?{background:'var(--blue)'}:{}}/>)}</div>
 <div className="chips">{Array.from({length:max},(_,j)=><span title={entrants[j]} key={j} className={entrants[j]?'':'empty'}>{entrants[j]||'—'}</span>)}</div>
 <button onClick={show}>查看资格名单 <I k="arrow"/></button>
 {(f||r.ready)&&<button onClick={()=>run(n)}>{f?'打开赛事':'确认名单并创建'}</button>}</div></div>
 </div></div>
 <div className="row legend"><span><i/>已确定</span><span><i className="dash"/>待确定</span><span className="push">{n.links.length} 条关联 · {r.ids.length} / {max} 席已分配</span></div>
 </section></div>
}
