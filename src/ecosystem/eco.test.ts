import {settle,markPeriods} from './time'
import {expect,it} from 'vitest'
import {emptyWorkspace} from '../infrastructure/storage'
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage'
import {factsFor} from '../circuit/facts'
import {validate,bundle,parseBundle,mergeBook} from '../circuit/data'
import {newYear} from '../circuit/g2'
import {createLeague,standings,type Book} from '../circuit/league'
import {appendFlow,flowSummary} from '../flow/engine'
import {worldPlan} from './model'
import {spec} from '../flow/plan'
import {blueprint,createSystem,seedWorld,seedKCC,validateSystem,enroll,nextSystem,link,node} from './model'
import {buildEvent,resolve,ranking,points,type Context} from './results'
import {removalList} from '../application/quickDelete'
function setup(count=32,legacy=false){
 const w=emptyWorkspace(),m=emptyMultiStageWorkspace()
 w.participants=Array.from({length:count},(_,i)=>({id:'t'+i,name:'Team '+i,extensions:{},attributes:{}}))
 const old=createLeague('KCC'),y=old.seasons[0]!
 if(legacy)y.g2=newYear(old.id+'/'+y.id,Object.fromEntries(w.participants.map(t=>[t.id,1500])))
 const {s,l}=createSystem('KCC',2027,w,legacy?old:undefined)
 seedKCC(s,w)
 const c:Context={w,m,facts:new Map(),league:l}
 return {w,m,s,c}
}
it('validates dependencies, duplicate seats and periods before accepting a plan',()=>{
 const {s}=setup()
 expect(validateSystem(s)).toBe(s)
 const copy=blueprint(s)
 expect(copy.nodes[0]!.id).not.toBe(s.nodes[0]!.id)
 expect(validateSystem(copy)).toBe(copy)
 copy.nodes.at(-1)!.links[0]!.from=copy.nodes.at(-1)!.id
 expect(()=>validateSystem(copy)).toThrow(/循环/)
 s.nodes.at(-1)!.links[0]!.n=8
 expect(()=>validateSystem(s)).toThrow(/超出/)
})
it('direct invitations in each stage preserve IDs and never duplicate a team',()=>{
 const {s,c}=setup()
 const p=node('晋级',0,{size:12,stages:[spec('swiss'),{...spec('double'),invites:4}]})
 const ids=c.w.participants.map(t=>t.id)
 p.links=[link('team',8,'',ids.slice(0,8)),{...link('team',4,'',ids.slice(7,11)),at:1}]
 expect(resolve(s,p,c).ready).toBe(false)
 p.links[1]!.teams=ids.slice(8,12)
 const a=buildEvent(s,p,c,'cup',42)
 expect(a.entries.map(e=>e.id)).toEqual(ids.slice(0,12))
 expect(flowSummary(a).runs[0]?.entries.length).toBe(8)
})
it('plays a full 64-team system, resolves qualification, restores a unified backup and protects deletion',()=>{
 const {s,c,w,m}=setup(64)
 const book:Book={version:2,systems:[s],leagues:[c.league],archive:[]}
 for(const [j,n] of s.nodes.entries()){
  if(j===5){
   const first=resolve(s,n,c)
   if(!first.ready)expect(first.errors[0]).toMatch(/同分/)
   s.ties=points(s,c,2).rows.map(t=>t.id)
  }
  const result=resolve(s,n,c)
  expect(result.errors).toEqual([])
  expect(new Set(result.ids).size).toBe(n.plan!.size)
  const e=buildEvent(s,n,c,'id'+j,j+1)
  const played=appendFlow(e,{type:'play',mode:'all',at:e.createdAt,seed:j+100})
  expect(flowSummary(played).done).toBe(true)
  n.event=e.id;n.freeze=result.ids
  m.version=8;m.composedEvents=[...m.composedEvents??[],played];m.activeComposedId=e.id
  enroll(book,s,n,e.createdAt);c.facts=factsFor(w,m)
  expect(ranking(n,c).map(g=>g.length).slice(0,6)).toEqual([1,1,1,1,2,2])
  expect(ranking(n,c)[0]![0]).toEqual(c.facts.get(e.id)?.champ)
 }
 validate(book)
 expect(removalList(w,m,book).every(t=>t.reason==='赛事体系关联')).toBe(true)
 const loaded=parseBundle(bundle(w,m,book))
 expect(loaded.book).toEqual(book)
 expect(mergeBook({version:1,leagues:[],archive:[]},loaded.book).book.systems).toEqual([s])
 expect(c.league.seasons[0]!.periods!.map(p=>p.size)).toEqual([4,1,1])
},60000)
it('32-team finals skip one Swiss stage only for eight group winners',()=>{
 const {s,c}=setup()
 const plan=worldPlan()
 const t=node('32 队世界赛',0,plan)
 t.links=[link('team',32,'',c.w.participants.map(t=>t.id))]
 let e=buildEvent(s,t,c,'worlds',192)
 for(let i=0;i<15&&!flowSummary(e).done;i++){
  const st=flowSummary(e).runs.at(-1)!.stage
  e=appendFlow(e,{type:'play',mode:st.kind==='swiss'&&st.pending?'rematch':'all',seed:879+i,at:e.createdAt})
 }
 const v=flowSummary(e),top=v.runs[0]!.output.slice(0,8).map(t=>t.id)
 expect(v.done).toBe(true)
 expect(v.runs.map(r=>r.entries.length)).toEqual([32,16,16,8])
 expect(v.runs[1]!.entries.some(t=>top.includes(t.id))).toBe(false)
 expect(v.runs[2]!.entries.filter(t=>top.includes(t.id))).toHaveLength(8)
 expect(flowSummary(JSON.parse(JSON.stringify(e))).winner?.id).toBe(v.winner!.id)
},30000)
it('four-region calendar admits 24 summer teams plus 8 unique points invitations',()=>{
 const {s,c,m,w}=setup(64)
 s.nodes=[];seedWorld(s,w);validateSystem(s)
 for(const [i,n] of s.nodes.entries()){
  if(i===9)s.ties=points(s,c,3).rows.map(r=>r.id)
  const r=resolve(s,n,c)
  expect(r.errors).toEqual([])
  if(i===9){expect(new Set(r.ids).size).toBe(32);break}
  const e=buildEvent(s,n,c,'season'+i,225+i)
  const played=appendFlow(e,{type:'play',mode:'all',at:e.createdAt,seed:18+i})
  n.event=e.id
  m.composedEvents=[...m.composedEvents??[],played]
  c.facts=factsFor(w,m)
 }
},30000)
it('keeps match winners, losers, group places and later invitations independent of totals',()=>{
 const {s,c,m,w}=setup()
 const start=s.nodes[0]!
 const t=node('分组',0,{size:8,stages:[spec('group',2,2)]})
 t.links=start.links
 const e=buildEvent(s,t,c,'stage',33),d=appendFlow(e,{type:'play',mode:'all',at:e.createdAt,seed:56})
 t.event=d.id;s.nodes.push(t)
 m.composedEvents=[d];c.facts=factsFor(w,m)
 const v=node('测试',3,{size:2,stages:[spec('single')]})
 v.links=[{...link('group',2,t.id),start:1}]
 expect(resolve(s,v,c).ids).toEqual(flowSummary(d).runs[0]!.output.slice(0,2).map(a=>a.id))
 v.links=[link('rank',2,t.id)]
 expect(resolve(s,v,c).ready).toBe(false)
 const result=c.facts.get(e.id)!.results[0]!
 v.links=[{...link('winner',1,t.id),match:result.match},{...link('loser',1,t.id),match:result.match}]
 expect(resolve(s,v,c).ids.sort()).toEqual([result.a,result.b].sort())
})
it('15 consecutive seasons, 90 tournaments, stable G2+ and no stale IDs',()=>{
 const {s:initial,c,w}=setup(32,true)
 let s=initial
 s.settled=0
 for(let y=0;y<15;y++){
  const year=c.league.seasons.at(-1)!.g2!
  const annual=JSON.stringify(year)
  const m=emptyMultiStageWorkspace()
  for(const [j,n] of s.nodes.entries()){
   if(j===5)s.ties=points(s,c,2).rows.map(t=>t.id)
   const e=buildEvent(s,n,c,y+'-'+j,170+y*50+j)
   expect(e.config.form!.g2!.year).toBe(year.seed)
   const played=appendFlow(e,{type:'play',mode:'all',at:e.createdAt,seed:400+y*10+j})
   n.event=e.id
   m.composedEvents=[...m.composedEvents??[],played]
   c.m=m;c.facts=factsFor(w,m)
   expect(c.facts.get(e.id)?.champ).toBeTruthy()
   if(s.nodes[j+1]?.period!==n.period)s=settle(s,c.facts)
  }
  expect(JSON.stringify(year)).toBe(annual)
  const champions=new Map(s.nodes.map(n=>[n.id,ranking(n,c).flat()]))
  const next=nextSystem(s,c.league,w,champions,false)
  expect(next.s.nodes.every(n=>!n.event&&!!n.prior?.length)).toBe(true)
  expect(next.s.year).toBe(2028+y)
  expect(next.l.seasons.at(-1)!.g2!.seed).not.toBe(year.seed)
  s=next.s;c.league=next.l
 }
},100000)

it('stable season loop: 90 events over 15 years inherit settled results and keep simultaneous seeds',()=>{
 const {s:original,c,w,m}=setup()
 let s=original,seen=0,max=0,drift=0
 s.settled=0
 const l=c.league
 l.id=s.league='stable-loop'
 l.initial=Object.fromEntries(w.participants.map((t,i)=>[t.id,1700-400*i/31]))
 for(let year=1;year<=15;year++){
  const season=c.league.seasons.at(-1)!
  season.id=s.season='year'+year
  const opening=standings(c.league,c.facts)
  const book:Book={version:2,systems:[s],leagues:[c.league],archive:[]}
  for(const [j,n] of s.nodes.entries()){
   if(j===5)s.ties=points(s,c,2).rows.map(t=>t.id)
   const e=buildEvent(s,n,c,'stable-'+year+'-'+j,170+year*50+j)
   expect(e.config.form?.model).toBe('stable-v1')
   if(j<4)for(const p of e.entries)expect(e.config.ratings[p.id]).toBe(opening.rating(p.id))
   const played=appendFlow(e,{type:'play',mode:'all',at:e.createdAt,seed:400+year*10+j})
   n.event=e.id;n.freeze=e.entries.map(p=>p.id)
   m.composedEvents=[...m.composedEvents??[],played]
   enroll(book,s,n,e.createdAt)
   const fact=factsFor(w,{...m,composedEvents:[played]}).get(e.id)!
   c.facts.set(e.id,fact)
   const last=new Map<string,number>()
   for(const match of fact.results){
    for(const [k,id] of [match.a,match.b].entries()){
     const offset=match.offset[k]!
     max=Math.max(max,Math.abs(offset))
     if(last.has(id))drift=Math.max(drift,Math.abs(offset-last.get(id)!))
     last.set(id,offset)
    }
    seen++
   }
   if(s.nodes[j+1]?.period!==n.period){Object.assign(s,settle(s,c.facts));markPeriods(season,s)}
  }
  const ledger=standings(c.league,c.facts)
  for(const n of s.nodes){
   const f=c.facts.get(n.event!)!
   expect(f.done).toBe(true)
   for(const p of f.teams)expect(p.r).toBe(ledger.bases.get(f.id)!.get(p.id))
  }
  const next=nextSystem(s,c.league,w,new Map(s.nodes.map(n=>[n.id,ranking(n,c).flat()])))
  s=next.s;c.league=next.l
 }
 expect(max).toBeLessThanOrEqual(30)
 expect(drift).toBeLessThanOrEqual(8)
 console.log('stable 15 years, 90 events',seen,'matches, peak absolute offset',max,'largest step',drift)
},120000)
