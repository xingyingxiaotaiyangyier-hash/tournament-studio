import { calculateSwissStandings } from '../core/swiss/standings';
import type { SwissStage } from '../domain/swiss';
import type { SwissEvent } from '../domain/swissEvent';
import type { MultiStageTournament } from '../domain/multiStage';
import type { EventStageProjection } from '../composed/stages';

export function swissFinished(source: SwissEvent, event: MultiStageTournament) {
  return source.standalone ? event.swiss.status === 'completed' : event.playoffs.status === 'completed';
}

export function swissFormat(source: SwissEvent) {
  const size = source.entries.length;
  return source.standalone ? '独立瑞士轮 · ' + size + ' 进 ' + size / 2 :
    size + ' 人瑞士轮 + ' + (size === 8 ? '四强' : '八强');
}

// Recompute from the journal after undo or corrections. Early qualifiers are
// visible in live standings but cannot be passed to another stage until sealed.
export function swissProjection(stage: SwissStage) {
  const qualifiers = stage.status !== 'completed' ? [] :
    calculateSwissStandings(stage.entries,stage.rounds,stage.rules)
      .filter(row=>row.status==='qualified')
      .sort((a,b)=>a.losses-b.losses)
      .map(row=>{
        const entry = stage.entries.find(e=>e.id===row.entryId)!;
        return {entryId:entry.id, participantId:entry.participantId, name:entry.displayName, wins:row.wins, losses:row.losses};
      });
  if (stage.status==='completed' && qualifiers.length!==stage.rules.qualifiersCount)
    throw new Error('瑞士轮晋级人数与规则不符');
  const projection: EventStageProjection = {
    id:stage.id, kind:'swiss', state:stage.status, dependencies:[], tournament:null,
    inputEntryIds:stage.entries.map(e=>e.id), configuration:structuredClone(stage.rules),
    advancement:{wins:stage.rules.winsToQualify, losses:stage.rules.lossesToEliminate, count:stage.rules.qualifiersCount},
    outputEntryIds:qualifiers.map(q=>q.entryId)
  };
  return {...projection, qualifiers};
}
