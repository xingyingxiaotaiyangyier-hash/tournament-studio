import {periodError} from './time'
import type {Stores} from '../circuit/CircuitPage'
import {currentRaw,decodeBook,writeBook} from '../circuit/data'
import {withBrowserWrite,WORKSPACE_KEY,MULTISTAGE_KEY} from '../infrastructure/storageGate'
import {stageFlow} from '../application/useMultiStageWorkspace'
import {vault} from '../infrastructure/vault'
import {coreReader} from '../infrastructure/coreDatabase'
import type {Book} from '../circuit/league'
import type {FlowEvent} from '../flow/plan'
import {rememberFlow} from '../flow/engine'
import type {Computed} from '../flow/flow.worker'
import {linked} from './model'
import type {Workspace} from '../domain/models'
import type {MultiStageWorkspace} from '../domain/swissEvent'

export async function commit(input:Stores,raw:string|null,b:Book,flow?:FlowEvent,backup=''){
 const {store,multi}=input
 if([store,multi].some(s=>s.blocked||s.unsaved||s.needsMigration||s.migrationPending))throw Error('请先处理未保存的操作或存档迁移。')
 const accept=await withBrowserWrite(async port=>{
  if(port.getItem(WORKSPACE_KEY)!==store.rawSnapshot()||port.getItem(MULTISTAGE_KEY)!==multi.rawSnapshot()||currentRaw()!==raw)throw Error('数据已发生变化，请刷新后重试。')
  if(backup&&window.StudioVault)await vault().backup(Number(coreReader.getItem('revision')),backup)
  const done=flow?stageFlow(port,multi.rawSnapshot(),multi.state,flow):undefined
  writeBook(port,raw,b)
  return done
 })
 if(accept){accept();multi.reload()}
}
let last:{raw:string,book:Book}|undefined
export function reviewChange(before:Workspace|MultiStageWorkspace,after:Workspace|MultiStageWorkspace){
 const raw=currentRaw()
 if(!raw||!raw.includes('"systems"'))return
 if(last?.raw!==raw)last={raw,book:decodeBook(raw)}
 const b=last.book
 const all=(v:typeof before)=>'tournaments' in v?v.tournaments:[...v.events,...v.composedEvents??[]]
 const newer=new Map(all(after).map(e=>[e.id,e]))
 const impacted=new Set<string>()
 for(const e of all(before)){
  const next=newer.get(e.id)
  if(next===e||!linked(b,e.id))continue
  if(!next)throw Error('赛事体系仍引用「'+e.name+'」，请在体系设置中解除关联后再删除。')
  const history=(v:typeof e)=>'actions' in v?v.actions.length:v.matches.filter(m=>m.result).length
  if(JSON.stringify(e)===JSON.stringify(next))continue
  for(const s of b.systems??[]){
   const a=s.nodes.find(t=>t.event===e.id)
   if(a){
    const issue=periodError(s,a.period)
    if(issue)throw Error(issue)
   }
  }
  if(!history(e))continue
  for(const s of b.systems??[]){
   const origin=s.nodes.find(n=>n.event===e.id)
   if(!origin)continue
   for(const n of s.nodes)if(n.event&&n.period>origin.period&&n.links.some(l=>l.from===origin.id||l.alt===origin.id||l.kind==='points'||l.kind==='series'))
    impacted.add(n.name)
  }
 }
 if(impacted.size&&!window.confirm('变更上游赛果可能影响年度积分和下列赛事的资格。已确认的参赛名单和比分将保持冻结。继续修改？\n'+[...impacted].join('、')))throw Error('已取消关联变更')
}
export function simulate(e:FlowEvent,signal:AbortSignal,mode:'all'|'round'|'stage'='all'){
 return new Promise<FlowEvent>((res,rej)=>{
  const worker=new Worker(new URL('../flow/flow.worker.ts',import.meta.url),{type:'module'})
  function clean(){worker.terminate();signal.removeEventListener('abort',abort)}
  function abort(){clean();rej(Error('已暂停。已保存的比赛进度不变。'))}
  if(signal.aborted)return abort()
  signal.addEventListener('abort',abort)
  worker.onerror=()=>{clean();rej(Error('模拟中断，本届未写入'))}
  worker.onmessage=({data}:{data:Computed})=>{
   clean()
   if('error' in data)return rej(Error(data.error))
   rememberFlow(data.next,data.view)
   res(data.next)
  }
  worker.postMessage({event:e,action:{type:'play',mode,at:new Date().toISOString(),seed:crypto.getRandomValues(new Uint32Array(1))[0]}})
 })
}
