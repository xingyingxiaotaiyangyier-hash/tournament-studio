import {markPeriods} from './time'
import {analyze,spec,type Plan} from '../flow/plan'
import {validatePlacement} from '../flow/placement'
import {stableLeague,stableSeason,stableHalf,newSeason,type League,type Book,type Level} from '../circuit/league'
import {newYear,assignPeak} from '../circuit/g2'
import {periodsOf,withPeriods} from '../circuit/periods'
import type {Workspace} from '../domain/models'

export const types={team:'指定队伍 / 手动邀请',rank:'赛事最终排名',output:'阶段晋级名单',group:'各组指定名次',winner:'比赛胜者',loser:'比赛败者',points:'年度积分',series:'当前实力排名',previous:'上届赛事成绩'}
export const policies={next:'原排名顺延',points:'按年度积分递补',region:'同赛区顺延',other:'转移到其他赛事',manual:'手动指定',hold:'保留空缺'}
export type Link={regionalSeed?:number;kind:keyof typeof types,from:string,at:number,start:number,n:number,stage:number,match:string,teams:string[],policy:keyof typeof policies,alt:string,pot:number,priority:number}
export type Node={region?:string;seedDraw?:'challenge'|'world';late?:boolean;dynamic?:boolean;id:string,name:string,period:number,plan?:Plan,event?:string,links:Link[],scale:number[],level:Level,freeze?:string[],prior?:string[],draw?:'random'|'seed'|'strength'|'region'|'preset',published?:string[][]}
export type System={settled?:number;edition?:number;pool?:boolean;id:string,name:string,league:string,season:string,year:number,periods:string[],nodes:Node[],best:number,ties?:string[],archived?:boolean}
export const uid=()=>crypto.randomUUID()
export const defaultPlan=():Plan=>({size:16,stages:[spec('group',4,2),spec('double')]})
export function worldPlan():Plan{return {size:32,stages:[{...spec('group',8,3),priority:'WDH',byeFirst:true},spec('swiss'),spec('swiss'),spec('double')]}}
export const defaultScale=[100,70,50,40,20,20,20,20]
export const node=(name:string,period:number,plan?:Plan):Node=>({...(plan?.stages.some(a=>a.invites)?{late:true}:{}),id:uid(),name,period,plan,scale:[...defaultScale],links:[],level:'A',draw:'preset'})
export const link=(kind:Link['kind'],n:number,from='',teams:string[]=[]):Link=>({kind,n,from,teams,start:1,at:0,stage:0,match:'',pot:0,alt:'',priority:kind==='points'?20:10,policy:'next'})
export const linked=(b:Book,id:string)=>b.systems?.some(s=>s.nodes.some(n=>n.event===id))
export function capacities(plan:Plan){return analyze(plan).rows.map(r=>r.direct)}
const integer=(i:number,a=0,b=99999)=>Number.isInteger(i)&&i>=a&&i<=b
const ok=(v:string)=>typeof v==='string'&&v.trim()&&v.length<=300
function requireOK(v:unknown,why='赛事体系数据格式有误'){if(!v)throw Error(why)}
export function validateSystem(s:System){
 requireOK(s.pool===undefined||typeof s.pool==='boolean')
 requireOK(typeof s.archived==='boolean'||s.archived===undefined)
 requireOK(ok(s.name)&&ok(s.id)&&ok(s.league)&&ok(s.season)&&integer(s.year,1,9999)&&integer(s.best)&&Array.isArray(s.periods)&&s.periods.length&&s.periods.every(ok)&&Array.isArray(s.nodes))
 requireOK(new Set(s.nodes.map(n=>n.id)).size===s.nodes.length)
 if(s.ties)requireOK(Array.isArray(s.ties)&&s.ties.every(ok))
 requireOK(s.settled===undefined||integer(s.settled,0,s.periods.length))
 requireOK(s.edition===undefined||integer(s.edition,1))
 const used=new Set<string>()
 for(const n of s.nodes){
  requireOK((n.late===undefined||typeof n.late==='boolean')&&(n.dynamic===undefined||typeof n.dynamic==='boolean'))
  requireOK(ok(n.name)&&ok(n.id)&&integer(n.period,0,s.periods.length-1)&&Array.isArray(n.scale)&&n.scale.every(x=>integer(x))&&Array.isArray(n.links))
  requireOK(['S+','S','A','B','C','D','不计分'].includes(n.level))
  if(n.event){requireOK(ok(n.event)&&!used.has(n.event),'同届赛事已加入体系');used.add(n.event)}
  if(n.freeze)requireOK(n.freeze.every(ok))
  if(n.prior)requireOK(n.prior.every(ok))
  if(n.published)requireOK(n.published.every(row=>row.length&&row.every(ok))&&new Set(n.published.flat()).size===n.published.flat().length)
  requireOK(!n.draw||['preset','random','region','strength','seed'].includes(n.draw))
  if(n.freeze)requireOK(n.plan&&(n.freeze.length===n.plan.size||n.late&&analyze(n.plan).rows.some((r,i)=>i&&r.direct&&r.start===n.freeze!.length))&&new Set(n.freeze).size===n.freeze.length)
  if(n.plan)requireOK(n.plan.stages.every(r=>typeof r.draw==='boolean'&&['single','double','group','gsl','swiss'].includes(r.kind)))
  if(!n.plan){requireOK(n.event&&!n.links.length);continue}
  const plan=analyze(n.plan)
  requireOK(!plan.error,plan.error)
  n.plan.stages.forEach((st,j)=>{if(st.placement)validatePlacement(st.placement,plan.rows[j]!.input)})
  requireOK(n.region===undefined||ok(n.region))
  requireOK(!n.seedDraw||n.seedDraw==='world'&&plan.rows.map(r=>r.direct).join()==='16,8,8,0'||n.seedDraw==='challenge'&&plan.rows[0]?.input===16,'请保留分档赛事所需的阶段人数')
  const left=capacities(n.plan)
  for(const l of n.links){
   requireOK(Object.hasOwn(types,l.kind)&&Object.hasOwn(policies,l.policy)&&integer(l.at,0,left.length-1)&&integer(l.start,1,256)&&integer(l.n,1,64)&&integer(l.stage)&&integer(l.priority)&&integer(l.pot,0,64)&&Array.isArray(l.teams)&&l.teams.every(ok)&&typeof l.from==='string'&&typeof l.alt==='string'&&typeof l.match==='string')
   if(l.regionalSeed!==undefined)requireOK(integer(l.regionalSeed,1,8)&&l.n===1&&s.nodes.some(a=>a.id===l.from&&a.period<n.period&&a.region),'请先完成分赛区资格设置')
   left[l.at]=left[l.at]!-l.n
   requireOK(left[l.at]!>=0,n.name+' 第 '+(l.at+1)+' 阶段超出 '+(-left[l.at]!)+' 个席位')
   if(['output','rank','group','winner','loser'].includes(l.kind))requireOK(s.nodes.some(f=>f.id===l.from&&f.period<n.period),'来源赛事必须在目标赛事之前，不能循环或同期晋级。')
   if(l.kind==='previous')requireOK(s.nodes.some(f=>f.id===l.from),'请指定上届来源')
   if(l.policy==='other')requireOK(s.nodes.some(f=>f.id===l.alt&&f.period<n.period),'递补来源必须在更早时期。')
   if(l.kind==='team')requireOK(l.teams.length===l.n&&new Set(l.teams).size===l.n,'请检查指定队伍和名额')
  }
 }
 return s
}
export function blueprint(s:System,carry=true){
 const ids=new Map(s.nodes.map(n=>[n.id,uid()]))
 return {...s,settled:0,id:uid(),ties:undefined,archived:false,nodes:s.nodes.map(n=>({...n,id:ids.get(n.id)!,event:undefined,freeze:undefined,published:undefined,prior:undefined,links:n.links.filter(l=>carry||l.kind!=='team').map(l=>({...l,from:ids.get(l.from)??'',alt:ids.get(l.alt)??'',teams:carry?l.teams:[]}))}))}
}
export function createSystem(name:string,year:number,_w:Workspace,league?:League){
 const l=structuredClone(league??stableLeague(name))
 const season=l.seasons.at(-1)!
 const s:System={pool:!season.items.length,id:uid(),name,year,league:l.id,season:season.id,best:0,periods:['赛区选拔','外卡资格','全球总决赛'],nodes:[]}
 if(!season.g2&&!season.stable){
   if(season.items.length)throw Error('请先在系列赛中结束旧赛季，再关联稳定版。')
   season.stable=true
   if(season.mode==='event')season.mode='season'
   l.half=stableHalf
 }
 l.lineage.push(uid())
 return {s,l}
}
export function nextSystem(s:System,l:League,w:Workspace,ranks:Map<string,string[]>,stable=true){
 const old=l.seasons.at(-1)!
 if(s.nodes.some(a=>!a.plan))throw Error('请先设置外部赛事的跨年赛制。')
 if(s.season!==old.id||old.closed)throw Error('该系列已进入下一赛年，请从最新赛年复制。')
 const n=stable||old.stable?stableSeason(l):newSeason(l.seasons.length+1,old.mode)
 const initial=Object.fromEntries(w.participants.map(t=>[t.id,l.initial[t.id]??1500]))
 if(!n.stable)n.g2=newYear(l.id+'/'+n.id,initial,old.g2)
 const next:System={...blueprint(s),pool:s.pool??true,season:n.id,year:s.year+1}
 if(s.edition){
   next.edition=s.edition+1
   next.nodes.forEach(z=>z.name=z.name.replace(/^KCC\d+ · /,'KCC'+next.edition+' · '))
 }
 next.nodes.forEach((z,j)=>z.prior=ranks.get(s.nodes[j]!.id))
 for(const z of next.nodes)if(z.dynamic){
  const allocation=allocate(next,z)
  if(allocation.error)throw Error(z.name+' · '+allocation.error)
  z.links=allocation.links
 }
 scopePeak(next,n)
 return {s:validateSystem(next),l:{...l,half:n.stable&&!old.stable?stableHalf:l.half,lineage:[...l.lineage,uid()],seasons:[...l.seasons.slice(0,-1),{...old,closed:true},n]}}
}
export function pendingStage(n:Node){
 if(!n.late||!n.plan||!n.freeze||n.plan.size===n.freeze.length)return -1
 return analyze(n.plan).rows.findIndex(r=>r.start+r.direct>n.freeze!.length)
}
export function systemPool(s:System){
 return [...new Set(s.nodes.flatMap(n=>[...n.freeze??[],...n.links.flatMap(l=>l.kind==='team'?l.teams:[])]))]
}
export function scopePeak(s:System,y:League['seasons'][number]){
 if(!y.g2||y.closed||y.items.length||s.nodes.some(n=>n.event)||s.pool===undefined)return
 y.g2=assignPeak(y.g2,s.pool?systemPool(s):Object.keys(y.g2.teams))
}
// Rank source tournaments by their best finisher in the previous target event.
// Unranked regions retain source order. Only first-stage rank links share seats.
export function allocate(s:System,n:Node){
 const sources=n.links.flatMap((l,i)=>l.at===0&&l.kind==='rank'&&l.start===1?[{l,i}]:[])
 const seats=sources.reduce((a,b)=>a+b.l.n,0)
 const base=Math.max(1,Math.floor(seats/(sources.length||1))-1)
 const list=sources.map(({l,i})=>{
  const source=s.nodes.find(a=>a.id===l.from)
  const roster=new Set(source?.prior??source?.links.flatMap(k=>k.kind==='team'?k.teams:[])??[])
  const rank=n.prior?.findIndex(t=>roster.has(t))??-1
  return {i,rank:rank<0?Infinity:rank,capacity:source?.plan?.size??64,count:base}
 }).sort((a,b)=>a.rank-b.rank||a.i-b.i)
 let left=seats-base*list.length
 // 16 seats across four regions: 3 guaranteed, then 2 / 1 / 1 / 0.
 const bonus=list.length===1?[0]:[0,0,...list.slice(1,-1).map((_,i)=>i+1)]
 for(const j of bonus)if(left&&list[j]&&list[j]!.count<list[j]!.capacity){list[j]!.count++;left--}
 while(left>0){
  const free=list.filter(x=>x.count<x.capacity)
  if(!free.length)break
  for(const x of free)if(left){x.count++;left--}
 }
 const links=n.links.map((l,j)=>{const pick=list.find(x=>x.i===j);return pick?{...l,n:pick.count}:l})
 return {links,list,seats,base,error:left||list.some(x=>x.capacity<x.count)?'来源赛事可用席位不足':''}
}
export function enroll(b:Book,s:System,n:Node,date:string){
 const l=b.leagues.find(x=>x.id===s.league)!,season=l.seasons.find(z=>z.id===s.season)!
 if(!season||season.closed)throw Error('该赛年已结束或不存在')
 if(l.seasons.some(y=>y.items.some(it=>it.id===n.event)))return
 const p=periodsOf(season)
 const id=s.id+'/'+n.period
 let t=p.find(a=>a.id===id)
 if(!t){
   t={id,name:s.periods[n.period]!,half:l.half,items:[]}
   const i=p.findIndex(a=>a.id.startsWith(s.id+'/')&&Number(a.id.split('/').at(-1))>n.period)
   p.splice(i<0?p.length:i,0,t)
 }
 t.items.push({id:n.event!,date,level:n.level,half:t.half,manual:l.manual})
 Object.assign(season,withPeriods(season,p))
 markPeriods(season,s)
 l.lineage.push(uid())
}
export function seedWorld(s:System,w:Workspace){
 s.periods=['春季赛','季中赛','夏季赛','全球总决赛']
 const rosters=(w.regions??[]).filter(r=>!r.archivedAt).map(r=>({name:r.name,ids:w.participants.filter(p=>p.regionId===r.id).map(p=>p.id)})).filter(t=>t.ids.length>=16)
 const mid=node('全球季中赛',1,{size:32,stages:[spec('single')]})
 mid.level='S';mid.scale=defaultScale.map(v=>2*v)
 const world=node('全球总决赛',3,worldPlan())
 world.scale=[];world.level='S+'
 for(let j=0;j<4;j++){
  const group=rosters.length>=4?rosters[j]:undefined
  const teams=group?.ids.slice(0,16)??(w.participants.length>=64?w.participants.slice(16*j,16*j+16).map(p=>p.id):[])
  const prefix=group?.name??['中国','太平洋','欧洲','美洲'][j]
  const a=node(prefix+'春季赛',0,defaultPlan()),b=node(prefix+'夏季赛',2,defaultPlan())
  if(teams.length){a.links=[link('team',16,'',teams)];b.links=[link('team',16,'',teams)]}
  b.scale=defaultScale.map(v=>Math.round(v*1.5))
  mid.links.push(link('rank',8,a.id));world.links.push(link('rank',6,b.id))
  s.nodes.push(a,b)
 }
 world.links.push(link('points',8))
 s.nodes.push(mid,world)
 s.nodes.sort((a,b)=>a.period-b.period)
}
export function seedKCC(s:System,w:Workspace){
 const groups=new Map<string,string[]>()
 for(const p of w.participants){const k=p.regionId||'';if(!groups.has(k))groups.set(k,[]);groups.get(k)!.push(p.id)}
 const eligible=[...groups].filter(([id,a])=>id&&a.length>=8).sort((a,b)=>b[1].length-a[1].length).slice(0,4)
 const ids=w.participants.map(t=>t.id)
 const count=(eligible.length===4?eligible.every(([,a])=>a.length>=16):ids.length>=64)?16:8
 const final=node('KCC 全球总决赛',2,defaultPlan());final.level='S+';final.scale=[]
 const wc=node('外卡资格赛',1,{size:8,stages:[spec('double')]});wc.scale=[]
 for(let j=0;j<4;j++){
  const g=eligible.length===4?eligible[j]:undefined
  const name=g?w.regions?.find(r=>r.id===g[0])?.name:undefined
  const a=node((name||['中国','太平洋','欧洲','美洲'][j])+'选拔赛',0,count===16?defaultPlan():wc.plan)
  const group=g?g[1].slice(0,count):ids.length>=32?ids.slice(j*count,(j+1)*count):[]
  if(group.length)a.links.push(link('team',count,'',group))
  const n=[4,3,3,2][j]!
  final.links.push(link('rank',n,a.id))
  wc.links.push({...link('rank',2,a.id),start:5})
  s.nodes.push(a)
 }
 final.links.push(link('points',2),link('rank',2,wc.id))
 s.nodes.push(wc,final)
}
