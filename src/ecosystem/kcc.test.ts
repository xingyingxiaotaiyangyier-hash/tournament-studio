import {it,expect} from 'vitest'
import {emptyWorkspace} from '../infrastructure/storage'
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage'
import {factsFor} from '../circuit/facts'
import {standings,type Book} from '../circuit/league'
import {appendFlow,flowSummary} from '../flow/engine'
import {createSystem,enroll} from './model'
import {scheduleKcc} from './kcc'
import {buildEvent,resolve,ranking,points,type Context} from './results'
import {settle,markPeriods} from './time'
import {rollover,defaults} from './series'
import {validate} from '../circuit/data'
const at='2026-01-01T00:00:00.000Z'
function setup(){
 const w=emptyWorkspace(),m=emptyMultiStageWorkspace()
 w.regions=Array.from({length:4},(_,i)=>({id:'r'+i,name:'R'+i,createdAt:at,updatedAt:at}))
 w.participants=Array.from({length:64},(_,i)=>({id:'t'+i,name:'Team '+i,regionId:'r'+Math.floor(i/16),extensions:{},attributes:{}}))
 const {s,l}=createSystem('KCC',7,w)
 scheduleKcc(s,w,9)
 const c:Context={w,m,facts:new Map(),league:l}
 const book:Book={version:2,leagues:[l],systems:[s],archive:[]}
 return {w,m,s,c,book}
}
it('locks future matches even with full direct invites',()=>{
 const {s,c}=setup()
 expect(resolve(s,s.nodes[5]!,c).ready).toBe(false)
 expect(()=>buildEvent(s,s.nodes[5]!,c,'x',1)).toThrow(/结算/)
 expect(()=>settle(s,c.facts)).toThrow()
})
it('six periods, 15 tournaments: draw, qualification, regional points, replay and inheritance',()=>{
 const {s,c,m,book}=setup()
 const year=c.league.seasons[0]!
 let seed=733
 for(let p=0;p<6;p++){
  for(const n of s.nodes.filter(t=>t.period===p)){
   const r=resolve(s,n,c)
   expect(r.errors,n.name).toEqual([])
   expect(new Set(r.confirmed).size).toBe(n.plan?.size)
   let e=buildEvent(s,n,c,'e'+seed,++seed)
   n.event=e.id;n.freeze=r.confirmed
   enroll(book,s,n,at)
   for(let i=0;i<12&&!flowSummary(e).done;i++){
    const view=flowSummary(e)
    expect(view.waiting?.issue).toBeFalsy()
    const stage=view.runs.at(-1)!.stage
    e=appendFlow(e,{type:'play',mode:stage.kind==='swiss'&&stage.pending?'rematch':'all',at,seed:++seed})
   }
   const v=flowSummary(structuredClone(e))
   expect(v.done,n.name).toBe(true)
   m.composedEvents=[...m.composedEvents??[],e]
   const f=factsFor(c.w,{...m,composedEvents:[e]}).get(e.id)!
   c.facts.set(e.id,f)
   const groups=ranking(n,c)
   expect(groups.slice(0,p===3?4:6).map(g=>g.length)).toEqual(p===3?[1,1,2,4]:[1,1,1,1,2,2])
   if(p===4){
    const order=v.runs[0]!.output
    const pairs=v.runs[1]!.parts[0]!.matches.slice(0,4).map(a=>a.entryIds.map(t=>order.findIndex(q=>q.id===t)))
    expect(pairs).toEqual([[0,5],[1,4],[2,7],[3,6]])
   }
   if(p===1||p===5){
    if(p===5){
     expect(v.runs.map(t=>t.entries.length)).toEqual([16,16,16,8])
     for(let i=0;i<4;i++){
      const region='r'+i
      const autumn=s.nodes.find(t=>t.period===4&&t.region===region)!
      const local=ranking(autumn,c).flat()
      const seeds=Array.from({length:8},(_,j)=>r.rows[n.links.findIndex(t=>t.from===autumn.id&&t.regionalSeed===j+1)]![0]!.id)
      expect([seeds[0],seeds[2]]).toEqual(local.slice(0,2))
      expect([seeds[1],seeds[3]]).toEqual(points(s,c,5).rows.map(t=>t.id).filter(t=>local.slice(2).includes(t)).slice(0,2))
      expect(new Set(seeds).size).toBe(8)
      expect(seeds.every(t=>local.includes(t))).toBe(true)
      const pool=v.runs[0]!.entries.filter((_,j)=>j%4===i)
      expect(pool.map(t=>Math.floor(r.ids.indexOf(t.id)/4)).sort()).toEqual([0,1,2,3])
     }
    }
    for(const [i,run] of v.runs.entries())if(run.stage.kind==='swiss'){
     const pot=(t:string)=>{
      const index=r.ids.indexOf(t)
      if(p===1)return Math.floor(index/4)+1
      if(i===2)return index>=24?1:2
      return index>=16?Math.floor((index-16)/4)+1:3+Math.floor(v.runs[0]!.output.findIndex(a=>a.id===t)/4)
     }
     for(let j=0;j<8;j++)expect(pot(run.entries[j]!.id)+pot(run.entries[15-j]!.id)).toBe(i===2?3:5)
    }
   }
   if(p===0)expect(standings(c.league,c.facts).rating(r.ids[0]!)).toBe(1500)
  }
  Object.assign(s,settle(s,c.facts));markPeriods(year,s)
  validate(book)
 }
 expect(points(s,c).rows).toHaveLength(64)
 const next=rollover(s,c,defaults)
 expect(next.s.edition).toBe(10)
 expect(next.s.nodes[0]!.name).toContain('KCC10')
 expect(next.s.settled).toBe(0)
 expect(next.s.nodes.filter(n=>n.event)).toHaveLength(0)
},120000)

it('uses recent finishes even at zero points and keeps a stable draw when records match',()=>{
 const {s,c}=setup()
 const spring=s.nodes.find(n=>n.region==='r0'&&n.period===0)!
 const summer=s.nodes.find(n=>n.region==='r0'&&n.period===2)!
 s.settled=4
 for(const [i,v] of [spring,summer].entries()){
  v.event='tied'+i
  v.scale=[20,10]
  const ids=['t0','t1',i?'t3':'t2',i?'t2':'t3']
  const games=ids.slice(1).reverse().map((b,k)=>({a:'t0',b,bo:7,origin:'模拟' as const,stage:'knockout',match:'game'+k,offset:[0,0] as [number,number],y:1}))
  c.facts.set(v.event,{id:v.event,name:v.name,family:'composed',date:at,started:true,locked:false,done:true,champ:'t0',teams:[],results:games})
 }
 const stats=points(s,c)
 const rank=(t:string)=>stats.rows.findIndex(u=>u.id===t)
 expect(rank('t3')).toBeLessThan(rank('t2'))
 expect(stats.rows[rank('t2')]!.score).toBe(0)
 expect(points(structuredClone(s),c).rows).toEqual(stats.rows)
})
