import {appendFlow,flowSummary,type FlowView} from './engine';
import type {Action,FlowEvent} from './plan';

export type Computed={next:FlowEvent;view:FlowView}|{error:string};
self.onmessage=({data}:{data:{event:FlowEvent;action:Action}})=>{
  try{
    const next=appendFlow(data.event,data.action);
    self.postMessage({next,view:flowSummary(next)});
  }catch(error){self.postMessage({error:(error as Error).message})}
};
