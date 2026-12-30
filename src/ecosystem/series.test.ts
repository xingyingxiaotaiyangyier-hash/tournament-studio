import {it,expect} from 'vitest'
import {emptyWorkspace} from '../infrastructure/storage'
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage'
import {validate} from '../circuit/data'
import {stableLeague,standings,type Fact,type Book} from '../circuit/league'
import {spec} from '../flow/plan'
import {project,defaults,movePeriod,syncSeason,rollover} from './series'
import {periodsOf} from '../circuit/periods'
import {link,validateSystem} from './model'
import {resolve} from './results'

function setup(){
 const w=emptyWorkspace(),m=emptyMultiStageWorkspace()
 const l=stableLeague('历届'),y=l.seasons[0]!
 const ids=['a','b','c','d']
 w.participants=ids.map(id=>({id,name:id,attributes:{},extensions:{}}))
 l.initial={a:1600,b:1450,d:1750}
 const date='2026-01-01T00:00:00.000Z'
 const facts=new Map<string,Fact>()
 for(const id of ['a1','b1']){
  y.items.push({id,level:'S',manual:false,half:16,date,star:id==='a1'})
  facts.set(id,{id,name:id,champ:'a',family:'legacy',started:true,locked:false,done:true,date,teams:ids.map(id=>({id,entry:id,name:id,form:0,r:1500})),results:[{a:'a',b:'b',bo:5,origin:'模拟',stage:'k',match:'m',offset:[0,0],y:1}]})
 }
 const original:Book={version:2,leagues:[l],archive:[]}
 const b=project(original,'series/'+l.id,facts,m)
 const s=b.systems![0]!
 const c={w,m,league:b.leagues[0]!,facts}
 return {b,s,c,original}
}
it('projects an existing series once without rewriting source or changing standings',()=>{
 const {c,b,s,original}=setup()
 expect(original.systems).toBeUndefined()
 expect(original.leagues[0]!.seasons[0]!.periods).toBeUndefined()
 expect(standings(c.league,c.facts).rating('a')).toEqual(standings(original.leagues[0]!,c.facts).rating('a'))
 expect(project(b,s.id,c.facts,c.m)).toBe(b)
 expect(validate(b)).toBe(b)
})
it('preserves flags through moves and removes only the selected item',()=>{
 const {s,c}=setup(),season=c.league.seasons[0]!
 const {order,next}=movePeriod(s,0,1)
 const moved=syncSeason(season,s,next,16,order)
 expect(moved.items.map(i=>i.id)).toEqual(['b1','a1'])
 expect(moved.items[1]!.star).toBe(true)
 const rest=syncSeason(moved,next,{...next,nodes:next.nodes.slice(0,1)},16)
 expect(rest.items.map(i=>i.id)).toEqual(['a1'])
 expect(c.facts.size).toBe(2)
})
it('combines concurrent events without leaking results and respects promotion dependencies',()=>{
 const {s,c}=setup()
 const next=structuredClone(s)
 next.nodes[1]!.period=0
 const y=syncSeason(c.league.seasons[0]!,s,next,16)
 expect(periodsOf(y)[0]!.items).toHaveLength(2)
 expect(standings({...c.league,seasons:[y]},c.facts).bases.get('b1')!.get('a')).toBe(1600)
 s.nodes[1]!.plan={size:4,stages:[spec('single')]}
 s.nodes[1]!.links=[link('rank',1,s.nodes[0]!.id)]
 expect(()=>movePeriod(s,0,1)).toThrow()
})
it('lets strength qualification include first-time and idle teams',()=>{
 const {s,c}=setup(),n=s.nodes[0]!
 n.plan={size:4,stages:[spec('single')]}
 n.links=[link('series',4)]
 expect(resolve(s,n,c).ids).toEqual(['d','a','c','b'])
})
it('copies a new schedule with fresh IDs, no results or stale seats, and retains manual invitations',()=>{
 const {s,c}=setup()
 for(const n of s.nodes)n.plan={size:4,stages:[spec('single')]}
 s.nodes[0]!.links=[link('team',4,'',['a','b','c','d'])]
 s.nodes[1]!.links=[link('rank',4,s.nodes[0]!.id)]
 const {s:z,l}=rollover(s,c,defaults)
 expect(z.nodes[0]!.links[0]!.teams).toHaveLength(4)
 expect(z.nodes[1]!.links[0]!.from).toBe(z.nodes[0]!.id)
 expect(z.nodes.every(n=>!n.freeze&&!n.event)).toBe(true)
 expect(l.seasons[0]!.closed).toBe(true);expect(l.seasons[1]!.items).toHaveLength(0)
 expect(validateSystem(z)).toBe(z)
 expect(s.nodes[0]!.event).toBe('a1')
})
it('can reset ratings, replace auto slots, skip rules and start a blank season',()=>{
 const {s,c}=setup()
 expect(()=>rollover(s,c,defaults)).toThrow()
 expect(rollover(s,c,{...defaults,schedule:false}).s.nodes).toHaveLength(0)
 for(const n of s.nodes)n.plan={size:4,stages:[spec('single')]}
 const {s:z,l}=rollover(s,c,{...defaults,natural:false,strength:false,levels:false,rules:false,roster:true})
 expect(z.nodes[0]!.links[0]!.teams).toEqual(['a','b','c','d'])
 expect(z.nodes[0]!.level).toBe('A');expect(z.nodes[0]!.scale).toEqual([])
 expect(l.seasons[0]!.mode).toBe('off')
 expect(standings(l,c.facts).rating('a')).toBe(1600)
 expect(validate({version:2,leagues:[l],systems:[s,z],archive:[]})).toBeTruthy()
})
