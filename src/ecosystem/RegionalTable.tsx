import {useState} from 'react'
import {points,resolve,nm,type Context} from './results'
import type {System,Node} from './model'
import {seedNames} from './kcc'

type Props={s:System,c:Context}
export function QualifierTable({s,c,n}:Props&{n:Node}){
 const result=resolve(s,n,c)
 const regions=s.nodes.filter(t=>t.region&&n.links.some(l=>l.from===t.id))
 return <>
 <div className="box pad stack"><h2>全球总决赛 · 32 席</h2>
 <div>秋季冠亚军优先直通，积分顺延取两队。其余按秋季赛名次补足八席。</div>
 <small>5–8 号种子各占一档，四组各取两队。瑞士一轮由 3、4 号种子对小组第二、第一。瑞士二轮由 1、2 号种子随机对阵晋级队。八强随机双败。</small></div>
 <div className="box scroll"><table><thead><tr><th>种子</th><th>来源</th><th>入场阶段</th>{regions.map(a=><th key={a.id}>{c.w.regions?.find(r=>r.id===a.region)?.name}</th>)}</tr></thead>
 <tbody>{seedNames.map((label,i)=><tr key={i}><td className="blue">{i+1}</td><td>{label}</td><td>{i<2?'瑞士二轮':i<4?'瑞士一轮':'小组赛'} · {i<4?i%2+1:i-3} 档</td>
 {regions.map(a=>{
 const j=n.links.findIndex(l=>l.regionalSeed===i+1&&l.from===a.id)
 const id=n.freeze?.[result.slots.flat().findIndex(t=>t.j===j)]??result.rows[j]?.[0]?.id
 return <td key={a.id}>{id?nm(c,id):'待定'}</td>
 })}</tr>)}</tbody></table></div>
 {!n.event&&!!result.errors.length&&<small>{result.errors.join(' · ')}</small>}</>
}
export function RegionalTable({s,c,edit}:Props&{edit?:()=>void}){
 const regions=[...new Set(s.nodes.flatMap(t=>t.region?[t.region]:[]))]
 const [selected,choose]=useState(regions[0]),[all,change]=useState(false)
 const world=s.nodes.find(a=>a.seedDraw==='world')
 const stats=points(s,c,all?Infinity:world?.period)
 const roster=new Set(s.nodes.filter(t=>t.region===selected).flatMap(t=>t.freeze??t.links.flatMap(l=>l.teams)))
 const rows=stats.rows.filter(t=>roster.has(t.id))
 const local=s.nodes.filter(t=>!t.region||t.region===selected).sort((a,b)=>a.period-b.period)
 const seeds=new Map<string,number>()
 if(world){
  const r=resolve(s,world,c)
  for(const [i,t] of r.slots.flat().entries())seeds.set(world.freeze?.[i]??t.id,world.links[t.j]!.regionalSeed!)
 }
 return <div className="stack">
 <div className="row"><h2>赛区积分</h2>{regions.map(id=><button key={id} aria-pressed={selected===id} onClick={()=>choose(id)}>{c.w.regions?.find(t=>t.id===id)?.name}</button>)}<button className="push" aria-pressed={all} onClick={()=>change(!all)}>{all?'查看总决赛资格分':'含总决赛 · 年终榜'}</button></div>
 <small>仅计已结算时期。同分从最近一期起依次比名次。秋季赛同名次先比积分，再比国际赛成绩和此前联赛成绩。所有成绩仍相同则按本季固定抽签顺序。</small>
 <div className="box scroll"><table><thead><tr><th>排名</th><th>战队</th>{local.filter(n=>all||n!==world).map(n=><th key={n.id}>{s.periods[n.period]}</th>)}<th>积分</th><th>全球总决赛</th></tr></thead>
 <tbody>{rows.map((r,i)=><tr key={r.id}><td>{i+1}</td><td>{nm(c,r.id)}</td>{local.filter(n=>all||n!==world).map(n=><td key={n.id}>{r.cols[stats.events.indexOf(n)]??'—'}</td>)}<td className="blue"><b>{r.score}</b></td><td className="ok">{seeds.has(r.id)?seeds.get(r.id)+' 号 · '+seedNames[seeds.get(r.id)!-1]:'—'}</td></tr>)}</tbody></table></div>
 <details className="box pad"><summary>各项赛事积分表 · 全球总决赛仅计年终榜</summary>
 <table><thead><tr><th>赛事</th>{Array.from({length:8},(_,i)=><th key={i}>第 {i+1} 名</th>)}</tr></thead><tbody>{local.map(n=><tr key={n.id}><td>{s.periods[n.period]}</td>{Array.from({length:8},(_,i)=><td key={i}>{n.scale[i]??'—'}</td>)}</tr>)}</tbody></table>
 {edit&&<button onClick={edit}>编辑积分规则</button>}</details></div>
}