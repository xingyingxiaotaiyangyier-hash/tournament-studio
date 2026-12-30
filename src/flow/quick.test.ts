import {it,expect} from 'vitest'
import {emptyWorkspace} from '../infrastructure/storage'
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage'
import {flowSummary,appendFlow,quickSteps,extendsRoster} from './engine'
import {quickPlan} from './quick'
import {spec,type QuickAction} from './plan'
import {node,link,createSystem,allocate,scopePeak,validateSystem,pendingStage,enroll} from '../ecosystem/model'
import {fillInvites,resolve,buildEvent,type Context} from '../ecosystem/results'
import {preserveComposed,insertComposed} from '../composed/storage'
import {bundle,parseBundle} from '../circuit/data'
import {newYear,assignPeak} from '../circuit/g2'
import type {Book} from '../circuit/league'

function fixture(late=false){
 const w=emptyWorkspace()
 w.participants=Array.from({length:64},(_,i)=>({id:'t'+i,name:'Team '+i,attributes:{},extensions:{}}))
 const {s,l}=createSystem('新体系',2027,w)
 const n=node('春季',0,{size:late?24:16,stages:[spec('group',4,2),...(late?[{...spec('swiss'),invites:8}]:[]),spec('double')]})
 n.late=late
 const ids=w.participants.map(t=>t.id)
 n.links=[link('team',16,'',ids.slice(0,16))]
 s.nodes=[n];scopePeak(s,l.seasons[0]!)
 const c:Context={w,m:emptyMultiStageWorkspace(),facts:new Map(),league:l}
 const e=buildEvent(s,n,c,'cup',1234)
 const action:QuickAction={type:'quick',at:e.createdAt,stage:0,part:0,ids:['A-1','B-3'],seed:435}
 return {s,c,n,e,action,ids}
}
it('selects exactly two cross-group matches, replays the same seeded results, and undoes both',()=>{
 const {e,action}=fixture()
 const next=appendFlow(e,action),q=flowSummary(next)
 const rows=q.runs[0]!.parts[0]!.matches
 expect(rows.filter(m=>m.result).map(m=>m.id)).toEqual(action.ids)
 const first=appendFlow(e,{...action,ids:['A-1']})
 expect(flowSummary(first).runs[0]!.parts[0]!.matches.find(t=>t.id==='A-1')).toEqual(rows.find(t=>t.id==='A-1'))
 const {task}=quickSteps(e,action)
 expect(task.next().value).toBe(1)
 expect(task.next().value).toEqual(q)
 const cold=flowSummary({...next,name:'冷启动'})
 expect(cold.runs[0]!.parts[0]!.matches).toEqual(rows)
 expect(flowSummary(appendFlow(next,{type:'undo',target:0,at:action.at})).completed).toBe(0)
 expect(()=>appendFlow(next,action)).toThrow()
 expect(()=>appendFlow(e,{...action,ids:['A-1','A-1']})).toThrow()
})
it('never touches completed or partial matches, stops before first selected and skips every protected match',()=>{
 const {e,action}=fixture()
 const partial=appendFlow(appendFlow(e,action),{type:'play',mode:'next',match:'A-2',at:action.at,seed:7})
 const t=flowSummary(partial).runs[0]!.parts[0]!
 const sel=['B-6','A-4']
 const q=quickPlan(t,sel,1)
 expect(q.target).toBe('A-4')
 const fast=flowSummary(appendFlow(partial,{...action,ids:q.todo.map(m=>m.id)})).runs[0]!.parts[0]!
 expect(quickPlan(fast,sel,1).todo).toHaveLength(0)
 const kept=quickPlan(t,sel,2)
 const after=flowSummary(appendFlow(partial,{...action,ids:kept.todo.map(m=>m.id)})).runs[0]!.parts[0]!
 expect(after.matches.filter(m=>!m.result).map(m=>m.id).sort()).toEqual(sel.sort())
 for(const m of t.matches.filter(m=>m.result))expect(after.matches.find(a=>a.id===m.id)).toEqual(m)
 expect(quickPlan(t,[],2).todo).toHaveLength(0)
 expect(()=>appendFlow(partial,{...action,ids:['A-2']})).toThrow()
})
it('stops at absent invites, blocks duplicate seats and resumes after save without altering earlier matches',()=>{
 const {s,n,c,e,ids}=fixture(true)
 const b:Book={version:2,systems:[s],leagues:[c.league],archive:[]}
 const all={type:'play',at:e.createdAt,mode:'all',seed:8} as const
 const prev=appendFlow(e,all)
 expect(flowSummary(prev).needs).toBe(1)
 n.freeze=prev.entries.map(t=>t.id);n.event=prev.id
 c.m=insertComposed(c.m,prev)
 enroll(b,s,n,e.createdAt);validateSystem(s)
 expect(pendingStage(n)).toBe(1)
 expect(parseBundle(bundle(c.w,c.m,b)).book).toEqual(b)
 n.links.push({...link('team',8,'',ids.slice(15,23)),at:1})
 expect(resolve(s,n,c).conflict).toBe(true)
 expect(()=>fillInvites(s,n,c)).toThrow()
 n.links[1]!.teams=ids.slice(16,24)
 const filled=fillInvites(s,n,c)
 expect(extendsRoster(prev,filled)).toBe(true)
 const wrong=structuredClone(filled);wrong.entries[0]!.displayName='覆盖原报名'
 expect(extendsRoster(prev,wrong)).toBe(false)
 const after={...c.m,composedEvents:[filled]}
 preserveComposed(c.m,after)
 n.freeze=filled.entries.map(p=>p.id)
 expect(parseBundle(bundle(c.w,after,b)).book).toEqual(b)
 const resumed=flowSummary(filled)
 expect(resumed.runs[1]!.entries).toHaveLength(16)
 expect(resumed.runs[1]!.parts[0]!.matches.some(m=>m.result)).toBe(false)
 expect(resumed.runs[0]!.parts[0]!.matches).toEqual(flowSummary(prev).runs[0]!.parts[0]!.matches)
 expect(flowSummary(appendFlow(filled,all)).completed).toBeGreaterThan(resumed.completed)
})
it('allocates regional slots using the previous final, without moving points slots',()=>{
 const {s,n}=fixture()
 const sources=['CN','EU','PAC','NA'].map((v,i)=>({...node(v,0,n.plan),prior:['q'+i]}))
 const target={...n,period:1,prior:['q3','q1','q0','q2'],links:[...sources.map(x=>link('rank',4,x.id)),link('points',2)]}
 const output=allocate({...s,nodes:sources},target)
 expect(output.links.map(l=>l.n)).toEqual([4,4,3,5,2])
})
it('limits GSL to unlocked opponents and keeps return legs distinct',()=>{
 const {s,n,c,action}=fixture()
 const stage=n.plan!.stages[0]!
 stage.kind='gsl'
 const gsl=buildEvent(s,n,c,'gsl',1)
 const t=flowSummary(gsl).runs[0]!.parts[0]!
 expect(quickPlan(t,[],0).live).toHaveLength(8)
 expect(()=>appendFlow(gsl,{...action,ids:['A-3']})).toThrow()
 const games=appendFlow(gsl,{...action,ids:['A-1','A-2']})
 const next=flowSummary(games).runs[0]!.parts[0]!
 expect(quickPlan(next,[],0).live.filter(m=>m.id.startsWith('A')).map(m=>m.id)).toEqual(['A-3','A-4'])
 stage.kind='group';stage.cycles=2
 const double=buildEvent(s,n,c,'double',2)
 const replay=flowSummary(appendFlow(double,{...action,ids:['A-1-return']}))
 expect(replay.runs[0]!.parts[0]!.matches.filter(m=>m.result).map(m=>m.id)).toEqual(['A-1-return'])
})
it('64-team double round robin: preserve two matches through 190 simulations and restore in one undo',()=>{
 const {s,n,c,action,ids}=fixture()
 n.plan={size:64,stages:[{...spec('group',16,2),cycles:2}]}
 n.links=[link('team',64,'',ids)]
 const cup=buildEvent(s,n,c,'big',1234)
 const t=flowSummary(cup).runs[0]!.parts[0]!
 const batch=quickPlan(t,['B-2','P-3-return'],2)
 const next=appendFlow(cup,{...action,ids:batch.todo.map(m=>m.id)})
 expect(flowSummary(next).completed).toBe(190)
 expect(flowSummary(appendFlow(next,{type:'undo',target:0,at:action.at})).completed).toBe(0)
},30000)
it('G2+ draws one global annual peak among the top 16 eligible teams only over 10000 seasons',()=>{
 const ids=Array.from({length:64},(_,i)=>'t'+i)
 const init=Object.fromEntries(ids.map((id,i)=>[id,1300+i*6]))
 let hits=0
 for(let i=0;i<10000;i++){
  const y=newYear('pool'+i,init)
  const roster=assignPeak(y,ids.slice(0,32))
  const chosen=Object.keys(roster.teams).filter(id=>roster.teams[id]!.P)
  if(chosen.length){hits++;if(chosen.length>1||!ids.slice(16,32).includes(chosen[0]!))throw Error('巅峰越界')}
 }
 console.log('10000 seasons peak hits',hits)
 expect(hits).toBeGreaterThan(7600);expect(hits).toBeLessThan(8200)
},30000)
