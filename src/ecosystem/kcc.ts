import {spec} from '../flow/plan'
import {indices} from '../flow/placement'
import {shuffleWithSeed} from '../templates/large-knockout'
import type {Workspace} from '../domain/models'
import {node,link,validateSystem,type System,type Node} from './model'

export const namesKcc=['春季赛','挑战赛','夏季赛','季中赛','秋季赛','全球总决赛']
export const scales=[
 [40,25,15,10],[80,55,35,25,15,15,8,8],[70,45,30,20,10,10],
 [110,75,50,50,25,25,25,25],[100,70,50,35,20,20,10,10],[160,110,80,60,40,40,20,20]
]
export function scheduleKcc(s:System,w:Workspace,edition=1){
 const regions=(w.regions??[]).filter(r=>!r.archivedAt).map(r=>({r,ids:w.participants.filter(t=>t.regionId===r.id).map(t=>t.id)})).filter(x=>x.ids.length>=16)
 if(regions.length!==4||regions.some(r=>r.ids.length!==16))throw Error('此预设需要四个各 16 支战队的赛区。请检查队伍管理。')
 s.edition=edition
 s.settled=0
 s.periods=namesKcc.slice()
 const title='KCC'+edition+' · '
 const make=(p:number,plan:NonNullable<Node['plan']>,region='')=>{
  const v=node(title+region+namesKcc[p],p,plan)
  v.scale=scales[p]!.slice()
  v.level=p===5?'S+':p%2?'S':'A'
  v.late=false
  return v
 }
 const challenge=make(1,{size:16,stages:[spec('swiss'),spec('double')]})
 const mid=make(3,{size:32,stages:[spec('single')]})
 const world=make(5,{size:32,stages:[spec('group',4,2),{...spec('swiss'),invites:8},{...spec('swiss'),invites:8},spec('double')]})
 challenge.seedDraw='challenge';world.seedDraw='world'
 s.nodes=[challenge,mid,world]
 for(const {r,ids} of regions){
  const domestic=(p:number)=>{
   const autumn=p===4
   const v=make(p,{size:16,stages:[
    {...spec('group',autumn?4:2,autumn?2:4),cycles:autumn?2:1,priority:'WDH'},
    autumn?{...spec('double'),draw:false,placement:{method:'cross',cross:0}}:spec('double')
   ]},r.name)
   v.region=r.id
   v.links=[link('team',16,'',ids)]
   s.nodes.push(v)
   return v
  }
  const spring=domestic(0),summer=domestic(2),autumn=domestic(4)
  for(let j=1;j<=4;j++)challenge.links.push({...link('rank',1,spring.id),start:j,pot:j})
  mid.links.push(link('rank',8,summer.id))
  for(let seed=1;seed<=8;seed++){
   const byPoints=seed===2||seed===4
   world.links.push({...link(byPoints?'points':'rank',1,autumn.id),regionalSeed:seed,
    start:seed<=4?Math.ceil(seed/2):3,at:seed<=2?2:seed<=4?1:0,
    priority:seed>4?30:byPoints?20:10,pot:seed>4?seed-4:seed%2?1:2})
  }
 }
 s.nodes.sort((a,b)=>a.period-b.period)
 validateSystem(s)
}
// Swiss pairs seed i with 15-i. Incoming qualifiers precede direct invitations.
export function seedOrder(seed:number,stage:'challenge'|'first'|'second'){
 const mix=(start:number,n:number)=>shuffleWithSeed(indices(n).map(i=>start+i),(seed+Math.imul(2654435761,start+1))>>>0)
 if(stage==='second')return [...mix(8,4),...mix(12,4),...mix(0,8)]
 return (stage==='first'?[8,12,0,4]:[0,4,8,12]).flatMap(i=>mix(i,4))
}
export const seedNames=['秋季冠军','积分第一','秋季亚军','积分第二','秋季排名','秋季排名','秋季排名','秋季排名']
