import {quickSteps,flowSummary,appendFlow} from './engine'
import type {FlowEvent,QuickAction} from './plan'
import type {ComposedEvent,ComposedStep} from '../composed/model'
import {advance,replayComposed} from '../composed/engine'
import {drawRandom} from '../application/playoffDraw'

function* work(event:FlowEvent|ComposedEvent,a:QuickAction){
 if(event.kind==='flow-event'){
  const {task,next}=quickSteps(event,a)
  return {next,view:yield* task}
 }
 const steps:ComposedStep[]=[],random=drawRandom(a.seed)
 let view=replayComposed(event)
 for(const id of a.ids){
  const action={type:'simulate' as const,matchId:id,at:a.at,seed:Math.floor(random()*4294967296)}
  const step:ComposedStep=a.part?{type:'tiebreak',index:a.part-1,action}:{type:'group',action}
  view=advance(event,view,step)
  steps.push(step)
  if(steps.length<a.ids.length)yield steps.length
 }
 return {steps}
}
let paused=false,stop=false
self.onmessage=async({data})=>{
 if(data.cmd){paused=data.cmd==='pause';stop=data.cmd==='stop';return}
 const {event,action}:{event:FlowEvent|ComposedEvent,action:QuickAction}=data
 try{
  const task=work(event,action)
  let count=0,last=performance.now()
  for(;;){
   if(stop){
    if(!count){self.postMessage({cancel:true});return}
    const cut={...action,ids:action.ids.slice(0,count)}
    if(event.kind==='flow-event'){
      const next=appendFlow(event,cut)
      self.postMessage({next,view:flowSummary(next),count});return
    }
    const partial=work(event,cut)
    let r=partial.next()
    while(!r.done)r=partial.next()
    self.postMessage({...r.value,count});return
   }
   if(paused){await new Promise(r=>setTimeout(r,50));continue}
   const state=task.next()
   if(state.done){self.postMessage({...state.value,count:action.ids.length});return}
   count=state.value
   if(count===1||performance.now()-last>=45||action.ids.length<60){
    self.postMessage({progress:count})
    await new Promise(r=>setTimeout(r,action.ids.length<60?35:0))
    last=performance.now()
   }
  }
 }catch(e){self.postMessage({error:(e as Error).message})}
}
