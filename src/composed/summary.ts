import {compact,card} from '../flow/cardCache';
import {isCommitted} from '../infrastructure/liveWorkspace';
import {flowSummary} from '../flow/engine';
import type { CombinedEvent, ComposedEvent } from './model';
import { replayComposed } from './engine';
import { qualification } from './qualification';
import { champion } from '../core/engine';
import { replayGroupStage, groupMatchCompleted } from '../groupStage/engine';

export function combinedSummary(event:CombinedEvent):ReturnType<typeof card>|(ReturnType<typeof composedSummary>&{started:boolean}){
  if(event.kind==='flow-event')return isCommitted(event)&&compact.has(event)?compact.get(event)!:card(flowSummary(event));
  return {...composedSummary(event),started:event.actions.length>0};
}
export function combinedFormat(event:CombinedEvent){
  return event.kind==='flow-event'?'自由组合赛事':event.standalone?'独立小组赛':'组合赛事 · 小组赛 → 八强';
}
const summaries=new WeakMap<ComposedEvent,ReturnType<typeof calculate>>();
export function composedSummary(event:ComposedEvent){
  const previous=summaries.get(event);
  if(previous)return previous;
  const summary=calculate(event);
  if(isCommitted(event))summaries.set(event,summary);
  return summary;
}
function calculate(event: ComposedEvent) {
  const view = replayComposed(event), g = replayGroupStage(view.group), ties = view.tiebreaks.map(replayGroupStage), winner = view.tournament ? champion(view.tournament) : undefined;
  const groupDone = g.status === 'completed';
  const ranks = event.standalone && groupDone ? qualification(view) : undefined;
  const done = !!winner || (!!ranks && !ranks.error && ties.every(t => t.status === 'completed') && !ranks.pending.length);
  return { view, winner, done, groupDone, ranks, completed: g.tournament.matches.filter(m => groupMatchCompleted(view.group, g.tournament, m.id)).length + ties.reduce((n, t, i) => n + t.tournament.matches.filter(m => groupMatchCompleted(view.tiebreaks[i]!, t.tournament, m.id)).length, 0) + (view.tournament?.matches.filter(m => m.status === 'completed').length ?? 0),
    total: g.tournament.matches.length + ties.reduce((n, t) => n + t.tournament.matches.length, 0) + (view.tournament?.matches.length ?? (view.settings ? view.settings.format === 'single-elimination-8' ? 7 : 14 : 0)),
    stage: done ? '已完成' : event.standalone && groupDone ? '待加赛' : view.tournament ? '八强淘汰赛' : view.tiebreaks.length ? '循环加赛' : '小组赛' };
}
