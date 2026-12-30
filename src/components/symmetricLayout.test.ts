import {it,expect} from 'vitest'
import {buildSymmetricLayout} from './SymmetricBracket'
import {spec,knockout} from '../flow/plan'
import {singleElimination} from '../templates/large-knockout'
for(const size of [16,32] as const)for(const type of ['flow','classic','qualifier']){
 it(type+' '+size+' has one distinct reachable card per match',()=>{
  const partial=type==='qualifier'
  const template=type==='classic'?singleElimination(size):knockout(size,spec('single',1,partial?8:1))
  const snapshot=JSON.stringify(template)
  const {places,lines}=buildSymmetricLayout(template,partial)
  expect(JSON.stringify(template)).toEqual(snapshot)
  expect(places.length).toBe(size-(partial?8:1))
  expect(new Set(places.map(p=>p.id))).toEqual(new Set(template.matches.map(m=>m.id)))
  for(const [i,p] of places.entries()){
   expect(places.slice(0,i).some(q=>Math.abs(q.x-p.x)<210&&Math.abs(q.y-p.y)<96)).toBe(false)
   const prev=template.matches.find(m=>m.id===p.id)!.sources.flatMap(s=>s.kind==='match-result'?[s.matchId]:[])
   expect(lines.filter(l=>l.target===p.id).map(l=>l.source)).toEqual(prev)
   if(prev.length)expect(p.y).toBe(prev.reduce((n,id)=>n+places.find(q=>q.id===id)!.y,0)/2)
  }
 })
}
