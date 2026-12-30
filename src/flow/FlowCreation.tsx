import {currentRaw,decodeBook} from '../circuit/data';
import {factsFor} from '../circuit/facts';
import {standings,type League,type Book} from '../circuit/league';

import {SeatStudio,caption,drawIssue} from './SeatStudio';
import {isGroup,validatePlacement} from './placement';
import {Fragment} from 'react';
import {downloadJson} from '../infrastructure/download';
import {useState} from 'react';
import {coreReader,FLOW_PRESETS_KEY as presetKey} from '../infrastructure/coreDatabase';
import {guardedSet,withBrowserWrite} from '../infrastructure/storageGate';
import type {WorkspaceController} from '../components/ParticipantsPanel';
import type {MultiStageController} from '../application/useMultiStageWorkspace';
import {TeamPicker} from '../components/TeamPicker';
import {SimulationFields} from '../composed/Configuration';
import {insertComposed} from '../composed/storage';
import type {SimulationConfig} from '../core/strength';
import {register} from './register';
import {QuickBuild,startingPlan,Glyph} from './QuickBuild';
import {Modal} from '../components/Modal';
import './builder.css';
const steps=['赛制编排','参赛队伍','抽签与席位','模拟设置','确认创建'];
import {analyze,firstCount,labels,presets,spec,type Kind,type Plan,type Spec} from './plan';
import './flow.css';

const seed=()=>crypto.getRandomValues(new Uint32Array(1))[0]!;
const kinds:Kind[]=['group','gsl','swiss','single','double'];
export function readPresets():typeof presets{
  try{
    const saved:typeof presets=JSON.parse(coreReader.getItem(presetKey)??'[]');
    return saved.filter(p=>typeof p.name==='string'&&!analyze(p.plan).error);
  }catch{return []}
}
function newSpec(kind:Kind,input:number){
  if(kind==='gsl')return spec(kind,Math.max(1,Math.floor(input/4)),2);
  if(kind!=='group')return spec(kind);
  const groups=Math.max(1,Math.floor(input/4));
  return spec('group',groups,input<4?1:2);
}
function numberField(label:string,value:number,change:(n:number)=>void,hi:number,step=1){
  return <label className="field">{label}<input type="number" aria-label={label} min={1} max={hi} step={step} value={value||''} onChange={e=>change(Number(e.target.value))}/></label>;
}
export function FlowCreation({planning,seriesId,store,multi,onCreated,onSwiss,onKnockout,initialRegionId,onGoTeams}:{planning?:{name:string;plan:Plan;section:(tab:number,plan:Plan)=>React.ReactNode;cancel:()=>void;apply:(name:string,p:Plan)=>void};seriesId?:string;initialRegionId?:string;onGoTeams?:()=>void;onSwiss?:()=>void;onKnockout?:()=>void;store:WorkspaceController;multi:MultiStageController;onCreated:()=>void}){
  const [plan,setPlan]=useState<Plan>(planning?.plan??startingPlan);
  const [tab,go]=useState(0),[popup,show]=useState('');
  const [regionId,setRegion]=useState(initialRegionId??'');
  const participants=store.state.participants.filter(p=>!regionId||p.regionId===regionId);
  const [undo,setUndo]=useState<{plan:Plan;lists:string[][];label:string}|null>(null);
  const [saved,setSaved]=useState(readPresets);
  const [title,setTitle]=useState(''),[note,setNote]=useState('');
  const [name,setName]=useState(planning?.name??'');
  const [lists,select]=useState<string[][]>(()=>planning?[]:[store.state.registration.filter(id=>id&&participants.some(p=>p.id===id)).slice(0,firstCount(startingPlan))]),[picking,pick]=useState(0);
  const [exchange,choose]=useState('');
  const [start,atStage]=useState(0);
  const [draw,redraw]=useState(seed);
  function loadLeague(l:League,book:Book){
    const season=l.seasons.at(-1)!;
    if(!season.g2&&!season.stable)return;
    const ledger=season.stable?standings(l,factsFor(store.state,multi.state,book.archive)):undefined;
    const ratings=Object.fromEntries(store.state.participants.map(t=>[t.id,ledger?.rating(t.id)??season.g2?.teams[t.id]?.B??1500]));
    return {id:l.id,season:season.id,label:l.name+' · '+season.name,year:season.g2,ratings};
  }
  const [linked,link]=useState(()=>{
    if(seriesId===undefined)return;
    const book=decodeBook(currentRaw()),l=book.leagues.find(t=>t.id===seriesId)??book.leagues[0];
    return l?loadLeague(l,book):undefined;
  });
  const [config,setConfig]=useState<SimulationConfig>(()=>({version:2,mode:'strength',ratings:linked?.ratings??{},grades:{}}));
  const [error,report]=useState(''),[busy,setBusy]=useState(false);
  const {size,stages}=plan;
  const check=analyze(plan);
  const initial=firstCount(plan);
  const ids=lists.flat(),opening=lists[0]??[];
  const hasLater=check.rows.some((row,i)=>i>0&&(row.direct>0||!!lists[i]?.length));
  const active=check.rows[picking]?.direct||lists[picking]?.length?picking:0;
  const selected=lists[active]??[];
  const quota=check.rows[active]?.direct??initial;
  const available=participants.filter(p=>!ids.includes(p.id)||selected.includes(p.id));
  const roster=ids.map((id,i)=>{const p=store.state.participants.find(t=>t.id===id),r=store.state.regions?.find(x=>x.id===p?.regionId);return {id,participantId:id,seed:i+1,displayName:p?.name??'队伍已移除',regionId:r?.id,regionName:r?.name}});
  const first=stages[0];
  const series=popup==='ratings'?decodeBook(currentRaw()):null;
  const missing=check.rows.findIndex((row,i)=>row.direct!==(lists[i]?.length??0));
  const ready=!check.error&&missing<0&&ids.length===size;
  const update=(next:Plan)=>{setUndo(null);
    const rows=analyze(next).rows;
    next={...next,stages:next.stages.map((s,i)=>{
      if(!s.placement)return s;
      try{validatePlacement(s.placement,rows[i]!.input);return s}catch{const copy={...s,draw:true};delete copy.placement;return copy}
    })};setPlan(next);report('');setNote('');choose('')};
  function applyPlan(next:Plan,label:string){
    const nextRows=analyze(next).rows;
    const signup=nextRows.map(r=>ids.slice(r.start,r.start+r.direct));
    select(signup);pick(0);atStage(0);update(next);go(0);show('');setUndo({plan,lists,label});
  }
  function setList(index:number,teams:string[]){
    select(stages.map((_,i)=>i===index?teams:lists[i]??[]));choose('');
  }
  function fill(){
    const spare=participants.map(p=>p.id).filter(id=>!ids.includes(id));
    select(check.rows.map((r,i)=>{
      const existing=lists[i]??[];
      return [...existing,...spare.splice(0,Math.max(0,r.direct-existing.length))];
    }));choose('');
  }
  function invite(i:number,n:number){
    if(!Number.isInteger(n)||n<0||n>62){report('直邀队数须为 0 到 62 的整数。');return}
    const old=check.rows[i]!.direct;
    const next=stages.map((s,j)=>j===i?{...s,invites:n}:s);
    update({size:size-old+n,stages:next});
    pick(n||lists[i]?.length?i:0);
  }
  function setSource(yes:boolean){
    if(!yes&&lists[1]?.length&&!confirm('切换为 8 支晋级会移除本次报名的直邀队伍，继续吗？'))return;
    const diff=yes?4:-4;
    if(size+diff>64){report('报名总数不能超过 64 队。');return}
    update({size:size+diff,stages:stages.map((s,j)=>j===0?{...s,take:yes?1:2}:j===1?{...s,invites:yes?4:0,draw:true,placement:undefined}:s)});
    if(!yes)setList(1,[]);
    pick(yes?1:0);atStage(1);
    if(yes)report('已保留小组名单，请在参赛队伍页选择 4 支直邀队。');
  }
  function moveTeam(i:number){
    select(stages.map((_,j)=>j===i?[...(lists[j]??[]),exchange]:(lists[j]??[]).filter(id=>id!==exchange)));
    choose('');pick(i);
  }
  function remove(i:number){
    const next=stages.filter((_,j)=>i!==j);
    const signup=stages.map((_,j)=>lists[j]??[]);
    if(!i){
      if(next[0])next[0]={...next[0],invites:0};
      signup.splice(0,2,[...opening,...(lists[1]??[])]);
    }else signup.splice(i,1);
    update({size:i?size-check.rows[i]!.direct:size,stages:next});
    if(i&&lists[i]?.length)report('已从本次报名中移除该阶段直邀队，队伍库不受影响。');
    select(next.length?signup:[]);pick(0);
  }
  const replace=(i:number,patch:Partial<Spec>)=>update({size,stages:stages.map((s,j)=>i===j?{...s,...patch}:s)});
  function move(i:number,d:number){
    const next=stages.slice();
    next.splice(i+d,0,...next.splice(i,1));
    update({size,stages:next.map((s,j)=>({...s,invites:stages[j]!.invites??0}))});
  }
  function add(kind:Kind){
    const next=stages.slice();
    const last=check.rows.at(-1);
    // A qualifying stage is inserted before an existing final by default.
    const beforeFinal=check.championship&&(kind==='group'||kind==='gsl'||kind==='swiss'||next.at(-1)?.kind==='double');
    let input=beforeFinal?last!.advanced||initial:last?.output??initial;
    if(kind==='double'&&check.championship&&last&&(last.input===8||last.input===10)){
      next[next.length-1]={...next.at(-1)!,kind:'double',take:1};
      update({size,stages:next});return;
    }
    if(!beforeFinal&&check.championship&&next.at(-1)?.kind==='single'&&last!.input>2){
      input=kind==='double'&&last!.input>8?8:Math.floor(last!.input/2);
      next[next.length-1]={...next.at(-1)!,take:input};
    }
    const added=newSpec(kind,input);
    const pos=beforeFinal?next.length-1:next.length;
    next.splice(pos,0,added);
    if(beforeFinal&&pos>0){
      const signup=stages.map((_,j)=>lists[j]??[]);
      signup.splice(pos,0,[]);select(signup);pick(0);
    }
    update({size,stages:next});
  }
  async function savePresets(list:typeof presets){
    try{
      const baseline=coreReader.getItem(presetKey);
      await withBrowserWrite(port=>{
        if(port.getItem(presetKey)!==baseline||JSON.stringify(readPresets())!==JSON.stringify(saved))throw Error('预设已变化，请重新打开创建页面。');
        guardedSet(port,presetKey,JSON.stringify(list));
      });
      setSaved(list);setTitle('');setNote('本机预设已更新');show('book');
    }catch(err){setNote('无法保存本机预设。'+(err as Error).message)}
  }
  async function importPlan(file:File){
    try{
      if(file.size>2**20)throw Error('文件过大');
      const item=JSON.parse(await file.text());
      if(item.format!=='TS-plan-147'||typeof item.name!=='string'||!item.name.trim()||item.name.length>40||!Array.isArray(item.plan.stages)||item.plan.stages.length>64)throw Error('无效预设');
      const c=analyze(item.plan);
      if(c.error)throw Error(c.error);
      item.plan.stages.forEach((s:Spec,i:number)=>{if(s.placement)validatePlacement(s.placement,c.rows[i]!.input)});
      if(saved.some(p=>p.name===item.name))throw Error('名称重复，请先重命名原预设');
      await savePresets([...saved,{name:item.name,plan:item.plan}]);
    }catch(e){setNote('导入失败 · '+(e as Error).message)}
  }
  async function create(){
    if(busy||!ready||!name.trim())return;
    const issue=drawIssue(plan,roster.slice(0,initial),config.ratings);
    if(issue){report(issue);return}
    setBusy(true);report('');
    try{
      if(linked){
        const b=decodeBook(currentRaw()),l=b.leagues.find(t=>t.id===linked.id);
        const current=l&&loadLeague(l,b);
        if(!current||current.season!==linked.season||ids.some(id=>current.ratings[id]!==linked.ratings[id]))
          throw Error('系列实力或赛季已变化，请重新载入系列赛。');
      }
      const result=register(store.state,ids,name.trim(),{...plan,stages:stages.map(s=>s.kind==='group'?{...s,priority:s.priority??(s.ranking==='difference'?'DWH':'WDH')}:s)},draw,config,regionId,linked?.year,linked?.id);
      if(result.kind==='legacy'){
        if(await store.update(result.create,'赛事已创建。'))(onKnockout??onCreated)();
      }else if(result.kind==='swiss'){
        if(await multi.update(m=>({...m,events:[...m.events,result.event],activeEventId:result.event.id}),'瑞士轮已创建。'))(onSwiss??onCreated)();
      }else if(await multi.update(m=>insertComposed(m,result.event),'赛事已创建。'))onCreated();
    }catch(e){report((e as Error).message)}finally{setBusy(false)}
  }
  function jump(i:number){

    if(i===0)atStage(0);
    go(i);show('');setUndo(null);report('');choose('');
    window.scrollTo({top:0,behavior:'instant'});
  }
  const bo=(label:string,value:number,change:(v:number)=>void)=><label className="field">{label}<select aria-label={label} value={value} onChange={e=>change(+e.target.value)}>
    {Array.from({length:50},(_,i)=><option key={i} value={i*2+1}>BO{i*2+1}</option>)}</select></label>;
  const problem=check.error||(tab>=2&&ready&&drawIssue(plan,roster.slice(0,initial),config.ratings))||(!planning&&tab>0&&!ready?'第 '+(missing+1)+' 阶段已选 '+(lists[missing]?.length??0)+' / '+check.rows[missing]?.direct+' 队':tab===4&&!name.trim()?'请在赛制编排填写赛事名称':'');
  return <div className="flow qb page-stack" data-draft-values={JSON.stringify({name,plan,draw,lists,config,regionId})}>
    <header className="qb-head"><div><small>新建赛事　›　自定义编排</small><h1>{planning?'编排系列赛赛事':'创建自由组合赛事'}</h1></div>
      <div className="qb-row"><button onClick={()=>{setNote('');show('book')}}><Glyph id="book"/>预设库</button>
      <button disabled={!!check.error} onClick={()=>{setNote('');show('save')}}><Glyph id="save"/>存为预设</button></div></header>
    {planning&&<div className="qb-row"><button onClick={planning.cancel}>取消编排</button><button className="primary-button" disabled={!!check.error||!name.trim()} onClick={()=>planning.apply(name.trim(),plan)}>保存至赛程</button></div>}
    <nav aria-label="创建步骤" className="qb-tabs">{steps.map((n,i)=><button type="button" key={n} aria-pressed={tab===i} disabled={busy} onClick={()=>jump(i)}><span>{i+1}</span>{n}</button>)}</nav>
    {series&&<Modal title="载入系列赛实力" onCancel={()=>show('')}>
      <p>载入系列赛最新结算的实力。创建后仍需在系列赛时间线加入本届，才能记录荣誉。</p>
      {!series.leagues.length&&<p>暂无系列赛，可在「模拟设置」手动填写分数。</p>}
      {series.leagues.map(l=><button key={l.id} disabled={!l.seasons.at(-1)?.g2&&!l.seasons.at(-1)?.stable} onClick={()=>{
        const selected=loadLeague(l,series);
        if(selected){link(selected);setConfig({...config,mode:'strength',ratings:selected.ratings});show('')}
      }}>{l.name}{!l.seasons.at(-1)?.g2&&!l.seasons.at(-1)?.stable?' · 未开启赛年':''}</button>)}<button onClick={()=>show('')}>关闭</button>
    </Modal>}
    {popup==='quick'&&<QuickBuild close={()=>show('')} apply={applyPlan}/>}
    {popup==='book'&&<Modal title="预设库" className="qb-book" onCancel={()=>show('')}>
      <button className="qb-close" aria-label="关闭预设库" onClick={()=>show('')}>×</button>
      <h3>我的预设 · {saved.length}</h3>{note&&<p role="status">{note}</p>}
      <label>导入赛制预设 <input type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void importPlan(f)}}/></label>
      {saved.map((p,i)=><div className="qb-row" key={p.name}><button className="fl-grow" onClick={()=>applyPlan(p.plan,p.name)}>{p.name} · {p.plan.size} 队</button>
        <button onClick={()=>{const name=prompt('预设名称',p.name)?.trim();if(name&&name.length<=40&&!saved.some(x=>x.name===name))void savePresets(saved.map((x,j)=>i===j?{...x,name}:x))}}>重命名</button>
        <button onClick={()=>{const name=prompt('复制为',p.name+' 副本')?.trim();if(name&&name.length<=40&&!saved.some(x=>x.name===name))void savePresets([...saved,{...p,name}])}}>复制</button>
        <button onClick={()=>downloadJson('TS-plan-'+(i+1)+'.json',JSON.stringify({format:'TS-plan-147',...p}))}>导出</button>
        <button aria-label={'删除预设 '+p.name} onClick={()=>{if(confirm('删除本机预设「'+p.name+'」？'))void savePresets(saved.filter((_,j)=>i!==j))}}>删除</button></div>)}
      <h3>组合预设</h3>{presets.map(p=><button className="qb-preset" key={p.name} onClick={()=>applyPlan(p.plan,p.name)}>{p.name}<small>{p.plan.size} 队　→</small></button>)}
    </Modal>}
    {popup==='save'&&<Modal title="存为预设" className="qb-book" onCancel={()=>show('')}>
      <label className="field">预设名称<input maxLength={40} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      {note&&<p role="status">{note}</p>}
      <div className="dialog-actions"><button onClick={()=>show('')}>取消</button><button className="primary-button" disabled={!title.trim()||!!check.error} onClick={()=>{
        if(saved.some(p=>p.name===title.trim())){if(confirm('使用当前编排更新同名预设？'))void savePresets(saved.map(p=>p.name===title.trim()?{...p,plan}:p));return}
        void savePresets([...saved,{name:title.trim(),plan}]);
      }}>保存预设</button></div>
    </Modal>}
    {tab===0&&<>
    <div className="qb-basics">
      <label className="field">赛事名称<input aria-label="赛事名称" required maxLength={60} placeholder="例如 春季邀请赛" value={name} onChange={e=>setName(e.target.value)}/></label>
      {numberField('首阶段参赛队数',initial,n=>update({size:size-initial+n,stages}),64)}
      <div className="qb-total"><small>总报名人数</small><b>{size} <small>队</small></b></div>
    </div>
    <div className="qb-row qb-order"><h2>阶段顺序</h2><small>{stages.length} 个阶段</small>
      <button className="qb-launch" aria-haspopup="dialog" onClick={()=>show('quick')}><Glyph id="bolt"/>快速构建赛事</button>
      <button className="qb-clear" onClick={()=>{setUndo({plan,lists,label:''});setPlan({size:initial,stages:[]});select([]);pick(0);choose('');report('');show('')}}>从空白开始</button>
    </div>
    {undo&&<div className="qb-row" role="status"><small>{undo.label?'已套用「'+undo.label+'」':'已清空阶段'}{undo.label&&undo.lists.flat().length>size?' · 已移除超出名额的队伍':''}</small>
      <button onClick={()=>{update(undo.plan);select(undo.lists);pick(0)}}>{undo.label?'撤销套用':'撤销清空'}</button></div>}
    <div className="qb-path">{stages.map((s,i)=>{
      const row=check.rows[i]!,last=i===stages.length-1;
      const targets=s.kind==='swiss'?[8,16]:s.kind==='double'?[8,10]:[];
      const champion=last&&check.championship;
      return <Fragment key={i}>{i>0&&<button className="seat-join" onClick={()=>{atStage(i);jump(2)}}>↓ 衔接设置 · {caption(s,i)}　→</button>}<section className={'qb-stage qb-'+s.kind} key={i} aria-label={'第 '+(i+1)+' 阶段'}>
        <span className="qb-pin">{i+1}</span>
        <div className="qb-row qb-stage-head"><span className="qb-symbol"><Glyph id={s.kind}/></span>
          <select aria-label={'第'+(i+1)+'阶段赛制'} value={s.kind} onChange={e=>{const changed=newSpec(e.target.value as Kind,row.input);update({size,stages:stages.map((st,j)=>i===j?{...changed,invites:st.invites??0}:st)})}}>
            {kinds.map(k=><option key={k} value={k}>{labels[k]}</option>)}</select>
          <span className="fl-grow">{i>0&&row.direct>0&&row.advanced+' 晋级 + '+row.direct+' 直邀 · '}{row.input} 队　→　<b>{row.problem?'待调整':champion?'冠军':row.output+' 队'}</b></span>
          <div className="qb-sort">
          <button aria-label={'上移第'+(i+1)+'阶段'} disabled={i===0} onClick={()=>move(i,-1)}>↑</button>
          <button aria-label={'下移第'+(i+1)+'阶段'} disabled={last} onClick={()=>move(i,1)}>↓</button>
          <button aria-label={'移除第'+(i+1)+'阶段'} onClick={()=>remove(i)}>×</button></div>
        </div>
        <div className="qb-params">
          {i>0?<label className="field">直邀队数<input aria-label={'第'+(i+1)+'阶段直邀队数'} type="number" min={0} max={62} value={row.direct||''} placeholder="0" onChange={e=>invite(i,Number(e.target.value))}/></label>:!isGroup(s)&&<div className="field">参赛队数<span>{row.input} 队</span></div>}
          {s.kind==='gsl'&&<>{numberField('组数',s.groups,groups=>replace(i,{groups}),16)}<div className="field">每组 4 队<span>2 胜晋级 / 2 负淘汰</span></div></>}
          {s.kind==='group'&&<>{(s.byeFirst||stages[i+1]?.kind==='swiss'&&stages[i+2]?.kind==='swiss')&&<label className="field">小组第一<select value={s.byeFirst?'yes':'no'} onChange={e=>replace(i,{byeFirst:e.target.value==='yes'?true:undefined})}><option value="no">正常晋级</option><option value="yes">直通第二次瑞士轮</option></select></label>}<label className="field">循环次数<select value={s.cycles??1} onChange={e=>replace(i,{cycles:+e.target.value as 1|2})}><option value="1">单循环</option><option value="2">双循环</option></select></label>{numberField('组数',s.groups,groups=>replace(i,{groups}),26)}
            {numberField('每组取前',s.take,take=>replace(i,{take}),32)}</>}
          {s.kind==='swiss'&&<div className="field">晋级条件<span>{row.input===8?'2 胜 / 2 负':row.input===16?'3 胜 / 3 负':'待调整'}</span></div>}
          {s.kind==='double'&&<div className="field">晋级目标<span>冠军</span></div>}
          {s.kind==='single'&&numberField('晋级队数',s.take,take=>replace(i,{take}),Math.max(1,row.input-1))}
          {bo(s.kind==='swiss'?'普通轮 BO':isGroup(s)?'小组 BO':'常规 BO',s.bo,bo=>replace(i,{bo}))}
          {s.kind==='group'?<label className="field">排名优先级<select value={s.priority??(s.ranking==='difference'?'DWH':'WDH')} onChange={e=>replace(i,{priority:e.target.value,ranking:e.target.value.startsWith('D')?'difference':'wins'})}>{['WDH','WHD','DWH','DHW','HWD','HDW'].map(o=><option value={o} key={o}>{o.split('').map(x=>x==='W'?'胜场':x==='D'?'净胜分':'交手').join(' → ')}</option>)}</select></label>:s.kind==='gsl'?null:
          (s.kind==='swiss'||champion)?bo(s.kind==='swiss'?'决定轮 BO':'总决赛 BO',s.decisive,decisive=>replace(i,{decisive})):
          <div className="field">结束条件<span>取前 {s.take} 队</span></div>}
          <label className="field">席位分配<select value={s.placement?'custom':s.draw?'draw':'order'} onChange={e=>replace(i,{draw:e.target.value==='draw',placement:undefined})}>
            {s.placement&&<option value="custom">{caption(s,i)}</option>}
            <option value="draw">随机抽签</option><option value="order">{i?'按晋级顺序':'手动排位'}</option></select></label>
        </div>
        {row.problem&&<div className="warning-notice">{row.problem} {i>0&&targets.filter(n=>n>row.input&&n-row.input+size<=64).map(n=><button key={n} onClick={()=>invite(i,n-row.advanced)}>补至 {n} 队</button>)}</div>}
      </section></Fragment>})}</div>
      {popup==='add'?<div className="qb-row qb-insert">{kinds.map(k=><button key={k} disabled={k==='double'&&stages.some(s=>s.kind==='double')} onClick={()=>{add(k);show('')}}><Glyph id={k}/>{labels[k]}</button>)}<button onClick={()=>show('')}>取消</button></div>:
      <button className="qb-add" onClick={()=>show('add')}>＋ 添加阶段</button>}
    </>}
    {planning&&[1,3,4].includes(tab)&&(check.error?<p className="warning-notice">{check.error}</p>:planning.section(tab,plan))}
    {!planning&&tab===1&&<>
      <div className="qb-row"><label className="field">参赛赛区<select value={regionId} onChange={e=>{const id=e.target.value;setRegion(id);select(lists.map(l=>l.filter(pid=>!id||store.state.participants.some(p=>p.id===pid&&p.regionId===id))));choose('')}}><option value="">全部赛区</option>
      {store.state.regions?.filter(r=>!r.archivedAt).map(r=><option value={r.id} key={r.id}>{r.name}</option>)}</select></label>
      <button onClick={onGoTeams}>队伍管理 · {store.state.participants.length} 支</button></div>
      <div className="fl-line"><h3 className="fl-grow">参赛队伍 · {ids.length} / {size}</h3>
      <button type="button" disabled={!!check.error||ready} onClick={fill}>按队伍库顺序补齐</button>
      <button type="button" disabled={!ids.length} onClick={()=>{select([]);choose('')}}>清空选择</button></div>
    {stages.length>0&&<>
      {hasLater&&<>
        <small>先选入场阶段，再点选队伍。其他阶段已报名的队伍会自动隐藏。下方可直接交换两队的入场阶段。</small>
        <div className="fl-line fl-chips">{check.rows.map((row,i)=>(row.direct>0||!!lists[i]?.length)&&
          <button type="button" key={i} aria-pressed={active===i} onClick={()=>pick(i)}>
            第 {i+1} 阶段 · {row.title}{i?'直邀':'首发'}　{lists[i]?.length??0} / {row.direct}
          </button>)}</div>
        <div className="fl-step">
          <div className="fl-line"><b className="fl-grow">{exchange?'选择空位或点击另一阶段的队伍交换位置':'各阶段报名名单'}</b>
            {exchange&&<button type="button" onClick={()=>choose('')}>取消交换</button>}</div>
          {check.rows.map((row,i)=>(row.direct>0||!!lists[i]?.length)&&<div className="fl-line fl-chips" key={i}>
            <small>第 {i+1} 阶段</small>
            {!lists[i]?.length&&<small>待选择</small>}
            {exchange&&!lists[i]?.includes(exchange)&&(lists[i]?.length??0)<row.direct&&
              <button type="button" onClick={()=>moveTeam(i)}>移至第 {i+1} 阶段</button>}
            {lists[i]?.map(id=><button type="button" key={id} aria-pressed={exchange===id} onClick={()=>{
              if(!exchange||lists[i]?.includes(exchange)){choose(exchange===id?'':id);return}
              select(lists.map(l=>l.map(x=>x===id?exchange:x===exchange?id:x)));choose('');
            }}>{roster.find(p=>p.id===id)?.displayName}</button>)}
          </div>)}
        </div>
      </>}
      <div className="fl-line">
        <b className="fl-grow">正在选择第 {active+1} 阶段{active?'直邀队':'参赛队'}</b>
        <button type="button" disabled={!selected.length} onClick={()=>setList(active,[])}>清空本阶段</button>
      </div>
      {selected.length>quota&&<p className="warning-notice">本阶段超出 {selected.length-quota} 个名额，请取消多选的队伍或移到其他阶段。</p>}
      <TeamPicker key={active} participants={available} regions={store.state.regions??[]} grouped selected={selected}
        limit={Math.max(0,Math.min(quota,64))} onChange={teams=>setList(active,teams)}/>
    </>}

    </>}
    {tab===2&&(check.error?<p className="warning-notice">{check.error}</p>:!planning&&!ready&&!start?<div className="fl-step">请先完成报名。 <button onClick={()=>jump(1)}>选择参赛队伍</button></div>:first&&<SeatStudio setSource={setSource} loadScores={()=>show('ratings')} plan={plan} roster={ready?roster:check.rows.flatMap((r,k)=>Array.from({length:r.direct},(_,j)=>roster.find(x=>x.id===lists[k]?.[j])??{id:'tmp-'+(j+r.start),participantId:String(r.start+j),seed:r.start+j+1,displayName:'报名位 '+(j+1)}))} ratings={config.ratings} draw={draw} start={start} replace={replace} redraw={redraw}/>)}
    {!planning&&tab===3&&<div className="fl-step"><h3>模拟模式与战队实力</h3><div className="qb-row"><button onClick={()=>show('ratings')}>载入系列赛实力</button>
      {linked&&<button onClick={()=>{link(undefined);setConfig({...config,ratings:{}})}}>取消关联</button>}</div>
      {linked?<><p>{linked.year?'G2+':'稳定版'} · {linked.label}　已载入赛前实力。</p><div className="fl-grid">{roster.map(p=><div className="fl-slot" key={p.id}>{p.displayName}　{(config.ratings[p.id]??1500).toFixed(1)}</div>)}</div></>:<>
      {config.mode==='strength'&&<p>稳定版 · 基础实力默认 1500。临场最多偏离 30 分，每场结束最多变化 8 分。</p>}
      <SimulationFields entries={roster} config={config} onChange={setConfig}/></>}</div>}
    {!planning&&tab===4&&<section className="fl-step page-stack"><h2>{name||'未命名赛事'}</h2>{config.mode==='strength'&&<b>{linked?.year?'G2+':'稳定版'} · {linked?.label??'独立赛事'}</b>}<small>{stages.length} 阶段　·　报名 {ids.length} / {size} 队　·　{check.total} 场（加赛另计）</small>
    {stages.map((s,i)=><div className="qb-row" key={i}><b>{i+1} · {labels[s.kind]}</b><span className="fl-grow">{check.rows[i]!.input} 队 → {i===stages.length-1&&check.championship?'冠军':check.rows[i]!.output+' 队'}</span>
      <span>{caption(s,i)}</span><b>BO{s.bo}{(s.kind==='swiss'||i===stages.length-1&&check.championship)&&' / BO'+s.decisive}</b></div>)}</section>}
    {(error||multi.error||store.error)&&<p className="warning-notice" role="alert">{error||multi.error||store.error}</p>}
    <footer className="qb-row qb-footer">
      {tab>0&&<button onClick={()=>jump(tab-1)}>← 上一步</button>}
      {problem?<span className="fl-grow warning-notice">{problem}</span>:<><b>✓ 名额匹配</b><small className="fl-grow">{size} 队 · {check.total} 场（加赛另计）</small></>}
      {planning?<button className="primary-button" disabled={!!check.error||!name.trim()} onClick={()=>tab===4?planning.apply(name.trim(),plan):jump(tab+1)}>{tab===4?'保存至赛程':'下一步 · '+steps[tab+1]+' →'}</button>:<button className="primary-button" disabled={!!problem||busy||tab===4&&(store.blocked||multi.blocked)} onClick={()=>tab===4?void create():jump(tab+1)}>{tab===4?'创建赛事':'下一步 · '+steps[tab+1]+' →'}</button>}
    </footer>
  </div>;
}
