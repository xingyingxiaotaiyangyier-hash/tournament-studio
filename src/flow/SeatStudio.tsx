import {useState,Fragment} from 'react';
import {methods,isGroup,indices,nameAt,tiers,solver,groupName,type Placement,type DrawContext,type Entrant} from './placement';
import {analyze,labels,seats,type Plan,type Spec,type Action} from './plan';
import type {FlowView} from './engine';
import type {TournamentEntry} from '../domain/models';
import {Glyph} from './QuickBuild';
import './seats.css';

const randomSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0]!;
const swap=(order:number[],a:number,b:number)=>order.map(x=>x===a?b:x===b?a:x);
const colors=['#4cc9b5','#61abff','#b795ed','#f2ac58'];
const stripe=(i:number)=>({borderLeft:'3px solid '+colors[i%4]});
function defaultPlacement(s:Spec,i:number):Placement{return {method:s.draw?'random':i?'fixed':'manual'}}
export function caption(s:Spec,i:number){return methods[(s.placement??defaultPlacement(s,i)).method]}
export const potRating=(score?:number)=>Number.isFinite(score)?score!.toFixed(1):'1500.0';
export function drawIssue(plan:Plan,teams:Entrant[],ratings:Record<string,number>){
 const st=plan.stages[0];if(!st?.placement)return '';
 try{return solver(st,st.placement,{teams,ratings}).check(st.placement.order??[])}catch(e){return (e as Error).message}
}
function Lock({on}:{on:boolean}){
 return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="5" y="10" width="14" height="11" rx="2"/><path d={on?'M8 10V7a4 4 0 0 1 8 0v3M12 14v3':'M8 10V7a4 4 0 0 1 8-1M12 14v3'}/></svg>
}
function MapSeats({s,ctx,order,select,picked}:{s:Spec;ctx:DrawContext;order:number[];select:(v:number)=>void;picked:number}){
 const n=order.length,layout=solver(s,{method:'fixed'},ctx).blocks;
 const source=indices(n),flat=layout.flat().map(i=>order[i]!);
 const prev=ctx.prev!,count=isGroup(prev)?prev.groups:0;
 const rows=count?source.slice().sort((a,b)=>(a>=count*prev.take||b>=count*prev.take)?a-b:a%count-b%count):source;
 const shade=(id:number)=>colors[(count?id%count:id)%4]!;
 const chip=(v:number,j:number,left:boolean)=>{
  const t=ctx.teams[v]!,k=layout.findIndex(a=>a.includes(layout.flat()[j]!));
  return <button key={j} type="button" style={{borderLeft:'3px solid '+shade(v)}} aria-pressed={v===picked} onClick={()=>select(v)}>
    <b>{t.displayName}</b>{count>0&&t.id.startsWith('q-')&&<small>{groupName(v%count)} 组第 {Math.floor(v/count)+1} 名</small>}{t.regionName&&<small>{t.regionName}</small>}
    {!left&&<span>{isGroup(s)?groupName(k)+' 组':layout[k]!.length===1?'轮空':(s.kind==='double'?'W':'M')+(k+1)}</span>}
  </button>
 };
 return <div className="seat-map">
   <div><h3>晋级 / 直邀</h3>{rows.map((v,j)=>chip(v,j,true))}</div>
   <div className="seat-wires"><svg width="100%" height={n*41} preserveAspectRatio="none" viewBox={'0 0 100 '+n*41}>
    {rows.map((v,j)=>{const y=j*41+20,z=flat.indexOf(v)*41+20;return <path key={v} d={'M0 '+y+' C48 '+y+' 52 '+z+' 100 '+z} fill="none" stroke={shade(v)} strokeWidth={picked===v?3:1.6} opacity={picked<0||picked===v?1:.2} vectorEffect="non-scaling-stroke"/>})}
   </svg></div>
   <div><h3>{labels[s.kind]} · 首轮</h3>{flat.map((v,j)=>chip(v,j,false))}</div>
 </div>
}
export function WaitingSeats({waiting,spec,submit,disabled}:{waiting:NonNullable<FlowView['waiting']>;spec:Spec;disabled:boolean;submit:(a:Action)=>void}){
 const {ctx,index}=waiting,[order,set]=useState(waiting.order),[picked,pick]=useState(-1),[relax,allow]=useState(false);
 const issue=solver(spec,spec.placement!,ctx).check(order);
 return <div className="fl-step seat-root">
   <h2>第 {index+1} 阶段 · 确认落位</h2><small>模拟已暂停。依次点击两个位置可交换队伍。</small>
   <MapSeats s={spec} ctx={ctx} order={order} picked={picked} select={v=>{allow(false);if(picked<0)pick(v);else{set(swap(order,picked,v));pick(-1)}}}/>
   {issue&&<label className="warning-notice"><input type="checkbox" checked={relax} onChange={e=>allow(e.target.checked)}/>{issue}。本轮允许放宽分档与规避限制</label>}
   <button className="primary-button" disabled={disabled||!!issue&&!relax} onClick={()=>submit({type:'place',stage:index,order,at:new Date().toISOString(),relax})}>确认落位并开始下一阶段</button>
 </div>
}
type Props={setSource:(invite:boolean)=>void;loadScores:()=>void;plan:Plan;roster:TournamentEntry[];ratings:Record<string,number>;draw:number;start:number;replace:(i:number,p:Partial<Spec>)=>void;redraw:(v:number)=>void};
export function SeatStudio(props:Props){
 const {plan,start}=props,[which,set]=useState(start),rows=analyze(plan).rows;
 const i=rows[which]?which:0;
 return <div className="seat-root">
 <nav className="seat-nav">{plan.stages.map((s,j)=><Fragment key={j}>
  {j>0&&<Glyph id="go"/>}
  <button type="button" aria-pressed={i===j} onClick={()=>set(j)}><Glyph id={j?'shuffle':isGroup(s)?'group':s.kind}/><span>
    <strong>{j?'阶段衔接 '+j:isGroup(s)?'小组抽签':'首轮抽签'}</strong>
    <small>{j?labels[plan.stages[j-1]!.kind]+' → ':''}{labels[s.kind]} · {rows[j]!.input} 队</small>
  </span>{j===i&&<Glyph id="ok"/>}</button>
 </Fragment>)}</nav>
 <Panel {...props} key={i} index={i} next={i+1<rows.length?()=>set(i+1):undefined}/>
 </div>
}
function Panel({setSource,loadScores,plan,roster,ratings,draw,replace,redraw,index:i,next}:Props&{index:number;next?:()=>void}){
 const [picked,pick]=useState(-1),[potPick,pot]=useState(-1),[message,tell]=useState(''),[pair,pairSet]=useState([0,1]);
 const row=analyze(plan).rows[i]!,n=row.input,raw=plan.stages[i]!,prev=plan.stages[i-1];
 const st:Spec=raw.kind==='single'?{...raw,classic:n===8||(!i&&[16,32].includes(n)&&(plan.stages.length===1&&raw.take===1||raw.take===8&&plan.stages.length===2&&plan.stages[1]?.kind==='double'&&!plan.stages[1]?.placement&&plan.stages[1].draw))?true:undefined}:raw;
 const [example,showExample]=useState(false);
 const showCase=i===1&&prev?.kind==='group'&&prev.groups===4&&prev.take<=2&&n===8&&st.kind==='double';
 const all=indices(n),first=roster.slice(0,n);
 const p=st.placement??defaultPlacement(st,i);
 const initial=i?all:seats(first,{...st,placement:undefined},draw).map(e=>first.findIndex(x=>x.id===e.id));
 const delayed=plan.stages[i-2]
 const qualifierName=(v:number)=>delayed?.byeFirst&&v>=row.advanced-delayed.groups?nameAt(v-row.advanced+delayed.groups,delayed):nameAt(v+(prev?.byeFirst?prev.groups:0),prev)
 const teams=i?all.map((v):Entrant=>v<row.advanced?{id:'q-'+v,displayName:qualifierName(v)}:{...roster[row.start+v-row.advanced]!,displayName:'直邀 · '+(roster[row.start+v-row.advanced]?.displayName??(v-row.advanced+1))}):first;
 if(i===1&&example&&isGroup(prev)){
  const one=plan.stages[0]!,a=seats(roster.slice(0,analyze(plan).rows[0]!.input),one,draw);
  for(const j of indices(row.advanced)){
   const demo=a[j+(prev?.byeFirst?prev.groups:0)]!;
   teams[j]={...teams[j]!,displayName:qualifierName(j)+' · '+demo.displayName};
  }
 }
 const ctx:DrawContext={teams,prev,ratings},calc=solver(st,p,ctx);
 let current=p.order??initial,failure='';
 if(i&&!p.order&&st.placement){
   try{current=calc.generate((draw+i*2654435761)>>>0)}catch(e){failure=(e as Error).message}
 }else if(i&&!st.placement&&st.draw){
   current=seats(all.map(k=>({id:String(k),displayName:'',participantId:String(k),seed:k+1})),st,(draw+i*2654435761)>>>0).map(e=>Number(e.id));
 }
 const issue=failure||calc.check(current);
 const locks=p.locks??[],mode=p.method,tier=['strength','pots','tier'].includes(mode),byPot=tiers(p,ctx);
 const list:(keyof typeof methods)[]=i?['random','fixed','tier','rank','wait',...(n%2===0&&!isGroup(st)?['cross' as const]:[])]:['random','strength','pots','snake','manual'];
 function change(patch:Partial<Placement>,generate=false){
   tell('');pick(-1);pot(-1);
   const nextP:Placement={...p,...patch};
   if(!nextP.locks?.length)delete nextP.locks;
   if(i&&!st.placement&&!st.draw&&!patch.method)nextP.order=current;
   if(generate){
    const seed=randomSeed();nextP.seed=seed;
    try{
     const a=solver(st,nextP,ctx),q=a.generate(seed),err=a.check(q);
     if(err)throw Error(err);
     if(i&&['tier','random'].includes(nextP.method))delete nextP.order;
     else nextP.order=q;
     if(!i)redraw(seed);
    }catch(err){tell((err as Error).message);if(!i)nextP.order=current}
   }
   if(!i&&!nextP.order)nextP.order=current;
   replace(i,{placement:nextP,draw:false});
 }
 function choose(v:number){
   if(locks.includes(current.indexOf(v))){tell('请先解锁这个签位。');return}
   if(picked<0||picked===v){pick(picked===v?-1:v);tell('');return}
   change({order:swap(current,picked,v),method:i?'fixed':mode});
 }
 const block=(key:'region'|'group'|'history',name:string)=><label><input type="checkbox" checked={!!p[key]} onChange={e=>change({[key]:e.target.checked},i>0&&['random','tier'].includes(mode))}/>{name}</label>;
 const flex=isGroup(st);
 const updateManual=(v:number)=>{if(potPick<0)pot(v);else change({pots:swap(byPot,potPick,v)})};
 return <>
   <section className="fl-step seat-settings">
    <div className="qb-row">
     <label className="field">{i?'衔接方式':'抽签方式'}<select aria-label={i?'衔接方式':'抽签方式'} value={mode} onChange={e=>{
       const method=e.target.value as Placement['method'];
       change({method,count:flex?Math.max(2,Math.ceil(n/st.groups)):2,order:['fixed','manual','wait'].includes(method)?current:locks.length?current:undefined,locks:method==='rank'||method==='cross'?[]:locks},!['fixed','manual','wait'].includes(method))
     }}>{list.map(k=><option key={k} value={k}>{methods[k]}</option>)}</select></label>
     {showCase?<label className="field">八强席位来源<select value={row.direct} onChange={e=>setSource(e.target.value==='4')}><option value="0">8 支晋级</option><option value="4">4 支晋级 + 4 支直邀</option></select></label>:!!i&&<div className="field">席位来源<span>{row.advanced} 晋级 + {row.direct} 直邀</span></div>}
     {tier&&flex&&<label className="field">档位数量<select value={p.count??2} onChange={e=>change({count:+e.target.value},true)}>{indices(Math.ceil(n/st.groups)-1).map(j=><option key={j} value={j+2}>{j+2} 档</option>)}</select></label>}
     {mode==='cross'&&prev?.groups===4&&prev.take===2&&n===8&&<label className="field">交叉分组<select value={p.cross??0} onChange={e=>change({cross:+e.target.value},true)}>{['A × B　C × D','A × C　B × D','A × D　B × C'].map((v,j)=><option key={j} value={j}>{v}</option>)}</select></label>}
     {!['rank','manual','fixed','wait','cross'].includes(mode)&&<button className="primary-button" onClick={()=>change({},true)}><Glyph id="shuffle"/> {mode==='snake'?'按种子排列':i?'重新落位':'重新抽签'}</button>}
    </div>
    <div className="seat-checks"><small>{flex?'分组':'首轮'}限制</small>
     {i>0&&isGroup(prev)&&block('group','上阶段同组规避')}{i>0&&block('history','已交手规避')}{block('region','同赛区规避')}
     <label><input type="checkbox" checked={!!p.avoid} onChange={e=>change({avoid:e.target.checked?[]:undefined})}/>指定队伍规避</label>
    </div>
    {p.avoid&&<div className="qb-row">{pair.map((j,a)=><select key={a} value={j} aria-label={'规避队伍'+a} onChange={e=>pairSet(pair.map((v,k)=>k===a?+e.target.value:v))}>{teams.map((x,k)=><option key={k} value={k}>{x.displayName}</option>)}</select>)}
      <button disabled={pair[0]===pair[1]||p.avoid.some(a=>a.every(v=>pair.includes(v)))} onClick={()=>change({avoid:[...p.avoid!,pair]})}>添加规避</button>
      {p.avoid.map(([a,b],j)=><button key={j} onClick={()=>change({avoid:p.avoid!.filter((_,x)=>x!==j)})}>{teams[a!]!.displayName} / {teams[b!]!.displayName} ×</button>)}</div>}
    {tier&&<div className="seat-pots">{mode==='strength'&&<div className="qb-row"><button onClick={loadScores}>载入系列赛实力</button><button onClick={()=>change({method:'pots',pots:byPot})}>转为手动分档</button></div>}<small>{mode==='pots'?'点击两支队伍交换档位，调整后重新抽签':mode==='strength'?'按模拟设置中的实力排序，未设为 1500，同分按报名顺序':'按晋级名次和直邀顺序分档'}</small>
      {indices(p.count??2).map(k=><div key={k} className="qb-row"><b>第 {k+1} 档</b>{byPot.filter((_,j)=>Math.floor(j*(p.count??2)/n)===k).map(v=><button key={v} disabled={mode!=='pots'} aria-pressed={potPick===v} onClick={()=>updateManual(v)}>{teams[v]!.displayName} {!i&&potRating(ratings[teams[v]!.id])}</button>)}</div>)}</div>}
   </section>
   <div className="qb-row"><h2>{i?'落位预览':'首阶段席位预览'}</h2>
    <small className="fl-grow">{i?mode==='wait'?'晋级后暂停，届时可交换签位。':mode==='rank'?'按名次、胜负场、净胜分排序，直邀在后。此处仅示意。':'点击两个位置交换并固定。晋级后校验实际队伍，冲突时暂停。':'点击队名交换位置 · 已锁定 '+locks.length+' 个签位'}</small>
    {i===1&&isGroup(prev)&&<label className="seat-example"><input type="checkbox" checked={example} onChange={e=>showExample(e.target.checked)}/>示例出线队伍</label>}
    {locks.length>0&&<button onClick={()=>change({locks:[]})}>全部解锁</button>}</div>
   {i?<MapSeats s={st} ctx={ctx} order={current} picked={picked} select={choose}/>:<div className="seat-groups">{calc.blocks.map((slots,g)=><section key={g} style={stripe(g)}>
    <h3>{flex?groupName(g)+' 组':slots.length===1?'轮空':(st.kind==='double'?'W':'M')+(g+1)}<small>{slots.length} 队</small></h3>
    {slots.map(slot=>{const v=current[slot]!,t=teams[v]!,locked=locks.includes(slot);return <div key={slot} className="seat-item">
     <button onClick={()=>choose(v)} aria-pressed={picked===v}><small>{tier?(1+Math.floor(byPot.indexOf(v)*(p.count??2)/n))+'档':slot+1}</small>
      <span><b>{t.displayName}</b><small>{t.regionName??'未设置赛区'} {tier&&potRating(ratings[t.id])}</small></span></button>
     <button aria-label={(locked?'解锁':'锁定')+t.displayName} aria-pressed={locked} onClick={()=>change({locks:locked?locks.filter(k=>k!==slot):[...locks,slot],order:current})}><Lock on={locked}/></button></div>})}
    </section>)}</div>}
   {(message||issue)&&<p className={issue?'warning-notice':'panel-note'} role="status">{issue||message}</p>}
   <div className="qb-row"><small className="fl-grow">{!issue&&'✓ '+n+' 个签位，无重复队伍'}</small>
    <button disabled={!!issue} onClick={()=>{if(!i)change({order:current});tell(i?'衔接设置已应用':'已确认当前分组')}}>{i?'应用衔接设置':'确认分组'}</button>
    {next&&<button onClick={next}>下一阶段 →</button>}</div>
 </>;
}
