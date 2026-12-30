import {periodError} from './time'
import {shuffleWithSeed} from '../templates/large-knockout'
import {seedOrder,seedNames} from './kcc'
import type {MultiStageWorkspace} from '../domain/swissEvent'
import type {Workspace} from '../domain/models'
import type {Fact,League} from '../circuit/league'
import {withPeriods,periodsOf} from '../circuit/periods'
import {standings} from '../circuit/league'
import {flowSummary,snapshotEntries} from '../flow/engine'
import {qualification} from '../composed/qualification'
import {replayComposed} from '../composed/engine'
import {capacities,pendingStage,type System,type Node,type Link} from './model'
import type {Placement} from '../flow/placement'
import {solver} from '../flow/placement'
import {createFlow} from '../flow/engine'
import {stableConfig} from '../circuit/form'
import {g2Config} from '../circuit/g2'

export type Context={w:Workspace,m:MultiStageWorkspace,facts:Map<string,Fact>,league:League}
export const eventOf=(n:Node,c:Context)=>c.facts.get(n.event??'')
export const nm=(c:Context,id:string)=>c.w.participants.find(t=>t.id===id)?.name??'缺少队伍'
const winner=(r:Fact['results'][number])=>r.y===1?r.a:r.b
const loser=(r:Fact['results'][number])=>r.y===1?r.b:r.a
// A placement band is indivisible without a user-confirmed tie break.
const placementCache=new WeakMap<Fact,string[][]>()
export function bands(n:Node,c:Context){
 const f=eventOf(n,c)
 if(!f?.champ||!f.done)return []
 const prior=placementCache.get(f);if(prior)return prior
 const stages=c.m.composedEvents?.find(e=>e.id===n.event)
 const runs=stages?.kind==='flow-event'?flowSummary(stages).runs:undefined
 const last=runs?.at(-1)?.parts[0]??c.w.tournaments.find(t=>t.id===n.event)
 const rounds=new Map(last?.matches.map(m=>[m.id,m.roundId]))
 const seen=new Set([f.champ]),out=[[f.champ]]
 const results=f.results.filter(r=>r.stage===f.results.at(-1)?.stage&&r.y!==.5)
 let prev=''
 // Elimination rank follows the bracket, including manually played matches out of order.
 const sequence=new Map(last?.template.matches.map((m,i)=>[m.id,i]))
 if(last)results.sort((a,b)=>(sequence.get(a.match)??0)-(sequence.get(b.match)??0))
 for(const r of results.reverse()){
  const t=loser(r)
  if(seen.has(t))continue
  const key=rounds.get(r.match)??(r.match.match(/^L[1-6]$/)?'L'+Math.ceil(+r.match[1]!/2):r.match)
  if(prev===key)out.at(-1)!.push(t)
  else out.push([t])
  prev=key;seen.add(t)
 }
 if(runs)for(const run of runs.slice(0,-1).reverse()){
  const rest=run.entries.filter(e=>!seen.has(e.id)).map(e=>e.id)
  if(rest.length&&run.stage.kind==='group'){
   const rows=qualification(run.stage.view).rows
   const places=new Map(rows.map(r=>[r.entryId,r.rank]))
   for(const pos of [...new Set(rest.map(t=>places.get(t)??999))].sort((a,b)=>a-b))
    out.push(rest.filter(t=>(places.get(t)??999)===pos))
  }else if(rest.length)out.push(rest)
  rest.forEach(t=>seen.add(t))
 }
 placementCache.set(f,out)
 return out
}
export function ranking(n:Node,c:Context){
 const groups=bands(n,c)
 const ids=groups.flat()
 return n.published?.flat().length===ids.length&&n.published?.flat().every(t=>ids.includes(t))?n.published:groups
}
export function points(s:System,c:Context,before=Infinity){
 const events=s.nodes.filter(n=>n.period<Math.min(s.settled??Infinity,before)&&n.scale.length).sort((a,b)=>a.period-b.period)
 const places=events.map(()=>new Map<string,number>())
 const map=new Map<string,number[]>()
 if(s.edition)for(const id of new Set(s.nodes.filter(n=>n.region).flatMap(n=>n.links.flatMap(l=>l.teams))))map.set(id,events.map(()=>0))
 events.forEach((n,i)=>{
  let pos=0
  for(const band of ranking(n,c)){
   for(const t of band){
    const arr=map.get(t)??events.map(()=>0)
    places[i]!.set(t,pos+1)
    arr[i]=n.scale[pos]??0;map.set(t,arr)
   }
   pos+=band.length
  }
 })
 const rows=[...map].map(([id,cols])=>({id,cols,score:[...cols].sort((a,b)=>b-a).slice(0,s.best||cols.length).reduce((a,b)=>a+b,0)}))
 const recent=events.map((e,i)=>({e,i})).sort((a,b)=>b.e.period-a.e.period)
 // Break fully identical records with one stable season draw, independent of UI or play order.
 const lottery=s.edition?shuffleWithSeed([...map.keys()].sort(),[...s.season].reduce((x,k)=>(Math.imul(x,31)+k.charCodeAt(0))>>>0,17)):[]
 const draw=(a:string,b:string)=>lottery.indexOf(a)-lottery.indexOf(b)
 const previous=(a:string,b:string,international=false)=>{
  const ordered=international?[...recent.filter(t=>!t.e.region),...recent.filter(t=>t.e.region)]:recent
  for(const {i} of ordered){
   const d=(places[i]!.get(a)??999)-(places[i]!.get(b)??999)
   if(d)return d
  }
  return 0
 }
 const compare=(a:typeof rows[number],b:typeof rows[number])=>{
  if(b.score!==a.score)return b.score-a.score
  if(s.edition){
   const d=previous(a.id,b.id)
   if(d)return d
  }
  // Same-period tournaments have no artificial ordering.
  for(let p=s.periods.length-1;p>=0;p--){
   const diff=events.reduce((v,e,j)=>e.period===p?v+b.cols[j]!-a.cols[j]!:v,0)
   if(diff)return diff
  }
  if(s.ties?.includes(a.id)&&s.ties.includes(b.id))return s.ties.indexOf(a.id)-s.ties.indexOf(b.id)
  return draw(a.id,b.id)
 }
 rows.sort(compare)
 return {rows,events,compare,previous,draw}
}
function stageRows(n:Node,l:Link,c:Context){
 const e=c.m.composedEvents?.find(e=>e.id===n.event)
 const f=eventOf(n,c)
 if(e?.kind==='flow-event'){
  const run=flowSummary(e).runs[l.stage]
  if(!run?.output.length)return []
  if(l.kind==='output')return run.output.map(t=>t.participantId)
  if(run.stage.kind==='group')return qualification(run.stage.view).rows.filter(r=>r.rank===l.start).map(r=>r.entryId)
  return []
 }
 if(l.kind==='output'&&e?.kind==='composed-event'){
  const q=qualification(replayComposed(e))
  if(!q.error&&!q.pending.length&&q.rows.length&&f?.done)return q.rows.filter(r=>r.qualifies).map(r=>f.teams.find(t=>t.entry===r.entryId)!.id)
 }
 if(l.kind==='output')return f?.qualifiers?.flatMap(g=>g.teams)??[]
 if(e?.kind==='composed-event'&&f?.done)return qualification(replayComposed(e)).rows.filter(r=>r.rank===l.start).map(r=>f.teams.find(t=>t.entry===r.entryId)!.id)
 return []
}
export function resolve(s:System,n:Node,c:Context){
 const capacity=n.plan?capacities(n.plan):[]
 const scored=n.links.some(l=>l.kind==='points'||l.policy==='points'||l.regionalSeed)?points(s,c,n.period):{rows:[],events:[],compare:()=>0,previous:()=>0,draw:()=>0}
 const byScore=new Map(scored.rows.map(r=>[r.id,r.score]))
 const regional=new Map<string,string[]>()
 const locked=periodError(s,n.period)
 const complete=scored.events.every(x=>eventOf(x,c)?.done)
 const ordered=scored.rows.map(r=>r.id)
 const boundary=pendingStage(n)
 const frozen=boundary>=0?n.freeze!:[]
 const used=new Set<string>(frozen),errors:string[]=[]

 if(locked)errors.push(locked)
 const rows=n.links.map(()=>[] as {id:string,reason:string,raw:string}[])
 const team=(id:string)=>c.w.participants.find(t=>t.id===id)
 for(const {l,j} of n.links.map((l,j)=>({l,j})).sort((a,b)=>a.l.priority-b.l.priority)){
  if(boundary>=0&&l.at<boundary){
   const offset=capacity.slice(0,l.at).reduce((a,b)=>a+b,0)+n.links.slice(0,j).filter(x=>x.at===l.at).reduce((a,b)=>a+b.n,0)
   for(let k=0;k<l.n;k++){const id=frozen[offset+k]!;rows[j]!.push({id,raw:id,reason:'已冻结'})}
   continue
  }
  const origin=s.nodes.find(z=>z.id===l.from)
  const f=origin&&eventOf(origin,c)
  let ids:string[]=[],start=l.start-1,issue=''
  if(l.kind==='team'){ids=l.teams;start=0}
  if(l.kind==='points'){if(complete)ids=ordered;else issue='等待计分赛事'}
  if(l.kind==='series'){
   const league={...c.league,seasons:c.league.seasons.slice(0,c.league.seasons.findIndex(y=>y.id===s.season)+1).map(y=>y.id!==s.season?y:withPeriods(y,periodsOf(y).map(p=>({...p,items:p.items.filter(it=>s.nodes.some(a=>a.period<n.period&&a.event===it.id))}))))}
   if(s.nodes.filter(a=>a.period<n.period).every(a=>eventOf(a,c)?.done)&&league.seasons.at(-1)?.items.every(it=>c.facts.get(it.id)?.done)){
    const ledger=standings(league,c.facts)
    ids=league.seasons.at(-1)?.stable?c.w.participants.map(t=>t.id).sort((a,b)=>ledger.rating(b)-ledger.rating(a)||a.localeCompare(b)):ledger.ranking.map(r=>r.id)
   }
  }
  if(origin){
   if(l.kind==='previous')ids=origin.prior??[]
   if(l.kind==='rank'){
    const groups=ranking(origin,c)
    ids=groups.flat()
    let count=0
    for(const band of groups){
     count+=band.length
     if([start,start+l.n].some(x=>x>count-band.length&&x<count))issue='并列跨越晋级线，请先裁定名次'
    }
    if(f?.done&&!f.champ)issue='仅有晋级名单，请选阶段晋级'
   }
   if(l.kind==='group'||l.kind==='output'){
    ids=stageRows(origin,l,c);start=0
    if(ids.length&&l.n!==ids.length)issue='完整名单共 '+ids.length+' 席'
   }
   if(l.kind==='winner'||l.kind==='loser'){
    const match=f?.results.filter(r=>(r.stage+'|'+r.match===l.match||r.match===l.match)&&r.y!==.5)
    if(match?.length===1)ids=[(l.kind==='winner'?winner:loser)(match[0]!)]
    else if(match&&match.length>1)issue='比赛编号重复，请指定具体阶段'
    start=0
   }
  }
  if(origin&&l.regionalSeed){
   issue=''
   let seeds=regional.get(origin.id)
   if(!seeds){
    const groups=ranking(origin,c)
    const place=new Map(groups.flatMap((g,i)=>g.map(t=>[t,i] as const)))
    const pool=groups.flat()
    const score=(t:string)=>byScore.get(t)??0
    // The two automatic places are reserved before the two regional points places.
    const direct=pool.slice(0,2)
    const merit=scored.rows.filter(r=>place.has(r.id)&&!direct.includes(r.id)).slice(0,2).map(r=>r.id)
    const rest=pool.filter(t=>!direct.includes(t)&&!merit.includes(t))
    rest.sort((a,b)=>place.get(a)!-place.get(b)!||score(b)-score(a)||scored.previous(a,b,true)||
        (s.ties?.indexOf(a)??0)-(s.ties?.indexOf(b)??0)||scored.draw(a,b))
    seeds=direct.length===2&&merit.length===2?[direct[0]!,merit[0]!,direct[1]!,merit[1]!,...rest.slice(0,4)]:[]
    regional.set(origin.id,seeds)
   }
   ids=seeds;start=l.regionalSeed-1
   if(!f?.done||!complete||locked&&n.period>=(s.settled??Infinity))issue='待秋季赛与积分结算'
  }
  const alt=s.nodes.find(a=>a.id===l.alt)
  for(let k=0;k<l.n;k++){
   const raw=ids[start+k]??''
   let id=raw,reason=issue||(!raw?'待确定':'已确定')
   if(id&&used.has(id)){
    const rest=l.policy==='points'&&complete?ordered:l.policy==='other'&&alt?ranking(alt,c).flat():l.policy==='manual'?l.teams:l.policy==='hold'||l.policy==='points'?[]:ids.slice(start+l.n)
    id=rest.find(t=>!used.has(t)&&!!team(t)&&(l.policy!=='region'||!!team(raw)?.regionId&&team(raw)?.regionId===team(t)?.regionId))??''
    reason=id?nm(c,raw)+' 重复 · 递补':'重复资格待处理'
   }
   if(id&&l.kind==='points'&&!l.regionalSeed){
    const row=scored.rows.find(r=>r.id===id)
    if(row&&scored.rows.some(r=>r.id!==id&&!used.has(r.id)&&!scored.compare(row,r)&&!ids.slice(start,start+l.n).includes(r.id))){
     reason='积分同分，请在年度积分裁定';id=''
    }
   }
   if(id&&!team(id)){reason='队伍档案缺失';id=''}
   if(issue){id='';reason=issue}
   if(id)used.add(id)
   else errors.push(reason)
   if(id&&l.regionalSeed)reason=l.regionalSeed+' 号种子 · '+seedNames[l.regionalSeed-1]
   rows[j]!.push({id,reason,raw})
  }
 }
 const slots=capacity.map((count,i)=>{
  const list=n.links.flatMap((l,j)=>l.at===i?rows[j]!.map(t=>({...t,pot:l.pot,j})):[])
  if(n.seedDraw)list.sort((a,b)=>a.pot-b.pot)
  if(list.length!==count)errors.push('第 '+(i+1)+' 阶段已分配 '+list.length+'/'+count+' 席')
  return list
 })
 const ids=slots.flat().map(a=>a.id)
 const firstGap=slots.findIndex((list,i)=>list.length!==capacity[i]||list.some(t=>!t.id))
 const confirmed=slots.slice(0,firstGap===-1?slots.length:firstGap).flat().map(a=>a.id)
 const conflict=rows.flat().some(t=>!t.id&&/重复|缺失/.test(t.reason))
 const partial=!!n.late&&firstGap>0&&!conflict&&confirmed.length>frozen.length
 return {ids,slots,rows,count:used.size,errors:[...new Set(errors)],confirmed,partial,conflict,ready:!locked&&(!errors.length||partial)&&!!n.plan}
}
// A concurrent tournament must not see another result from its own period.
function eventConfig(s:System,n:Node,c:Context,id:string,entries:{id:string;participantId:string}[]){
 const season=c.league.seasons.find(y=>y.id===s.season)
 const seed=s.league+'/'+id
 if(season?.g2)return g2Config(entries,seed,season.g2)
 if(!season||season.closed)throw Error('本赛季不可用')
 const periods=periodsOf(season)
 const stop=periods.findIndex(p=>p.id.startsWith(s.id+'/')&&Number(p.id.slice(s.id.length+1))>=n.period)
 const prefix=withPeriods(season,stop<0?periods:periods.slice(0,stop))
 const ledger=standings({...c.league,seasons:c.league.seasons.map(y=>y===season?prefix:y)},c.facts)
 return stableConfig(entries,Object.fromEntries(entries.map(t=>[t.participantId,ledger.rating(t.participantId)])),seed)
}
export function fillInvites(s:System,n:Node,c:Context){
 const e=c.m.composedEvents?.find(a=>a.id===n.event)
 if(e?.kind!=='flow-event'||!e.deferred||!n.freeze||JSON.stringify(n.freeze)!==JSON.stringify(e.entries.map(p=>p.id)))throw Error('本届没有待补的直邀席位或冻结名单已变化')
 const r=resolve(s,n,c),season=c.league.seasons.find(y=>y.id===s.season)
 const valid=season&&!season.g2?e.config.form?.model==='stable-v1'&&e.config.form.seed===s.league+'/'+e.id:
   !!season?.g2&&season.g2.seed===e.config.form?.g2?.year
 if(!valid||!r.ready||r.confirmed.length<=n.freeze.length)throw Error(r.errors.join('、')||'直邀未齐或赛年已变化')
 const added=snapshotEntries(c.w,r.confirmed.slice(e.entries.length),e.entries.length)
 const fresh=eventConfig(s,n,c,e.id,added)
 const next=structuredClone(e)
 next.entries.push(...added)
 Object.assign(next.config.ratings,fresh.ratings)
 if(fresh.form?.g2)Object.assign(next.config.form!.g2!.rows,fresh.form.g2.rows)
 if(next.entries.length===next.plan.size)delete next.deferred
 flowSummary(next)
 return next
}
export function buildEvent(s:System,n:Node,c:Context,id:string,seed:number){
 if(n.event||!n.plan)throw Error('请选尚未开赛的赛事计划')
 const r=resolve(s,n,c)
 if(!r.ready)throw Error(r.errors.join('、'))
 const config=eventConfig(s,n,c,id,r.confirmed.map(t=>({id:t,participantId:t})))
 const plan=structuredClone(n.plan)
 plan.stages.forEach(st=>{if(st.kind==='single')st.classic=true;if(st.kind==='group'&&!st.priority)st.priority=st.ranking==='difference'?'DWH':'WDH'})
 const first=plan.stages[0]!,slots=r.slots[0]!,direct=slots.length
 if(first.placement?.method==='manual'&&!first.placement.order)throw Error('请先完成手动签位安排')
 if(n.seedDraw==='challenge'){
  first.placement={method:'fixed',order:seedOrder(seed,'challenge')}
 }else if(n.draw!=='preset'||slots.some(a=>a.pot)||first.placement){
  const p:Placement={method:n.draw==='strength'?'strength':n.draw==='seed'?'snake':'random',region:n.draw==='region',count:['group','gsl'].includes(first.kind)?Math.floor(direct/first.groups):2}
  if(n.draw==='preset'&&first.placement)Object.assign(p,first.placement)
  if(slots.some(a=>a.pot)){
   const pool=slots.map((_,i)=>i).filter(i=>!slots[i]!.pot)
   const pots:number[]=[]
   for(let j=1;j<=p.count!;j++){
    const members=slots.flatMap((a,i)=>a.pot===j?[i]:[])
    const size=Math.ceil(j*direct/p.count!)-pots.length
    if(members.length>size)throw Error('第 '+j+' 档超出容量')
    pots.push(...members,...pool.splice(0,size-members.length))
   }
   p.pots=pots;p.method='pots'
  }
  const draw=solver(first,p,{teams:r.ids.slice(0,direct).map(t=>({id:t,displayName:nm(c,t),regionId:c.w.participants.find(x=>x.id===t)?.regionId})),ratings:config.ratings})
  p.order=draw.generate(seed)
  const msg=draw.check(p.order);if(msg)throw Error(msg)
  first.placement=p
 }
 if(n.seedDraw==='world'){
  plan.stages[1]!.placement={method:'fixed',order:seedOrder(seed,'first')}
  plan.stages[2]!.placement={method:'fixed',order:seedOrder((seed+512359)>>>0,'second')}
 }
 return createFlow(c.w,r.confirmed,n.name,plan,seed,config,id,undefined,r.partial)
}
