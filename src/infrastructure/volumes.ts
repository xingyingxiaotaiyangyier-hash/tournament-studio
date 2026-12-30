import {decodeWorkspace} from './storage';
import {decodeMultiStageWorkspace} from './multiStageStorage';
import type {Workspace} from '../domain/models';
import type {MultiStageWorkspace} from '../domain/swissEvent';
import {WORKSPACE_KEY,MULTISTAGE_KEY} from './storageGate';
import {CIRCUITS} from './partitions';
import {expandSnapshot} from './coreDatabase';
import {vault} from './vault';
import {bundle,decodeBook,parseBundle} from '../circuit/data';
import type {Book} from '../circuit/league';

export type Collection={w:Workspace;m:MultiStageWorkspace;book:Book};
export async function recover(id?:number):Promise<Collection>{
 const rows=expandSnapshot(new Map(await vault().load(id)));
 return {w:decodeWorkspace(rows.get(WORKSPACE_KEY)??null),m:decodeMultiStageWorkspace(rows.get(MULTISTAGE_KEY)??null),book:decodeBook(rows.get(CIRCUITS)??null)};
}
// Each volume can be checked and appended independently. Children stay with their parent.
export function subset({w,m,book}:Collection,ids:Set<string>,withSeries=true):Collection{
 return {w:{...w,tournaments:w.tournaments.filter(t=>ids.has(t.id)),activeTournamentId:ids.has(w.activeTournamentId??'')?w.activeTournamentId:null},
  m:{...m,events:m.events.filter(e=>ids.has(e.id)),activeEventId:ids.has(m.activeEventId??'')?m.activeEventId:null,
   ...(m.groupStages?{groupStages:m.groupStages.filter(e=>ids.has(e.parentEventId))}:{}),
   ...(m.composedEvents?{composedEvents:m.composedEvents.filter(t=>ids.has(t.id)),activeComposedId:ids.has(m.activeComposedId??'')?m.activeComposedId:null}:{})},
  book:withSeries?book:{version:1,leagues:[],archive:[]}};
}
export function volumes(input:Collection,limit=32*1024*1024){
 const {w,m,book}=input,at=new Date().toISOString();
 const chunks:string[]=[],ids=new Set<string>();
 let bytes=0;
 function flush(){
  const v=subset(input,ids,false);
  const raw=bundle(v.w,v.m,v.book,at);
  parseBundle(raw);chunks.push(raw);ids.clear();bytes=0;
 }
 const related=new Map<string,number>();
 for(const child of m.groupStages??[])related.set(child.parentEventId,(related.get(child.parentEventId)??0)+new Blob([JSON.stringify(child)]).size);
 for(const t of [...w.tournaments,...m.events,...m.composedEvents??[]]){
  const size=new Blob([JSON.stringify(t)]).size+(related.get(t.id)??0);
  if(bytes&&bytes+size>limit)flush();
  ids.add(t.id);bytes+=size;
 }
 if(ids.size||!chunks.length)flush();
 if(book.leagues.length||book.archive.length){
  const only=subset(input,new Set());
  const raw=bundle(only.w,only.m,book,at);parseBundle(raw);chunks.push(raw);
 }
 return chunks;
}
