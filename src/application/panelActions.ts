import type {SimulationConfig} from '../core/strength';
import type {Tournament} from '../domain/models';
import {drawRandom} from './playoffDraw';
import {prepareSimulation,prepareSimulationToMatch,undoSimulation} from './simulation';
import type {SeriesCommand} from './seriesActions';
import type {WorkspaceController} from '../components/ParticipantsPanel';

export type PanelStore=Pick<WorkspaceController,'blocked'|'reportError'|'error'> & Partial<Pick<WorkspaceController,'update'|'unsaved'>>;
export type BatchRequest={kind:'batch';scope:string;mode:'play'|'redo'|'target'|'undo';seed:number;at:string};
export type PanelRequest=BatchRequest
  | {kind:'strength';config:SimulationConfig;at:string}
  | {kind:'game-undo'|'game-next';at:string;seed:number}
  | {kind:'score';command:Extract<SeriesCommand,{kind:'record-winner'|'select-winner'}>;actor:string;reason:string;at:string};
export type PanelSave=(request:PanelRequest,baseline:string)=>Promise<boolean>;

// Reproduce the exact preview from a compact command instead of persisting tournament snapshots.
export function batchPreview(t:Tournament,request:BatchRequest,nativeRandom?:()=>number){
  const {scope,mode,seed,at}=request;
  const random=nativeRandom??drawRandom(seed);
  if(mode==='undo')return {next:undoSimulation(t,at),affectedMatchIds:t.simulation!.history.at(-1)!.affectedMatchIds,clearedMatchIds:[]};
  if(mode==='target')return prepareSimulationToMatch(t,scope,random,at);
  return prepareSimulation(t,scope,mode==='redo',random,at);
}
