import {periodsOf} from '../circuit/periods'
import type {Book,Fact,Season} from '../circuit/league'
import type {System} from './model'

export function historyViews(b:Book,league:string|undefined,facts:Map<string,Fact>):System[]{
 const l=b.leagues.find(x=>x.id===league)
 if(!l)return []
 return l.seasons.flatMap((y,j)=>{
  if(!y.closed||b.systems?.some(a=>a.league===l.id&&a.season===y.id))return []
  const p=periodsOf(y)
  return [{id:'history/'+l.id+'/'+y.id,name:l.name,year:j+1,league:l.id,season:y.id,best:0,
    periods:p.map(t=>t.name||'历史赛事'),nodes:p.flatMap((t,i)=>t.items.map(item=>({
     id:'old/'+item.id,name:facts.get(item.id)?.name??'缺少原档',period:i,event:item.id,level:item.level,scale:[],links:[]
    })))}]
 })
}
export function activePeriod(s:System){
 return s.periods.findIndex((_,i)=>i>=(s.settled??0)&&s.nodes.some(n=>n.period===i))
}
export function periodError(s:System,i:number){
 if(s.settled===undefined||i===activePeriod(s))return ''
 return i<s.settled?'本期已结算，比赛只读。':'请先结算第 '+(activePeriod(s)+1)+' 期。'
}
export function markPeriods(y:Season,s:System){
 if(s.settled===undefined)return
 for(const p of y.periods??[]){
  if(!p.id.startsWith(s.id+'/'))continue
  if(Number(p.id.slice(s.id.length+1))>=s.settled)p.hold=true
  else delete p.hold
 }
}
export function settle(s:System,facts:Map<string,Fact>){
 const i=activePeriod(s)
 if(i<0||s.nodes.some(t=>t.period===i&&!facts.get(t.event??'')?.done))throw Error('请先完成本期所有赛事')
 return {...s,settled:i+1}
}
export function checkEdit(s:System,z:System){
 const k=s.settled??0
 const sealed=(x:System)=>JSON.stringify([x.periods.slice(0,k),x.nodes.filter(a=>a.period<k)])
 if(sealed(s)!==sealed(z))throw Error('已结算的时期和赛果不可修改。')
 for(const a of s.nodes){
  if(!a.event)continue
  const b=z.nodes.find(t=>t.id===a.id)
  if(b&&a.period!==b.period)throw Error('已创建比赛的所属期数已冻结。')
 }
 const live=activePeriod(s)
 if(live>=0&&s.nodes.some(n=>n.period===live&&n.event)&&z.settled===s.settled&&activePeriod(z)<live&&activePeriod(z)>=0)
  throw Error('本期已有赛事开赛，不能在此前插入计划。')
}
