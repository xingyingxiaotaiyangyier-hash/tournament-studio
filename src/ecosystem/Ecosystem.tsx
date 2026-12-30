import {useMemo,useRef,useState,useEffect} from 'react'
import {activePeriod,markPeriods,historyViews,periodError,settle,checkEdit} from './time'
import {scheduleKcc} from './kcc'
import {RegionalTable,QualifierTable} from './RegionalTable'
import {useBook} from '../circuit/data'
import {Participants} from './Participants'
import {SeriesStats,SeriesSettings} from './SeriesStats'
import {project,defaults,rollover,syncSeason,movePeriod,type Inherit} from './series'
import {weights,type Book,type League} from '../circuit/league'
import {factsFor,applyMulti,ratingConfig} from '../circuit/facts'
import {configureSimulation} from '../application/strengthSettings'
import {standings,type Fact} from '../circuit/league'
import type {Stores} from '../circuit/CircuitPage'
import {FlowCreation,readPresets} from '../flow/FlowCreation'
import {flowSummary} from '../flow/engine'
import {labels,type FlowEvent} from '../flow/plan'
import {shortcuts} from '../flow/QuickBuild'
import {Modal} from '../components/Modal'
import {downloadJson} from '../infrastructure/download'
import {commit,simulate} from './storage'
import {uid,defaultPlan,worldPlan,blueprint,createSystem,seedKCC,seedWorld,validateSystem,enroll,node,capacities,type System,type Node} from './model'
import {scopePeak,pendingStage} from './model'
import {SeatControls,PeakSettings} from './SeasonControls'
import {fillInvites,resolve,eventOf,nm,points,ranking,bands,buildEvent,type Context} from './results'
import {Graph,desc,source,icon} from './Graph'
import {Badge,I} from './icons'
import {Rules} from './Rules'
import './eco.css'

const err=(e:unknown)=>(e as Error).message
const names=['赛季赛程','晋级关系图','参赛资格','年度积分','历史记录','设置','战队排名']
const modeNames={preset:'按预设抽签',seed:'种子排序',random:'随机抽签',strength:'基础实力分档',region:'同赛区规避'}
const compare=(a:Node,b:Node)=>a.period-b.period
const yearNow=()=>new Date().getFullYear()
type Props=Stores&{rememberBatch:(ids:string[])=>void;selected:string;select:(id:string)=>void;open:(key:string)=>void;circuit:(id:string)=>void}
export function Ecosystem(props:Props){
 const {store,multi,selected,select,open,circuit}=props
 const {book:base,raw}=useBook(),w=store.state,m=multi.state
 const original=base.systems?.find(t=>t.id===selected)
 const owner=base.leagues.find(l=>original?l.id===original.league:'series/'+l.id===selected||selected.startsWith('history/'+l.id+'/'))
 const [inherit,optionsFor]=useState<Inherit>(defaults)
 const [fold,collapse]=useState<number[]>([])
 const [unfold,expand]=useState<number[]>([])
 const [targetHalf,adjust]=useState(16)
 const [tab,page]=useState(0),[target,aim]=useState(''),[dialog,show]=useState(''),[note,tell]=useState(''),[busy,lock]=useState(false)
 const full=dialog==='existing'
 const facts=useMemo(()=>{
  if(full)return factsFor(w,m,base.archive)
  const ids=new Set(owner?owner.seasons.flatMap(y=>y.items.map(i=>i.id)):[])
  for(const sys of base.systems??[])if(owner?sys.league===owner.id:sys.season===base.leagues.find(l=>l.id===sys.league)?.seasons.at(-1)?.id||sys.archived)for(const a of sys.nodes)if(a.event)ids.add(a.event)
  const keep=(a:{id:string})=>ids.has(a.id)
  return factsFor({...w,tournaments:w.tournaments.filter(keep)},{...m,events:m.events.filter(keep),composedEvents:m.composedEvents?.filter(keep)},base.archive.filter(keep))
 },[w,m,base,full,owner])
 const book=useMemo(()=>{
  const x=project(base,selected.startsWith('history/')?'series/'+owner?.id:selected,facts,m)
  return {...x,systems:x.systems?.map(t=>{
   if(t.settled!==undefined||t.league!==owner?.id)return t
   const pending=t.nodes.filter(a=>!facts.get(a.event??'')?.done)
   return {...t,settled:Math.min(t.periods.length,...pending.map(a=>a.period),...(!t.nodes.length?[0]:[]))}
  })}
 },[base,selected,facts,m,owner])
 const list=book.systems??[]
 const seasons=useMemo(()=>[...historyViews(book,owner?.id,facts),...list.filter(a=>a.league===owner?.id)].sort((a,b)=>a.year-b.year),[book,owner,facts])
 const s=seasons.find(a=>a.id===selected)
 const [name,title]=useState(''),[year,date]=useState(yearNow),[example,seed]=useState(1),[template,load]=useState<System>()
 const [draft,edit]=useState<Node>(),[at,rule]=useState(0),[q,search]=useState(''),[ref,pick]=useState(''),[period,setPeriod]=useState(0)
 const [periods,divide]=useState(''),[best,limit]=useState(0),[carry,include]=useState(true),[archive,toggle]=useState(false)
 const [batch,queue]=useState<string[]>([]),abort=useRef<AbortController|null>(null)
 const [resume,remember]=useState<string[]>([])
 // Save only pending IDs, never results. Resuming always requires an explicit click.
 const queueKey='ts156.paused.'+selected
 function keep(ids:string[]){
  remember(ids)
  props.rememberBatch(ids)
 }
 useEffect(()=>{
  let ids:string[]=[]
  try{
   const saved:unknown=JSON.parse(sessionStorage.getItem(queueKey)??'[]')
   if(Array.isArray(saved)&&s)ids=s.nodes.filter(n=>saved.includes(n.id)&&!facts.get(n.event??'')?.done).sort(compare).map(n=>n.id)
  }catch{/* Ignore stale UI state */}
  remember(ids)
 },[queueKey])
 const [ties,sortTies]=useState<string[]>([])
 const [worldScores,allScores]=useState(false)
 const [custom,customize]=useState(false)
 const archivedIds=useMemo(()=>new Set(book.archive.map(a=>a.id)),[book.archive])
 const options=useMemo(()=>[...readPresets(),{name:'32 队世界赛 · 小组第一直通第二次瑞士轮',plan:worldPlan()},...shortcuts.map(a=>({name:a[0],plan:a[5]}))],[])
 const context={w,m,facts,league:book.leagues.find(l=>l.id===s?.league)!}
 const order=s?[...s.nodes].sort(compare):[]
 const n=order.find(a=>a.id===target&&a.plan)??order.filter(a=>a.plan).at(-1)
 const closed=context.league?.seasons.find(y=>y.id===s?.season)?.closed||s?.archived
 const working=busy||!!batch.length
 const close=()=>{show('');tell('');customize(false)}
 const go=(i:number)=>{page(i);close()}
 const enter=(a:System)=>{toggle(!!a.archived);circuit(a.league);select(a.id);aim('');collapse([]);expand([]);go(0)}
 const message=note?<div className="alert" role="status">{note}</div>:null
 useEffect(()=>()=>abort.current?.abort(),[])
 const pause=()=>{if(batch.length)keep(batch);abort.current?.abort();queue([])}
 async function apply(b:Book,event?:FlowEvent,backup=''){
  lock(true)
  try{await commit(props,raw,b,event,backup);close();return true}
  catch(e){tell(err(e));return false}
  finally{lock(false)}
 }
 function update(z:System,backup='',reorder?:number[]){
  try{
   if(s)checkEdit(s,z)
   validateSystem(z)
   const leagues=book.leagues.map(l=>{
    if(l.id!==z.league)return l
    const next=structuredClone(l),y=next.seasons.find(y=>y.id===z.season)!
    const before=JSON.stringify(y)
    scopePeak(z,y)
    if(s&&!y.closed){
      const changed=!!reorder||JSON.stringify(z.periods)!==JSON.stringify(s.periods)||s.nodes.some(a=>a.event&&!z.nodes.some(b=>b.event===a.event&&b.level===a.level&&b.period===a.period))
      if(changed)Object.assign(y,syncSeason(y,s,z,l.half,reorder))
      if(s.name!==z.name)next.name=z.name
    }
    markPeriods(y,z)
    if(JSON.stringify(y)===before&&next.name===l.name)return l
    next.lineage.push(uid());return next
   })
   return apply({...book,leagues,systems:list.map(t=>t.id===z.id?z:t)},undefined,backup)
  }catch(e){tell(err(e));return Promise.resolve(false)}
 }
 async function put(a:Node,remove=false,backup=''){
  const nodes=s!.nodes.filter(t=>!remove||t.id!==a.id).map(t=>t.id===a.id?a:t)
  if(!remove&&!nodes.some(t=>t.id===a.id))nodes.push(a)
  try{
   const next=validateSystem({...s!,nodes})
   if(await update(next,backup)){if(!remove&&a.plan)aim(a.id);if(custom||remove)page(0);customize(false)}
  }catch(e){tell(err(e))}
 }
 async function addSystem(a:System,l:League,backup=''){
  const b={...book,systems:[...list,a],leagues:[l,...book.leagues.filter(x=>x.id!==l.id)]}
  if(await apply(b,undefined,backup))enter(a)
 }
 async function create(){
  try{
   if(!year||year<1||year>9999||!Number.isInteger(year))throw Error('请输入正确的赛年')
   const {s:a,l}=createSystem(name.trim(),year,w)
   a.settled=0
   if(template){
    const t=blueprint(template)
    a.edition=t.edition;a.periods=t.periods;a.nodes=t.nodes;a.best=t.best;a.pool=t.pool??a.pool
   }else if(example===3)scheduleKcc(a,w)
   else if(example===2)seedWorld(a,w)
   else if(example)seedKCC(a,w)
   else a.periods=['第 1 期']
   if(list.some(v=>v.name===a.name&&v.year===a.year))throw Error('同名赛年已存在')
   scopePeak(a,l.seasons.at(-1)!)
   await addSystem(validateSystem(a),l)
  }catch(e){tell(err(e))}
 }
 async function copy(a:System){
  if(activePeriod(a)>=0&&a.nodes.length){tell('请先结算本期赛事。');return}
  const c={...context,league:book.leagues.find(l=>l.id===a.league)!}
  try{
   if(list.some(t=>t.league===a.league&&t.season===a.season&&t.id!==a.id&&t.nodes.some(n=>!eventOf(n,c)?.done)))throw Error('同赛年的其他体系还有未结束赛事。')
   if(a.nodes.some(v=>!eventOf(v,c)?.done)||c.league.seasons.at(-1)?.items.some(i=>!facts.get(i.id)?.done))throw Error('存在未结束的赛事。若只需复用编排，请导出体系模板。')
   if(!a.nodes.length&&c.league.seasons.at(-1)?.stable)throw Error('请先添加赛事。')
   optionsFor({...defaults,schedule:a.nodes.every(n=>!!n.plan),natural:c.league.seasons.at(-1)?.mode!=='off'})
   show('roll')
  }catch(e){tell(err(e))}
 }
 async function advance(){
  if(!s)return
  try{
   const next=rollover(s,context,inherit)
   await addSystem(next.s,next.l,'赛季结算前')
  }catch(e){tell(err(e))}
 }
 function shift(from:number,to:number){
  try{const {order,next}=movePeriod(s!,from,to);collapse([]);void update(next,'调整时期前',order)}
  catch(e){tell(err(e))}
 }
 async function importFile(file:File){
  try{
   if(file.size>4*1024*1024)throw Error('模板超过 4 MiB')
   const data=JSON.parse(await file.text())
   if(data.format!=='ts-ecosystem-1'||data.system.nodes.some((v:Node)=>v.event||!v.plan))throw Error('需要独立的赛事体系模板')
   const t=validateSystem(data.system)
   load(t);title(t.name);date(t.year);show('new')
  }catch(e){tell('无法读取模板 · '+err(e))}
 }
 function exportTemplate(){
  try{
   const t=blueprint(s!,carry)
   if(t.nodes.some(v=>!v.plan))throw Error('外部赛事缺少赛制，请先在赛事设置指定跨年赛制。')
   downloadJson('TS-'+s!.year+'-体系模板.json',JSON.stringify({format:'ts-ecosystem-1',system:validateSystem(t)}))
  }catch(e){tell(err(e))}
 }
 function newNode(i:number,create=true){
  setPeriod(i);edit({...node('新赛事',i,defaultPlan()),scale:[]});search('');pick('');show(create?'':'existing');customize(create)
 }
 async function attach(){
  const f=facts.get(ref)
  if(!f)return
  if(period<(s!.settled??0)||period!==activePeriod(s!)&&activePeriod(s!)>=0&&!f.done){tell('请把未完赛的比赛加入当前期。');return}
  const flow=m.composedEvents?.find(v=>v.id===f.id)
  if(context.league.seasons.some(y=>y.items.some(i=>i.id===f.id))){tell('本系列已有该赛事');return}
  const a=node(f.name,period,flow?.kind==='flow-event'?flow.plan:undefined)
  a.scale=[]
  a.event=f.id
  const b=structuredClone(book),sys=b.systems!.find(v=>v.id===s!.id)!
  sys.nodes.push(a)
  try{
   checkEdit(s!,sys)
   enroll(b,sys,a,f.date)
   if(await apply(b))go(0)
  }catch(e){tell(err(e))}
 }
 async function reloadRating(f:Fact){
  try{
   const base=standings(context.league,facts).bases.get(f.id)
   if(!base)throw Error('请先完成前期结算')
   const cfg=ratingConfig(context.league,f,base)
   if(!confirm('重新载入本期赛前分？将替换本届尚未开赛的模拟设置。'))return
   const ok=f.family==='legacy'?await store.update(state=>({...state,tournaments:state.tournaments.map(t=>t.id===f.id?configureSimulation(t,cfg):t)}),'已载入系列实力。')
    :await multi.update(state=>applyMulti(state,f,cfg),'已载入系列实力。',multi.rawSnapshot())
   if(ok){close();tell('已载入本期实力。')}
  }catch(e){tell(err(e))}
 }
 async function mark(id:string){
  const l=context.league
  const updated={...l,lineage:[...l.lineage,uid()],seasons:l.seasons.map(y=>y.id!==s?.season?y:{...y,items:y.items.map(i=>i.id===id?{...i,star:!i.star}:i)})}
  await apply({...book,leagues:book.leagues.map(v=>v.id===l.id?updated:v)})
 }
 function enterEvent(v:Node){
  const f=eventOf(v,context)
  if(!f||f.retention||book.archive.some(a=>a.id===f.id)){tell('原赛事已归档或缺失，请在存档管理检查。');return}
  open(f.family+':'+f.id)
 }
 function request(v:Node,play=false){
  if(!play&&v.event){enterEvent(v);return}
  const error=periodError(s!,v.period)
  if(error){tell(error);return}
  if(closed){tell('已结束或归档的体系不能开赛。');return}
  edit(v);tell('');show(play?'play':'launch')
 }
 async function fill(v:Node){
  try{
   const event=fillInvites(s!,v,context)
   if(!confirm('确认新增直邀队伍？此前报名和赛果保持冻结。新增队伍为 '+event.entries.slice(v.freeze!.length).map(t=>t.displayName).join('、')))return
   const next={...v,freeze:event.entries.map(t=>t.id)}
   const sys=validateSystem({...s!,nodes:s!.nodes.map(t=>t===v?next:t)})
   if(await apply({...book,systems:list.map(a=>a===s?sys:a)},event,'补齐直邀前'))tell('本批直邀已冻结，可继续比赛。')
  }catch(e){tell(err(e))}
 }
 async function run(v:Node,play:boolean,mode:'all'|'round'|'stage'='all'){
  lock(true)
  const controller=new AbortController();abort.current=controller
  try{
   const error=periodError(s!,v.period)
   if(error)throw Error(error)
   const b={...book,systems:list.map(a=>a===s?structuredClone(a):a),leagues:book.leagues.map(l=>l===context.league?structuredClone(l):l)}
   const sys=b.systems!.find(a=>a.id===s!.id)!,next=sys.nodes.find(a=>a.id===v.id)!
   let event=m.composedEvents?.find(t=>t.id===v.event)
   if(!v.event){
    const owner=b.leagues.find(l=>l.id===sys.league)!
    scopePeak(sys,owner.seasons.find(y=>y.id===sys.season)!)
    event=buildEvent(s!,v,{...context,league:owner},uid(),crypto.getRandomValues(new Uint32Array(1))[0]!)
    next.event=event.id;next.freeze=event.entries.map(p=>p.id)
    enroll(b,sys,next,event.createdAt)
   }
   if(event?.kind!=='flow-event')throw Error('请在原赛事工作台继续这届比赛。')
   if(play){
    const view=flowSummary(event)
    if(view.needs!==undefined)throw Error('第 '+(view.needs+1)+' 阶段直邀待定，请在参赛资格中确认补位。')
    if(view.waiting||view.runs.some(r=>r.stage.kind==='swiss'&&r.stage.pending))throw Error('请在赛事工作台确认抽签或重赛。')
    event=await simulate(event,controller.signal,mode)
   }
   if(controller.signal.aborted)return
   if(!await apply(b,event)){if(batch.length)keep(batch);queue([]);return}
   if(play&&!flowSummary(event).done){if(batch.length)keep(batch);queue([]);tell(flowSummary(event).needs!==undefined?'进度已保存，请在参赛资格中补齐直邀。':'进度已保存。请在赛事工作台继续比赛或确认席位。')}
   else if(batch.length)queue(vs=>vs.slice(1))
   else tell(play?v.name+' 已结束，资格已同步。':'名单已确认，可在赛季赛程打开比赛。')
  }catch(e){tell(v.name+' · '+err(e));if(batch.length)keep(batch);queue([])}
  finally{lock(false);abort.current=null}
 }
 async function finishPeriod(){
  try{
   const z=settle(s!,facts)
   const ok=await update(z)
   if(ok){collapse([]);expand([]);tell('第 '+z.settled+' 期已结算，实力和积分已更新。')}
   else queue([])
  }catch(e){tell(err(e));queue([])}
 }
 useEffect(()=>{
  if(!batch.length||busy)return
  const a=order.find(v=>v.id===batch[0])
  if(closed){queue([]);return}
  if(!a){queue(prev=>prev.slice(1));return}
  if(eventOf(a,context)?.done){queue(prev=>prev.slice(1));return}
  if(s&&activePeriod(s)>=0&&a.period>activePeriod(s)){void finishPeriod();return}
  void run(a,true)
 },[batch,busy])
 function startBatch(items:Node[]){
  const pending=items.filter(a=>!eventOf(a,context)?.done)
  if(!pending.length){tell('范围内的赛事已全部完成。');return}
  if(confirm('按时期依次模拟 '+pending.length+' 届赛事，每届结束后保存。遇到待确认的名单或抽签时暂停。')){tell('');keep([]);queue(pending.map(a=>a.id))}
 }
 const home=!s&&<>
 <div className="row spread heading"><h1>系列赛</h1><div className="row"><input hidden type="file" id="eco-import" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void importFile(f);e.target.value=''}}/><button onClick={()=>document.getElementById('eco-import')?.click()}>导入模板</button>
 <button className="main" onClick={()=>{load(undefined);title('');date(yearNow());seed(0);show('new')}}><I k="plus"/>新建系列赛</button></div></div>
 {list.some(v=>v.archived)&&<button className="plain" onClick={()=>toggle(!archive)}>{archive?'返回当前赛年':'查看归档赛程'}</button>}
 {!book.leagues.length&&<section className="box catalog"><div className="row"><div className="cover"><I k="net"/></div><h2>建立第一个系列赛</h2></div><div className="row"><span>赛区选拔赛</span><I k="arrow"/><span>积分直邀与外卡</span><I k="arrow"/><b className="blue">全球总决赛</b></div><span className="dim">可从空白开始，或套用 KCC 结构。选拔赛完赛后自动填入正赛席位。</span></section>}
 <div className="stack">
 {!archive&&book.leagues.filter(l=>!list.some(a=>a.league===l.id&&a.season===l.seasons.at(-1)?.id)).map(l=><article className="box listrow" key={l.id}><I k="trophy"/><b className="grow">{l.name}</b><small>{l.seasons.at(-1)?.name} · {l.seasons.at(-1)?.items.length} 届</small><button className="main" onClick={()=>{select('series/'+l.id);circuit(l.id);go(0)}}>进入系列</button></article>)}
 {list.filter(v=>!!v.archived===archive&&(archive||book.leagues.find(l=>l.id===v.league)?.seasons.at(-1)?.id===v.season)).slice().reverse().map(a=>{
 const done=a.nodes.filter(v=>facts.get(v.event??'')?.done).length,next=[...a.nodes].sort(compare).find(v=>!facts.get(v.event??'')?.done)
 const old=book.leagues.find(u=>u.id===a.league)?.seasons.at(-1)?.id!==a.season
 return <article className="box catalog" key={a.id}><div className="row"><div className="cover"><I k="trophy"/></div><div><h2>{a.name}</h2><small>{a.year>1000?a.year+' 赛年':'第 '+a.year+' 赛季'}{a.edition?' · KCC'+a.edition:''} · {a.nodes.reduce((u,t)=>u+t.links.length,0)} 条晋级关联</small></div><span className="push tag blue">{old?'历史赛年':next?'进行中':done?'已完成':'筹备中'}</span></div>
 <div><div className="row spread"><span>{next?.name||'赛年总览'}</span><small>已完成 {done} / {a.nodes.length}</small></div><div className="seatbar">{a.nodes.map((v,j)=><i key={v.id} style={j<done?{background:'var(--blue)'}:{}}/>)}</div></div>
 <div className="row spread divtop"><button className="main push" onClick={()=>enter(a)}>进入系列 <I k="arrow"/></button></div></article>})}</div></>
 const createDialog=dialog==='new'&&<Modal title="新建系列赛" className="dialog" onCancel={close}><div className="form">
 <div className="split"><label>系列名称<input maxLength={60} placeholder="例如 KCC 全球赛事体系" value={name} onChange={e=>title(e.target.value)}/></label><label>赛年<input type="number" min="1" max="9999" value={year||''} onChange={e=>date(+e.target.value)}/></label></div>
 {template?<div>导入模板 · {template.nodes.length} 项赛事</div>:<div className="row"><button aria-pressed={example===3} onClick={()=>seed(3)}>KCC · 三联赛三世界赛</button><button aria-pressed={example===1} onClick={()=>seed(1)}>KCC 全球赛事体系</button><button aria-pressed={example===2} onClick={()=>seed(2)}>四赛区全年赛程</button><button aria-pressed={example===0} onClick={()=>seed(0)}>从空白开始</button></div>}
 {example===3&&!template&&<div className="preview">四赛区各 16 队 · 六期共 15 届<br/>春季赛 → 挑战赛 → 夏季赛 → 季中赛 → 秋季赛 → 全球总决赛<br/>各区独立计分，秋季冠亚军直通，积分与排名顺延。</div>}
 {example===2&&!template&&<div className="preview">4 场春季赛 → 32 队季中赛 → 4 场夏季赛 → 32 队世界赛<small>各赛区夏季赛前 6 与积分直邀 8 队参赛。小组第一直通第二次瑞士轮。{w.participants.length<64?'不足 64 队，赛区名单保留待定。':'优先按四个赛区各选 16 队，否则按队伍库顺序分配。'}</small></div>}
 {example===1&&!template&&<div className="preview">4 项赛区选拔赛 → 外卡赛 → 16 队正赛<small>{w.participants.length<32?'队伍不足 32 支，先保留待定席位。':'优先选用人数足够的四个赛区，否则按队伍库顺序分配。开赛前可调整。'}</small></div>}
 <small>自动沿用赛季实力。初始默认 1500 分，可在设置里调整。</small>
 {message}<div className="row foot"><button className="push" onClick={close}>取消</button><button className="main" disabled={busy||!name.trim()} onClick={create}>创建并进入</button></div></div></Modal>
 if(!s)return <div className="ts-eco"><div className="stack">{home}</div>{!dialog&&message}{createDialog}</div>
 const c:Context=context
 const ratingsSeason=c.league.seasons.find(y=>y.id===s.season)!
 const stable=ratingsSeason.stable
 const favorites=new Set(ratingsSeason.items.filter(i=>i.star).map(i=>i.id))
 const ready=(a:Node)=>!!a.plan&&!a.event&&resolve(s,a,c).ready
 const f=(a:Node)=>eventOf(a,c)
 const current=closed?-1:activePeriod(s)
 const now=order.filter(a=>a.period===current)
 const next=now.find(a=>!f(a)?.done)
 const defaultPeriod=current<0?Math.min(s.settled??0,s.periods.length-1):current
 const editLink=(j:number)=>{rule(j);show('link')}
 function add(){
  if(!n)return
  if(closed||n.event&&pendingStage(n)<0){tell('当前名单已冻结，需要另建计划时可在赛季赛程中操作。');return}
  if(n.links.reduce((k,l)=>k+l.n,0)>=n.plan!.size)show('choose')
  else editLink(n.links.length)
 }
 const navigate=(a:Node,i:number)=>{aim(a.id);go(i)}
 const modal=(title:string,body:React.ReactNode,buttons?:React.ReactNode)=><Modal title={title} className="dialog" onCancel={busy?pause:close}><div className="form">{body}{message}<div className="foot row"><button className="push" onClick={busy?pause:close}>{busy?'暂停':'取消'}</button>{!busy&&buttons}</div></div></Modal>
 if(custom&&draft)return <><div className="ts-eco">{message}</div><FlowCreation store={store} multi={multi} onCreated={()=>{}} planning={{name:draft.name,plan:draft.plan??defaultPlan(),cancel:()=>customize(false),
  section:(tab,plan)=><Participants tab={tab} s={s} c={c} n={{...draft,plan}} change={edit}/>,
  apply:(name,plan)=>{if(!busy)void put({...draft,name,plan,late:draft.late??plan.stages.some(a=>a.invites)})}}}/></>
 const scoreOn=s.nodes.some(v=>v.scale.length||v.links.some(l=>l.kind==='points'))
 const editScore=()=>{limit(s.best);edit(order.find(x=>x.scale.length)??order[0]);show('score')}
 const overview=tab===0&&<div className="stack"><div className="row spread"><h2>已完成 {order.filter(a=>f(a)?.done).length} / {order.length} 届</h2>{!closed&&<div className="row"><button onClick={()=>{newNode(defaultPeriod,false)}}>添加已有赛事</button><button onClick={()=>{divide('');show('period')}}>＋ 添加时期</button><button onClick={()=>newNode(defaultPeriod)} className="main"><I k="plus"/>新建赛事</button><button onClick={()=>startBatch(order)}>模拟整个赛季</button></div>}</div>
 {!closed&&current>=0&&<section className="box pad stack period-now">
 <div className="row spread"><h2>第 {current+1} / {s.periods.length} 期 · {s.periods[current]}</h2><div className="row"><b>本期 {now.filter(t=>f(t)?.done).length} / {now.length}</b>
 {scoreOn&&<button onClick={()=>go(3)}>年度积分</button>}
 {next?<button onClick={()=>startBatch(now)}>模拟本期剩余赛事</button>:<button className="main" onClick={finishPeriod}>{order.some(v=>v.period>current)?'结算并进入第 '+(order.find(v=>v.period>current)!.period+1)+' 期':'结算最后一期'}</button>}</div></div>
 <div className="seatbar">{s.periods.map((p,i)=><i title={p} key={i} style={{background:i<current?'#38bfa0':i===current?'var(--blue)':undefined}}/>)}</div>
 <small>同期共用赛前实力。全部完赛后统一结算，下一期才可开赛。</small></section>}
 {s.periods.map((period,i)=>{
 const items=order.filter(a=>a.period===i),hidden=fold.includes(i)||!closed&&i!==current&&!unfold.includes(i)&&!!items.length
 const future=!closed&&i>current&&current>=0,sealed=closed||i<(s.settled??0)
 const group=ratingsSeason.periods?.find(p=>p.id===s.id+'/'+i)
 return <section key={i} className="box"><div className="row bar"><button className="plain" aria-expanded={!hidden} onClick={()=>{collapse(hidden?fold.filter(x=>x!==i):[...fold,i]);expand(hidden?[...unfold,i]:unfold.filter(x=>x!==i))}}>{hidden?'▸':'▾'}　第 {i+1} 期{period!=='第 '+(i+1)+' 期'?' · '+period:''}</button><small className={sealed?'ok':future?'dim':'blue'}>{sealed?'已结算':future?'未解锁':items.length?'当前期':'待安排'}</small><small>已完成 {items.filter(a=>f(a)?.done).length} / {items.length}</small>
 {!sealed&&<div className="row push"><button className="plain" aria-label={'编辑时期 '+period} onClick={()=>{adjust(group?.half??c.league.half);divide(period);setPeriod(i);show('editPeriod')}}>编辑</button><button title="上移时期" disabled={!i} onClick={()=>shift(i,i-1)}>↑</button><button title="下移时期" disabled={i===s.periods.length-1} onClick={()=>shift(i,i+1)}>↓</button><button onClick={()=>newNode(i)}><I k="plus"/>添加赛事</button></div>}</div>
 {!hidden&&items.map((a,j)=>{
 const fact=f(a),res=fact?undefined:resolve(s,a,c)
 return <div key={a.id} className="listrow"><Badge index={j}/><div className="grow"><b>{a.event&&favorites.has(a.event)?'★ ':''}{a.name}</b><div className="small">{fact?.champ?'冠军 · '+(fact.teams.find(t=>t.id===fact.champ)?.name??'—'):fact?.done?'已结束':fact?'已完成 '+fact.results.length+' 场':a.event?'缺少原赛事':res!.count+' / '+a.plan?.size+' 席　'+(res!.ready?'可开赛':res!.errors[0]??'')}</div></div>
 {a.plan&&<small className="dim">{a.plan.stages.map(st=>st.kind==='group'?st.groups+' 组'+(st.cycles===2?'双':'单')+'循环':st.kind==='double'?(st.draw?'随机双败':'交叉双败'):st.kind==='single'?'单败':labels[st.kind]).join(' → ')}</small>}
 <small className="tag">{a.level}{a.level==='不计分'?'':' 级'}</small>
 {a.plan&&<button className="plain" onClick={()=>navigate(a,2)}>参赛资格</button>}
 {fact?.champ&&<button onClick={()=>{edit({...a,published:ranking(a,c)});show('rank')}}>名次</button>}
 {fact?fact.retention||archivedIds.has(fact.id)?<small>已归档</small>:<button onClick={()=>enterEvent(a)}>打开比赛</button>:!sealed&&<button disabled={!res?.ready} onClick={()=>request(a)}>确认名单</button>}
 {i===current&&!fact?.done&&(res?.ready||m.composedEvents?.some(t=>t.id===a.event&&t.kind==='flow-event'))&&<button onClick={()=>request(a,true)} className="main">模拟</button>}
 {!closed&&!fact?.done&&order.some(t=>t.period<a.period&&!f(t)?.done)&&<button className="plain" onClick={()=>startBatch(order.filter(x=>x.period<a.period))}>模拟至赛前</button>}
 {!sealed&&<button className="plain" aria-label={'设置 '+a.name} onClick={()=>{edit(a);show('node')}}>•••</button>}</div>
 })}
 {!hidden&&!items.length&&<p className="pad dim">暂无赛事，点击「添加赛事」安排本期赛程。</p>}
 </section>
 })}
 <div className="row">{n&&<button onClick={()=>go(1)}>查看晋级关系图</button>}
 {!closed&&<button className="push" disabled={!!stable&&!order.length||current>=0} onClick={()=>copy(s)}>结束赛季</button>}</div></div>
 const targetSelect=n&&<select aria-label="选择资格目标" className="target" value={n.id} onChange={e=>aim(e.target.value)}>{order.filter(t=>t.plan).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
 function seats(a:Node){
  const r=resolve(s!,a,c)
  if(a.seedDraw==='world')return <div className="stack">{targetSelect}<QualifierTable s={s!} c={c} n={a}/>{r.ready&&!a.event&&!closed&&<button className="main" onClick={()=>request(a)}>确认名单并创建</button>}</div>
  return <div className="stack"><div className="row spread">{targetSelect}<small>{pendingStage(a)>=0?'已冻结前 '+a.freeze!.length+' 队':a.event?'名单已冻结':'已确定 '+r.count+' / '+a.plan!.size+' 席'}</small>{!a.event&&!closed&&<button onClick={add}><I k="plus"/>添加来源</button>}</div>
  <SeatControls key={a.id+JSON.stringify(a.links)} s={s!} c={c} n={a} closed={!!closed} save={v=>void put(v)} add={add} fill={()=>fill(a)} launch={()=>request(a)}/>
  {a.seedDraw==='challenge'&&<small>春季赛各区前四 · 每档四队。首轮一档对四档、二档对三档，八强随机双败。</small>}
  {a.freeze&&a.freeze.join()!==r.ids.slice(0,a.freeze.length).join()&&<div className="alert">上游结果发生变化。以下为最新资格，实际参赛名单保持冻结。<div>原参赛队伍　{a.freeze.map(id=>nm(c,id)).join('、')}</div></div>}
  {r.errors.length>0&&!a.event&&<div className="small">{r.errors.join(' · ')}</div>}
  {r.slots.map((rows,i)=>capacities(a.plan!)[i]?<section className="stack" key={i}><h3>第 {i+1} 阶段 · {labels[a.plan!.stages[i]!.kind]}　<small>外部席位 {rows.length}/{capacities(a.plan!)[i]}</small></h3>
  <div className="grid2">{a.links.map((l,j)=>l.at===i&&<div className="box" key={j}><div className="row bar"><Badge index={icon(s!,l,j)}/><div className="grow"><h3>{source(s!,l)}</h3><small>{desc(l)} · {l.pot?'第 '+l.pot+' 档':'跟随赛制'} · 优先级 {l.priority}</small></div>
  <button className="plain" aria-label="查看晋级规则" onClick={()=>editLink(j)}><I k={a.event?'list':'edit'}/></button></div><div className="pad stack">{r.rows[j]!.map((t,k)=><div className="row" key={k}><small>{String(rows.findIndex(row=>row.j===j)+k+1).padStart(2,'0')}</small><b>{t.id?nm(c,t.id):'待确定'}</b><span className={'push mini '+(t.reason==='已确定'?'dim':'warn')}>{t.reason}</span></div>)}</div></div>)}</div></section>:null)}
  {a.event&&!a.freeze&&<div>{f(a)?.teams.map(t=>t.name).join('、')}</div>}
  {!closed&&r.ready&&!a.event&&!r.partial&&<button className="main" onClick={()=>request(a)}>确认名单并创建</button>}</div>
 }
 function scores(){
  if(s!.edition)return <RegionalTable s={s!} c={c} edit={!closed?editScore:undefined}/>
  const {rows,events}=points(s!,c,worldScores?Infinity:n?.period??Infinity)
  const qualified=n&&resolve(s!,n,c).rows
  return <section className="stack"><div className="row spread"><h2>年度积分榜</h2><button aria-pressed={worldScores} onClick={()=>allScores(!worldScores)}>全年总榜</button>{!worldScores&&targetSelect}<button onClick={()=>{sortTies(rows.map(r=>r.id));show('ties')}} disabled={!rows.length||closed}>同分裁定</button><button onClick={()=>{limit(s!.best);edit(order.find(x=>x.scale.length)??order[0]);show('score')}} disabled={!order.length||closed}><I k="edit"/>编辑积分规则</button></div>
  <div className="small">{n&&!worldScores?'仅统计「'+n.name+'」之前的时期':'当前赛年'} · {s!.best?'取最高 '+s!.best+' 届':'全部累计'} · 同分比较最近时期积分，完全同分影响资格时暂停</div>
  <div className="box scroll"><table><thead><tr><th>排名</th><th>队伍</th>{events.map(e=><th className="num" key={e.id}>{e.name}</th>)}<th className="num">总分</th><th>资格</th></tr></thead><tbody>
  {rows.map((r,j)=>{
   const index=qualified?.findIndex(a=>a.some(t=>t.id===r.id))??-1
   const points=n?.links[index]?.kind==='points'
   return <tr className={points?'picked':''} key={r.id}><td className={j<3?'warn':''}>{j+1}</td><td><b>{nm(c,r.id)}</b></td>{r.cols.map((v,i)=><td className="num dim" key={i}>{v}</td>)}<td className="num blue"><b>{r.score}</b></td><td className={points?'ok':'dim'}>{points?'积分晋级':index>=0?'已获资格':'候补'}</td></tr>
  })}</tbody></table>{!rows.length&&<div className="pad dim">计分赛事决出最终名次后显示积分。</div>}</div></section>
 }
 const settings=tab===5&&<div className="stack">{ratingsSeason.g2&&<PeakSettings s={s} c={c} closed={!!closed} save={v=>void update(v)}/>}<div className="box pad stack">
 <h2>系列设置</h2>
 {!closed&&<SeriesSettings key={s.season+c.league.lineage.at(-1)} s={s} c={c} save={async l=>{const ok=await apply({...book,leagues:book.leagues.map(v=>v.id===l.id?l:v)},undefined,'修改系列实力前');if(ok)tell('实力设置已保存。');return ok}}/>}
  <div className="row">
 {!closed&&<button onClick={()=>{title(s.name);divide(s.periods.join('、'));show('settings')}}>编辑名称与时期</button>}
 {!closed&&<button onClick={()=>copy(s)}><I k="copy"/>结算并进入下一赛季</button>}
 {!s.id.startsWith('history/')&&<button onClick={()=>update({...s,archived:!s.archived})}>{s.archived?'恢复赛程':'归档赛程'}</button>}</div>
 {!closed&&<button disabled={!order.length} onClick={editScore}>设置年度积分规则</button>}
 {!s.id.startsWith('history/')&&<div className="row divtop"><button onClick={()=>include(!carry)} aria-pressed={carry}>{carry?'✓ ':''}模板保留指定队伍</button><button onClick={exportTemplate}>导出体系模板</button></div>}
 </div></div>
 const empty=<section className="box pad stack"><h2>还没有可编排的目标赛事</h2><button onClick={()=>go(0)}>前往赛季赛程添加</button></section>
 return <div className="ts-eco">
 <div className="row minihead"><button className="text" onClick={()=>{select('');go(0)}}>全部系列赛</button><I k="right"/><span className="dim">{names[tab]}</span></div>
 <div className="row heading spread"><div className="row"><h1>{s.name}</h1><span className="tag dim" hidden={seasons.length>1}>{s.year>1000?s.year+' 赛季':'第 '+s.year+' 赛季'}</span><select aria-label="切换赛季" value={s.id} hidden={seasons.length<=1} disabled={working} onChange={e=>enter(seasons.find(t=>t.id===e.target.value)!)}>{seasons.map(v=><option key={v.id} value={v.id}>{v.year>1000?v.year:'第 '+v.year} 赛季 · {v.edition?'KCC'+v.edition:v.name}</option>)}</select>{closed&&<span className="warn">已归档或结算</span>}</div>
 {working?<button onClick={pause}>暂停 · 剩余 {batch.length||1} 届</button>:!closed&&(next?(ready(next)||m.composedEvents?.some(e=>e.id===next.event&&e.kind==='flow-event')?<button className="main" onClick={()=>request(next,true)}><I k="play"/>模拟{next.name}</button>:<button className="main" onClick={()=>next.event?enterEvent(next):navigate(next,2)}>查看{next.name}</button>):order.length&&current<0?<button className="main" onClick={()=>copy(s)}>结算并进入下一赛季</button>:null)}</div>
 <div inert={working}><div className="tabs">{[0,6,4,5].map(i=><button key={i} aria-pressed={(tab===1||tab===2?0:tab===3?6:tab)===i} onClick={()=>go(i)}>{names[i]}</button>)}</div>
 {!dialog&&message}
 {(tab===1||tab===2)&&<div className="row bar"><button onClick={()=>go(0)}>← 返回赛程</button><button aria-pressed={tab===2} onClick={()=>go(2)}>参赛资格</button><button aria-pressed={tab===1} onClick={()=>go(1)}>晋级关系图</button></div>}
 {(tab===6||tab===3)&&scoreOn&&<div className="row bar"><button aria-pressed={tab===6} onClick={()=>go(6)}>实力排名</button><button aria-pressed={tab===3} onClick={()=>go(3)}>年度积分</button></div>}
 {!!resume.length&&!closed&&<div className="row alert"><span>模拟已暂停 · 剩余 {resume.length} 届</span><button onClick={()=>{tell('');queue(resume);keep([])}}>继续模拟</button><button onClick={()=>keep([])}>结束批次</button></div>}
 {tab===0?overview:tab===1?n?<Graph s={s} c={c} n={n} run={a=>request(a)} edit={editLink} change={aim} add={add} show={()=>go(2)}/>:empty:tab===2?n?seats(n):empty:tab===3?scores():tab===4||tab===6?<SeriesStats key={s.id+tab} s={s} c={c} list={seasons} history={tab===4} open={open}/>:settings}
 </div>
 {dialog==='link'&&n&&<Rules key={at} c={c} s={s} n={n} closed={!!closed} index={at} close={close} save={a=>{if(closed){close();return}void put(a)}}/>}
 {dialog==='choose'&&n&&modal('资格来源',<><p>名额已分配完毕，选择要调整的来源。</p>{n.links.map((l,j)=><button key={j} onClick={()=>editLink(j)}>{source(s,l)}<span className="push">{desc(l)}</span><I k="right"/></button>)}</>)}
 {dialog==='editPeriod'&&modal('编辑时期',<><label>时期名称<input value={periods} onChange={e=>divide(e.target.value)}/></label>
 <label>半衰期（期）<input type="number" min={stable?4:3} max={stable?32:8} value={targetHalf||''} onChange={e=>adjust(+e.target.value)}/></label>
 <small>同一时期共用赛前实力，时间由上至下推进。更改半衰期会重算本期及后续排名。</small></>,<>
 {!s.nodes.some(a=>a.period===period)&&s.periods.length>1&&<button className="danger" onClick={()=>{
  const order=s.periods.map((_,i)=>i).filter(i=>i!==period)
  void update({...s,periods:order.map(i=>s.periods[i]!),nodes:s.nodes.map(n=>({...n,period:order.indexOf(n.period)}))},'移除空时期前',order)
 }}>移除空时期</button>}
 <button className="main" disabled={!periods.trim()||!Number.isInteger(targetHalf)||targetHalf<(stable?4:3)||targetHalf>(stable?32:8)} onClick={()=>{
  const z={...s,periods:s.periods.map((p,i)=>i===period?periods.trim():p)}
  const l=c.league,y=syncSeason(ratingsSeason,s,z,l.half)
  const group=y.periods!.find(p=>p.id===s.id+'/'+period)!
  group.half=targetHalf
  const ids=new Set(z.nodes.filter(v=>v.period===period).map(v=>v.event))
  y.items=y.items.map(i=>ids.has(i.id)?{...i,half:targetHalf}:i)
  const next={...l,lineage:[...l.lineage,uid()],seasons:l.seasons.map(a=>a.id===s.season?y:a)}
  void apply({...book,systems:list.map(a=>a===s?z:a),leagues:book.leagues.map(a=>a===l?next:a)},undefined,'编辑时期前')
 }}>保存时期</button></>)}
 {dialog==='period'&&modal('添加时期',<label>时期名称<input value={periods} onChange={e=>divide(e.target.value)} placeholder="例如 夏季赛"/></label>,<button className="main" disabled={!periods.trim()} onClick={()=>update({...s,periods:[...s.periods,periods.trim()]})}>添加时期</button>)}
 {dialog==='roll'&&modal('赛季结算 · '+s.year,<><h2>{s.name}</h2><div className="preview"><b>本季 {order.length} 届 · {order.reduce((sum,v)=>sum+(f(v)?.results.length??0),0)} 场</b>{order.filter(v=>f(v)?.champ).map(v=><div className="row spread" key={v.id}>{v.name}<strong className="warn">{nm(c,f(v)!.champ!)}</strong></div>)}</div>
 <h3>下一赛季 · {s.year+1}</h3>{(Object.keys(defaults) as (keyof Inherit)[]).map(k=><label key={k} className="row"><input type="checkbox" checked={inherit[k]} disabled={(!inherit.schedule&&['levels','rules','roster'].includes(k))||k==='natural'&&!stable} onChange={e=>optionsFor({...inherit,[k]:e.target.checked})}/>{{schedule:'沿用本季赛程和赛制',rules:'沿用晋级与积分规则',levels:'沿用赛事级别',strength:'继承战队实力',natural:'执行本季末自然调整',roster:'将本季实际参赛名单固定为下季直邀'}[k]}</label>)}
 {order.some(v=>!v.plan)&&<p className="warn">外部赛事缺少跨季赛制，默认开启空白赛季。要复用赛程，请先从「•••」补齐赛制。</p>}
 <small>{inherit.schedule&&inherit.roster?'固定名单将替代自动晋级。':'未选择固定名单时，原有手动邀请随晋级规则继承。'}下季重新计算积分，旧赛果保留。{!inherit.strength?'实力恢复为系列初始分。':!stable?'旧模型仅继承基础实力。':''}</small></>,<button className="main" onClick={advance}>确认进入下一赛季</button>)}
 {dialog==='settings'&&modal('系列设置',<><label>系列名称<input value={name} onChange={e=>title(e.target.value)}/></label><label>按时间顺序填写时期，用顿号分隔<input value={periods} onChange={e=>divide(e.target.value)}/></label><small>按原序号重命名。调整先后顺序请使用赛程中的上下箭头。</small></>,<button className="main" onClick={()=>update({...s,name:name.trim(),periods:periods.split('、').map(x=>x.trim())})}>保存</button>)}
 {dialog==='existing'&&modal('添加已有赛事',<><label>所属时期<select value={period} onChange={e=>setPeriod(+e.target.value)}>{s.periods.map((t,i)=><option key={i} value={i}>{t}</option>)}</select></label><input placeholder="搜索赛事" value={q} onChange={e=>search(e.target.value)}/><div className="preview">{[...facts.values()].reverse().filter(a=>!c.league.seasons.some(y=>y.items.some(i=>i.id===a.id))&&a.name.includes(q)).map(a=><button key={a.id} aria-pressed={ref===a.id} onClick={()=>pick(a.id)}>{a.name} · {a.teams.length} 队 · {a.date.slice(0,10)}</button>)}</div><small>沿用原有名单、实力和历史赛果，已有赛事可作为资格来源。</small></>,<button className="main" disabled={!ref} onClick={attach}>加入本季</button>)}
 {dialog==='node'&&draft&&modal('赛事设置',<>
 {draft.event&&f(draft)&&<div className="row"><button onClick={()=>mark(draft.event!)}>{favorites.has(draft.event)?'取消收藏':'收藏赛事'}</button>
 {!f(draft)?.started&&!f(draft)?.locked&&pendingStage(draft)<0&&<button onClick={()=>reloadRating(f(draft)!)}>重新载入系列实力</button>}</div>}
 <label>赛事名称<input value={draft.name} maxLength={80} disabled={!!draft.event} onChange={e=>edit({...draft,name:e.target.value})}/></label>
 <div className="split"><label>所属时期<select disabled={!!draft.event} value={draft.period} onChange={e=>edit({...draft,period:+e.target.value})}>{s.periods.map((p,i)=><option key={i} value={i}>第 {i+1} 期 · {p}</option>)}</select></label>
 <label>系列赛级别<select value={draft.level} onChange={e=>edit({...draft,level:e.target.value as Node['level']})}>{Object.keys(weights).map(a=><option key={a}>{a}</option>)}</select></label></div>
 <div className="preview"><b>{draft.plan?draft.plan.size+' 队 · '+draft.plan.stages.map(st=>labels[st.kind]+' BO'+st.bo).join(' → '):'外部赛事 · 请指定跨年复用赛制'}</b>
 {(!draft.event||!draft.freeze)&&<><select aria-label="套用赛制" value="" onChange={e=>edit({...draft,plan:options[+e.target.value]!.plan})}><option value="" disabled>快捷赛制与我的预设</option>{options.map((p,i)=><option key={i} value={i}>{p.name}</option>)}</select><button onClick={()=>customize(true)}>{draft.event?'设置跨季赛制':'编排赛制与参赛队伍'}</button></>}</div>
 {!draft.event&&draft.plan&&capacities(draft.plan).slice(1).some(Boolean)&&<label className="row"><input type="checkbox" checked={!!draft.late} onChange={e=>edit({...draft,late:e.target.checked})}/>允许后续直邀待定时先开赛</label>}
 {!draft.event&&<label>首阶段抽签<select value={draft.draw} onChange={e=>edit({...draft,draw:e.target.value as Node['draw']})}>{Object.entries(modeNames).map(([k,t])=><option key={k} value={k}>{t}</option>)}</select></label>}
 {pendingStage(draft)<0&&order.some(v=>v.id===draft.id)&&<div className="row">
 <button className="danger" onClick={()=>{if(confirm('从本季移除并重算实力与积分？原赛事和比分保留。'))void put(draft,true,'移出赛事体系前')}}>移出赛程</button>
 {draft.freeze&&<button onClick={()=>{if(confirm('原赛事与比分仅保留在「我的赛事」。本季将移除其计分并恢复为未开赛计划。继续？'))void put({...draft,event:undefined,freeze:undefined,published:undefined},false,'重新同步名单前')}}>解除冻结并重新编排</button>}
 </div>}</>,<button className="main" disabled={!draft.name.trim()} onClick={async()=>{const fresh=!order.some(a=>a.id===draft.id);await put({...draft,name:draft.name.trim()});if(fresh&&draft.plan&&draft.name.trim())page(0)}}>保存赛事</button>)}
 {dialog==='ties'&&modal('同分裁定',<><p>按加赛结果调整同分队伍的顺序，只有积分和各时期成绩都相同的队伍会受影响。</p><div className="preview">{ties.map((id,i)=>{
  const stats=points({...s,ties:undefined},c,worldScores?Infinity:n?.period??Infinity)
  const r=stats.rows.find(a=>a.id===id)!
  const tied=(j:number)=>{const a=stats.rows.find(t=>t.id===ties[j]);return !!a&&stats.compare(r,a)===0}
  const move=(j:number)=>{const a=ties.slice();a.splice(j,0,...a.splice(i,1));sortTies(a)}
  if(!tied(i+1)&&!tied(i-1))return null
  return <div className="row" key={id}><b className="grow">{nm(c,id)}</b><span>{r.score} 分</span><button disabled={!tied(i-1)} onClick={()=>move(i-1)}>↑</button><button disabled={!tied(i+1)} onClick={()=>move(i+1)}>↓</button></div>
 })}</div></>,<><button onClick={()=>update({...s,ties:undefined})}>撤回裁定</button><button className="main" onClick={()=>update({...s,ties})}>确认同分顺序</button></>)}
 {dialog==='score'&&draft&&modal('年度积分规则',<><label>单项赛事<select value={draft.id} onChange={e=>edit(order.find(a=>a.id===e.target.value))}>{order.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
 <label>按名次填写积分，用逗号分隔。留空不计分<input key={draft.id} defaultValue={draft.scale.join(',')} onChange={e=>edit({...draft,scale:e.target.value.trim()?e.target.value.split(/[,，、]/).map(a=>Number(a.trim())):[]})}/></label>
 <small>并列取同名次积分，未列出的名次为 0。晋级名单不自动换算名次。调整积分不影响模拟实力。</small>
 <label>全年取成绩最好的前几届（0 为全部）<input type="number" min="0" value={best} onChange={e=>limit(+e.target.value)}/></label></>,<button className="main" onClick={()=>update({...s,best,ties:undefined,nodes:s.nodes.map(a=>a.id===draft.id?draft:a)})}>保存积分规则</button>)}
 {dialog==='rank'&&draft&&modal('最终名次 · '+draft.name,<><small>同轮淘汰默认并列。名额跨越并列队伍时，可按加赛结果调整顺序并确认。</small>
 <div className="preview">{(draft.published??[]).flat().map((id,i,all)=>{
 const move=(to:number)=>{const t=[...all];t.splice(to,0,...t.splice(i,1));edit({...draft,published:t.map(x=>[x])})}
 return <div key={id} className="row"><span className="dim">{i+1}</span><b className="grow">{nm(c,id)}</b><button disabled={i===0||!bands(draft,c).some(v=>v.includes(id)&&v.includes(all[i-1]!))} onClick={()=>move(i-1)}>↑</button><button disabled={!bands(draft,c).some(v=>v.includes(id)&&v.includes(all[i+1]!))} onClick={()=>move(i+1)}>↓</button></div>
 })}</div></>,!closed&&<><button onClick={()=>put({...draft,published:undefined})}>保留并列</button><button className="main" onClick={()=>put({...draft,published:draft.published?.flat().map(id=>[id])})}>确认名次</button></>)}
 {(dialog==='play'||dialog==='launch')&&draft&&modal(draft.name,<><div className="row"><span className="tag blue">第 {draft.period+1} 期 · {s.periods[draft.period]}</span><b>{stable?'稳定版':ratingsSeason.g2?'G2+':'经典系列'} · {s.year} 赛年</b></div>
 <div className="preview">{(f(draft)?.teams.map(t=>t.name)??resolve(s,draft,c).confirmed.map(id=>nm(c,id))).join('、')}</div><small>{!draft.event&&resolve(s,draft,c).partial?'本次仅冻结已齐备的阶段名单，后续直邀请在参赛资格中补齐。':'名单确认后冻结，后续资格变化不会覆盖本届比赛。'}</small></>,dialog==='play'?<><button onClick={()=>run(draft,true,'round')}>本轮</button><button onClick={()=>run(draft,true,'stage')}>本阶段</button><button className="main" onClick={()=>run(draft,true)}>模拟整届</button></>:<button className="main" disabled={!!closed} onClick={()=>run(draft,false)}>确认创建</button>)}
 </div>
}
