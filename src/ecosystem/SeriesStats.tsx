import {useMemo,useState} from 'react'
import {halfOptions,initial,standings,type Fact,type League} from '../circuit/league'
import {YearPanel} from '../circuit/G2Panel'
import {Modal} from '../components/Modal'
import {uid,type System} from './model'
import {periodsOf} from '../circuit/periods'
import {ranking,type Context} from './results'
import './series.css'

type Base={s:System;c:Context}
const signed=(v:number)=>(v>0?'+':'')+v.toFixed(1)
export function SeriesSettings({c,save}:Base&{save:(v:League)=>Promise<boolean>}){
 const l=c.league,y=l.seasons.at(-1)!,entry=[...l.seasons].reverse().find(a=>a.opening)
 const [half,setHalf]=useState(l.half),[manual,only]=useState(l.manual)
 const [mode,natural]=useState(y.mode),[q,find]=useState(''),[msg,tell]=useState('')
 const [values,set]=useState(entry?.opening??l.initial)
 const [recalc,redo]=useState(false)
 const teams=c.w.participants
 async function apply(){
  if(Object.values(values).some(n=>!Number.isFinite(n)||n<0||n>3000)){tell('请填写 0 至 3000 之间的实力分');return}
  const next={...l,half,manual,lineage:[...l.lineage,uid()],initial:entry?l.initial:values,seasons:l.seasons.map(a=>({
   ...a,...(a===entry?{opening:values}:{}),...(a===y?{mode}:{}),...(recalc&&a===y?{items:a.items.map(i=>({...i,half,manual})),periods:a.periods?.map(p=>({...p,half}))}:{})
  }))}
  if(l.seasons.some(a=>a.items.length)){
   const before=standings(l,c.facts),after=standings(next,c.facts)
   const affected=teams.filter(t=>before.rating(t.id)!==after.rating(t.id))
   if(affected.length&&!confirm('将重算 '+affected.length+' 队的实力。已开赛名单及比分不变。\n'+affected.slice(0,6).map(t=>t.name+'　'+before.rating(t.id).toFixed(1)+' → '+after.rating(t.id).toFixed(1)).join('\n')))return
  }
  await save(next)
 }
 return <div className="stack">
 {y.g2&&<YearPanel year={y.g2} teams={teams}/>}
 <div className="row"><label>{y.stable?'本季战绩':'历史榜'}半衰期　<select value={half} onChange={e=>setHalf(+e.target.value)}>{halfOptions(y.stable).map(v=><option key={v} value={v}>{v} 期</option>)}</select></label>
 <label>自然调整　<select value={mode} onChange={e=>natural(e.target.value as typeof mode)}><option value="season">赛季末</option>{!y.stable&&<option value="event">每届结束</option>}<option value="off">关闭</option></select></label></div>
 <details><summary>{entry?'重置时的起始实力':'初始实力'} · 默认 1500 分</summary><div className="stack pad">
 <div className="row"><input aria-label="搜索初始实力" placeholder="搜索队伍" value={q} onChange={e=>find(e.target.value)}/><button onClick={()=>set(Object.fromEntries(teams.map(t=>[t.id,1500])))}>统一 1500</button>
 <button onClick={()=>{
 const first={...values},seen=new Set<string>()
 for(const item of l.seasons.flatMap(v=>v.items))for(const t of c.facts.get(item.id)?.teams??[])if(!seen.has(t.id)){first[t.id]=Math.min(3000,Math.max(0,t.r));seen.add(t.id)}
 set(first)
 }}>取首次参赛分</button></div>
 <div className="ts-values">{teams.filter(t=>t.name.toLowerCase().includes(q.toLowerCase())).map(t=><label key={t.id}>{t.name}<input type="number" min={0} max={3000} step="any" aria-label={t.name+'初始分'} value={Number.isNaN(values[t.id])?'':values[t.id]??initial(l,t.id)} onChange={e=>set({...values,[t.id]:e.target.valueAsNumber})}/></label>)}</div>
 </div></details>
 <details><summary>高级计分设置</summary><label className="row"><input type="checkbox" checked={manual} onChange={e=>only(e.target.checked)}/>只计人工比赛</label>
 <label className="row"><input type="checkbox" checked={recalc} onChange={e=>redo(e.target.checked)}/>将半衰期和来源应用至本季已有时期</label></details>
 <div className="row"><button className="main" onClick={apply}>保存实力设置</button><small>{msg||'修改只影响后续载入的实力，已开始的赛事保留原值。'}</small></div>
 </div>
}

export function SeriesStats({s,c,list,history,open}:Base&{list:System[];history:boolean;open:(id:string)=>void}){
 const [tab,set]=useState(0),[search,find]=useState(''),[region,area]=useState(''),[season,year]=useState(''),[who,pick]=useState(''),[rival,against]=useState(''),[max,more]=useState(50)
 const l=c.league
 const data=useMemo(()=>{
  const seasons=history?l.seasons:l.seasons.slice(0,l.seasons.findIndex(y=>y.id===s.season)+1)
  const teams=new Map(c.w.participants.map(t=>[t.id,t.name]))
  const items=new Map(list.filter(a=>a.league===s.league).flatMap(a=>a.nodes.map(n=>[n.event,n] as const)))
  const years=seasons.map(y=>({id:y.id,label:list.find(a=>a.league===l.id&&a.season===y.id)?.year,name:y.name}))
  const periods=new Map(seasons.flatMap(y=>periodsOf(y).flatMap((p,j)=>p.items.map(i=>[i.id,j+1] as const))))
  const events=seasons.flatMap(y=>y.items.flatMap(i=>{
   const f=c.facts.get(i.id)
   if(!f?.done)return []
   for(const t of f.teams)if(!teams.has(t.id))teams.set(t.id,t.name)
   const n=items.get(i.id)
   const final=f.results.at(-1)
   const runner=f.champ&&final?(f.champ===final.a?final.b:f.champ===final.b?final.a:undefined):undefined
   return [{f,y:y.id,level:i.level,runner,node:n,period:periods.get(i.id)}]
  })).reverse()
  const ledger=standings({...l,seasons},c.facts)
  return {ledger,teams,events,years}
 },[s,c.facts,c.w,l,list,history])
 const {ledger,teams,events,years}=data
 const name=(id?:string)=>id?teams.get(id)??'历史队伍':'—'
 const label=(id:string)=>{const y=years.find(v=>v.id===id)!;return y.label?y.label+' 赛季':y.name}
 const members=new Set(c.w.participants.filter(t=>!region||t.regionId===region).map(t=>t.id))
 const has=(id:string)=>!region||members.has(id)
 const match=(v:string)=>v.toLowerCase().includes(search.trim().toLowerCase())
 const eventsShown=events.filter(e=>(!season||season===e.y)&&e.f.teams.some(t=>has(t.id))&&(match(e.f.name)||e.f.teams.some(t=>match(name(t.id))||match(t.name))))
 const standingsFor=history?eventsShown:events
 const titles=new Map<string,typeof events>()
 for(const e of standingsFor)if(e.f.champ){
  const a=titles.get(e.f.champ)??[];a.push(e);titles.set(e.f.champ,a)
 }
 const titleList=(id:string)=>titles.get(id)??[]
 const top=(id:string,level:string)=>titleList(id).filter(e=>e.level===level).length
 const matching=new Set<string>()
 const wins=new Map<string,number>(),seconds=new Map<string,number>(),played=new Set<string>()
 for(const {f,runner} of standingsFor){
  if(f.champ)wins.set(f.champ,(wins.get(f.champ)??0)+1)
  if(runner)seconds.set(runner,(seconds.get(runner)??0)+1)
  const include=match(f.name)
  for(const t of f.teams){played.add(t.id);if(include||match(t.name))matching.add(t.id)}
 }
 const ids=[...teams.keys()].filter(id=>has(id)&&(!history?match(name(id)):played.has(id)&&(match(name(id))||matching.has(id))))
 const y=l.seasons.find(v=>v.id===s.season)!
 const rating=(id:string)=>y.g2?.teams[id]?.B??ledger.rating(id)
 ids.sort((a,b)=>history?top(b,"S+")-top(a,"S+")||top(b,"S")-top(a,"S")||(wins.get(b)??0)-(wins.get(a)??0)||(seconds.get(b)??0)-(seconds.get(a)??0):rating(b)-rating(a))
 const team=(id?:string)=>id?<button className="plain" onClick={()=>{pick(id);against('')}}>{name(id)}</button>:'—'
 const row=ledger.table.get(who)
 const trend=row?[row.history[0]!.before,...row.history.map(t=>t.after)]:[]
 const low=trend.reduce((a,b)=>Math.min(a,b),Infinity),high=trend.reduce((a,b)=>Math.max(a,b),-Infinity)
 const record=events.filter(e=>e.f.teams.some(t=>t.id===who))
 const [depth,extend]=useState(30)
 const current=record.filter(e=>e.y===s.season)
 const games=current.flatMap(e=>e.f.results.filter(m=>m.a===who||m.b===who))
 const won=games.filter(m=>m.a===who?m.y===1:m.y===0).length
 const live=useMemo(()=>new Set([...c.w.tournaments,...c.m.events,...c.m.composedEvents??[]].map(t=>t.id)),[c.w,c.m])
 const openFact=(f:Fact)=>f.retention||!live.has(f.id)?<small>已归档</small>:<button onClick={()=>open(f.family+':'+f.id)}>查看</button>
 const shown=tab===0?eventsShown.filter(e=>e.f.champ):eventsShown
 const results=(history&&tab!==1?shown.length:ids.length)
 const cups=record.filter(e=>e.f.champ===who)
 const tiers=['S+','S','A','B','C','D','不计分']
 return <div className="stack">
 {history&&<div className="row">{['历届冠军','战队荣誉','历史赛季','历届赛事'].map((t,i)=><button aria-pressed={i===tab} key={t} onClick={()=>{set(i);more(50)}}>{t}</button>)}</div>}
 <div className="row"><input placeholder={history?'搜索赛事或战队':'搜索战队'} aria-label="搜索记录" value={search} onChange={e=>find(e.target.value)}/>
 <select aria-label="筛选赛区" value={region} onChange={e=>area(e.target.value)}><option value="">全部赛区</option>{c.w.regions?.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>
 {history&&<select aria-label="筛选赛季" value={season} onChange={e=>year(e.target.value)}><option value="">全部赛季</option>{years.map(t=><option key={t.id} value={t.id}>{label(t.id)}</option>)}</select>}
 <small>{history?'共 '+results+' 条':'按赛季实力排序 · 点击队名查看档案'}</small></div>
 {history&&tab===2?years.slice().reverse().map(t=>{
 const rows=eventsShown.filter(e=>e.y===t.id)
 return rows.length?<details className="box pad" key={t.id}><summary>{label(t.id)}　{rows.length} 届 · {rows.reduce((a,e)=>a+e.f.results.length,0)} 场</summary>
 {rows.map(e=><div className="listrow" key={e.f.id}><b className="grow">第 {e.period} 期 · {e.f.name}　{e.level}</b>{e.f.champ?team(e.f.champ):'晋级赛'}{openFact(e.f)}</div>)}</details>:null
 }):history&&tab!==1?<div className="box scroll"><table><thead><tr><th>赛事</th><th>冠军</th><th>亚军</th><th>赛季 / 期数</th><th/></tr></thead><tbody>
 {shown.slice(0,max).map(e=><tr key={e.f.id}><td>{e.f.name}　<small>{e.level}</small></td><td>{e.f.champ?team(e.f.champ):'晋级赛'}</td><td>{team(e.runner)}</td><td>{label(e.y)} · 第 {e.period} 期</td><td>{openFact(e.f)}</td></tr>)}</tbody></table></div>:
 <div className="box scroll"><table><thead><tr><th>排名</th><th>战队</th>{!history&&<><th>实力分</th><th>最近变化</th></>}{history&&<><th>S+ 冠</th><th>S 冠</th><th>A 冠</th></>}<th>冠军</th><th>亚军</th>{history&&<th>夺冠赛事</th>}</tr></thead><tbody>
 {ids.slice(0,max).map((id,i)=>{
 const last=ledger.table.get(id)?.history.at(-1)
 return <tr key={id}><td>{i+1}</td><td>{team(id)}</td>{!history&&<><td className="blue">{rating(id).toFixed(1)}</td><td>{last&&!y.g2?signed(last.after-last.before):'—'}</td></>}{history&&['S+','S','A'].map(k=><td key={k}>{top(id,k)||'—'}</td>)}<td>{wins.get(id)??0}</td><td>{seconds.get(id)??0}</td>{history&&<td>{titleList(id).length?<details><summary>{titleList(id)[0]!.f.name} {titleList(id).length>1?'等 '+titleList(id).length+' 冠':''}</summary>{titleList(id).map(e=><p key={e.f.id}>{label(e.y)} · {e.level} · {e.f.name}　{openFact(e.f)}</p>)}</details>:'—'}</td>}</tr>
 })}</tbody></table></div>}
 {!results&&<div className="pad dim">暂无符合条件的记录</div>}
 {results>max&&(!history||tab!==2)&&<button onClick={()=>more(max+50)}>显示更多</button>}
 {who&&<Modal title={name(who)+' · 战队档案'} className="dialog" onCancel={()=>pick('')}><div className="form">
 <div className="row spread"><b>{history?'累计荣誉':label(s.season)+' · 实力 '+rating(who).toFixed(1)}</b><span>{record.filter(e=>e.f.champ===who).length} 冠　{record.filter(e=>e.runner===who).length} 亚</span></div>
 <small>{label(s.season)}　参赛 {current.length} 届　{games.length} 场 {won} 胜　{current.filter(e=>e.f.champ===who).length} 冠</small>
 {!!cups.length&&<section className="ts-cups"><h3>冠军奖杯</h3>
 {tiers.map(k=>{
  const awards=cups.filter(e=>e.level===k)
  return awards.length?<details open={k==='S+'||!cups.some(e=>e.level==='S+')&&k===tiers.find(t=>cups.some(e=>e.level===t))} key={k}>
  <summary>{k}　{awards.length} 冠</summary>{awards.map(e=>{
   const last=e.f.results.at(-1),score=last?.score
   return <div key={e.f.id} className="row"><div className="grow"><b>{e.f.name}</b><small>{label(e.y)} · 第 {e.period} 期{e.runner?'　决赛 '+(score&&last?(last.a===who?score:[...score].reverse()).join(' : '):'胜')+' '+name(e.runner):''}</small></div>{openFact(e.f)}</div>
  })}</details>:null
 })}</section>}
 {row&&<details open><summary>{y.g2?'历史榜':'实力'}变化　{low.toFixed(1)} 至 {high.toFixed(1)}</summary>
 <svg className="ts-chart" viewBox="0 0 480 92" aria-label="历届实力趋势"><polyline fill="none" stroke="currentColor" strokeWidth="2" points={trend.map((v,i)=>(8+464*i/(trend.length-1))+','+(82-72*(v-low)/Math.max(1,high-low))).join(' ')}/></svg>
 <div className="ts-log">{row.history.slice(-depth).reverse().map((h,i)=><p key={i}>{h.name}　{h.before.toFixed(1)} → {h.after.toFixed(1)}　{signed(h.after-h.before)}</p>)}</div></details>}
 <label>历史交手<select value={rival} onChange={e=>against(e.target.value)}><option value="">全部对手</option>{[...teams].filter(([id])=>id!==who).map(([id,t])=><option key={id} value={id}>{t}</option>)}</select></label>
 <div className="ts-log">{record.filter(e=>!rival||e.f.results.some(m=>[m.a,m.b].includes(who)&&[m.a,m.b].includes(rival))).slice(0,depth).map(e=>{
 const places=e.node&&e.f.champ?ranking(e.node,c):[]
 const pos=places.findIndex(b=>b.includes(who))
 const first=1+places.slice(0,pos).flat().length,last=first+(places[pos]?.length??1)-1
 const place=e.f.champ===who?'冠军':e.runner===who?'亚军':e.f.qualifiers?.some(g=>g.teams.includes(who))?'晋级':pos>=0?'第 '+first+(last>first?'–'+last:'')+' 名':'参赛'
 return <details key={e.f.id} open={!!rival}><summary>{label(e.y)} · {e.f.name}　{place}</summary>{e.f.results.filter(m=>[m.a,m.b].includes(who)&&(!rival||[m.a,m.b].includes(rival))).map((m,i)=><p key={i}>{name(m.a)}　{m.score?.join(' : ')??(m.y===1?'胜':m.y===0?'负':'平')}　{name(m.b)}　BO{m.bo}</p>)}</details>
 })}</div>
 {depth<Math.max(record.length,trend.length)&&<button onClick={()=>extend(depth+30)}>更多历史</button>}
 <button onClick={()=>pick('')}>关闭</button></div></Modal>}
 </div>
}
