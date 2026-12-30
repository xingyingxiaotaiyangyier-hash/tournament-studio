import type {Tournament} from '../domain/models'
export const choices=['只模拟所选','停在赛前','保留所选'] as const
export function quickPlan(t:Tournament,chosen:string[],mode:number){
 const live=t.matches.filter(m=>m.status==='ready'&&!m.result&&m.entryIds.every(Boolean))
 const set=new Set(chosen),picks=live.filter(m=>set.has(m.id))
 const todo=!picks.length?[]:mode===0?picks:mode===1?live.slice(0,live.indexOf(picks[0]!)):live.filter(m=>!set.has(m.id))
 return {live,picks,todo,target:mode===1?picks[0]?.id:undefined}
}
