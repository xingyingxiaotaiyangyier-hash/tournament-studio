import type {FlowEvent} from './plan';
import type {FlowView} from './engine';
import type {TournamentEntry} from '../domain/models';

export type FlowCard={done:boolean;started:boolean;stage:string;winner?:TournamentEntry;completed:number;total:number};
export function card(v:FlowView):FlowCard{
 const {done,started,stage,winner,completed,total}=v;
 return {done,started,stage,winner,completed,total};
}
export const compact=new WeakMap<FlowEvent,FlowCard>();
// A cache entry only applies to the exact verified object from the native database.
// File imports, emergency checks and edits never use the fast loading path.
const warm=new Map<string,{raw:string;info:FlowCard}>();
export function primeCard(raw:string,info:FlowCard){
 if(typeof info?.stage!=='string'||typeof info.done!=='boolean'||!Number.isInteger(info.completed))return;
 const e=JSON.parse(raw);
 if(e.kind==='flow-event')warm.set(e.id,{raw,info});
}
export function claim(e:FlowEvent){
 const cached=warm.get(e.id);
 if(!cached||cached.raw!==JSON.stringify(e))return false;
 compact.set(e,cached.info);return true;
}
export function resetCards(){warm.clear()}
