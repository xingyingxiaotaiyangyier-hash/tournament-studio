import {Breakdown,YearPanel} from './G2Panel';
import {PeriodList} from './PeriodList';
import {PeriodEditor} from './PeriodEditor';
import {addItem,dateSort,periodsOf,rearrange,removeItem,withPeriods} from './periods';
import {useMemo,useState,type ReactNode} from 'react';
import type {WorkspaceController} from '../components/ParticipantsPanel';
import type {MultiStageController} from '../application/useMultiStageWorkspace';
import {configureSimulation} from '../application/strengthSettings';
import {withBrowserWrite} from '../infrastructure/browserWrite';
import {Modal} from '../components/Modal';
import {weights,stableLeague,stableSeason,stableHalf,halfOptions,standings,initial,seed,type Item,type Season,type League,type Fact,type Level,type Row} from './league';
import {applyMulti,factsFor,ratingConfig} from './facts';
import {useBook,writeBook} from './data';
import './circuit.css';

export type Stores={store:WorkspaceController;multi:MultiStageController};
const levels=Object.keys(weights) as Level[];
const fmt=(x:number)=>x.toFixed(1);
const diff=(x:number)=>(x>0?'+':'')+x.toFixed(1);
const levelOptions=levels.map(k=><option key={k} value={k}>{k} · ×{weights[k]}</option>);
function LazyDetails({title,children}:{title:string;children:()=>ReactNode}){
  const [opened,setOpened]=useState(false);
  return <details onToggle={e=>setOpened(e.currentTarget.open)}><summary>{title}</summary>{opened&&children()}</details>
}
function Trend({row}:{row:Row}){
  const points=[row.history[0]!.before,...row.history.map(h=>h.after)],min=Math.min(...points),max=Math.max(...points);
  return <><p>{row.name} · {row.wins} 胜 / {row.count} 场 · {row.titles} 冠 · {fmt(min)} 至 {fmt(max)} 分</p>
    <svg role="img" aria-label="历届实力趋势" viewBox="0 0 400 76" className="cs-trend">
      <polyline fill="none" stroke="#69dfc3" strokeWidth="2.5" points={points.map((r,i)=>(6+388*i/(points.length-1))+','+(68-60*(r-min)/Math.max(max-min,1))).join(' ')}/>
    </svg>
    <div className="cs-scroll">{[...row.history].reverse().map((h,i)=><div className="cs-line" key={i}><strong>{h.name}　{fmt(h.before)} → {fmt(h.after)}</strong>
      <small>衰减 {diff(h.decay)} · 战绩 {diff(h.delta)}（{h.count} 场）{h.adjustments?h.adjustments.map(a=><span key={a.name}> · {a.name} 调整 {diff(a.amount)}（±{a.limit}）</span>):h.limit>0&&<> · 自然调整 {diff(h.natural)}（权重 {h.weight.toFixed(2)}，允许 ±{h.limit}）</>}</small></div>)}</div></>
}
function TeamEditor({l,teams,save}:{l:League;teams:Fact['teams'];save:(next:League)=>void}){
  const transfer=l.seasons.find(s=>s.opening);
  const [draft,set]=useState(transfer?.opening??l.initial);
  const apply=()=>save(transfer?{...l,seasons:l.seasons.map(s=>s===transfer?{...s,opening:Object.fromEntries(teams.map(t=>[t.id,draft[t.id]??1500]))}:s)}:{...l,initial:draft});
  return <details><summary>{transfer?'转入稳定版时的起始实力':'初始实力'} · 默认 1500 分</summary>
    <div className="cs-tools"><button onClick={()=>set({})}>统一 1500</button>
    <button onClick={()=>set(Object.fromEntries(teams.map(t=>[t.id,t.r])))}>取首次参赛的数值</button></div>
    <div className="cs-scroll">{teams.map(t=><label key={t.id} className="cs-tools">{t.name}
      <input aria-label={t.name+'初始分'} type="number" step="any" min="0" max="3000" value={Object.hasOwn(draft,t.id)?draft[t.id]:1500} onChange={e=>set({...draft,[t.id]:Number(e.target.value)})}/></label>)}</div>
    <button disabled={Object.values(draft).some(x=>!Number.isFinite(x)||x<0||x>3000)} onClick={apply}>预览初始分变更</button>
  </details>
}
type Prompt={title:string;body:ReactNode;run:()=>Promise<void>;raw:string|null;left:string|null;right:string|null};
export function CircuitPage({store,multi,onOpen,onCreate,preferred,remember}:Stores&{onOpen:(id:string)=>void;onCreate:()=>void;preferred:string;remember:(id:string)=>void}){
  const {raw,book}=useBook();
  const l=book.leagues.find(l=>l.id===preferred)??book.leagues[0];
  const [name,setName]=useState(''),[msg,tell]=useState(''),[prompt,ask]=useState<Prompt|null>(null),[busy,setBusy]=useState(false);
  const [pick,select]=useState(''),[level,setLevel]=useState<Level>('B'),[who,focus]=useState(''),[other,versus]=useState('');
  const [editing,editPeriods]=useState<{season:Season;raw:string|null}|null>(null);
  const [destination,setDestination]=useState('');
  const live=useMemo(()=>factsFor(store.state,multi.state),[store.state,multi.state]);
  const facts=useMemo(()=>new Map([...book.archive.map(f=>[f.id,f] as const),...live]),[live,book]);
  const ledger=useMemo(()=>l&&standings(l,facts),[l,facts]);
  const left=store.rawSnapshot(),right=multi.rawSnapshot();
  async function attempt(run:Prompt['run']){
    setBusy(true);tell('');
    try{await run();ask(null)}catch(e){tell((e as Error).message);ask(null)}finally{setBusy(false)}
  }
  function confirm(title:string,body:ReactNode,run:Prompt['run']){tell('');ask({title,body,run,raw,left,right})}
  async function commit(next:League){
    const leagues=book.leagues.filter(t=>t.id!==next.id);
    await withBrowserWrite(port=>writeBook(port,raw,{...book,leagues:[{...next,lineage:[...next.lineage,crypto.randomUUID()]},...leagues]}));
    editPeriods(null);remember(next.id);tell('系列赛已保存。');
  }
  function preview(next:League,title='确认重算历史榜'){
    const after=standings(next,facts),rows=after.ranking;
    const beforeOrder=l!.seasons.flatMap(s=>s.items),afterOrder=next.seasons.flatMap(s=>s.items);
    const start=afterOrder.findIndex((it,i)=>JSON.stringify(it)!==JSON.stringify(beforeOrder[i]));
    const affected=(start<0?afterOrder:afterOrder.slice(start)).map(i=>facts.get(i.id)?.name).filter(Boolean);
    const removed=ledger!.ranking.filter(r=>!after.table.has(r.id));
    const revised=next.seasons.find(s=>s.periods&&s!==l!.seasons.find(old=>old.id===s.id));
    confirm(title,<>{revised&&<div className="cs-review"><strong>{revised.name} · 共 {revised.periods!.length} 期</strong>
        {periodsOf(revised).map((p,i)=><p key={p.id}>第 {i+1} 期 {p.name} · {p.items.map(it=>facts.get(it.id)?.name??'缺档').join('、')||'空期'} · {after.status.get(JSON.stringify([revised.id,p.id]))}</p>)}</div>}
      <p>从调整位置重新计算后续战绩。已录比分、模拟记录和已载入的赛前分保留原值。</p>
      {affected.length>0&&<details><summary>核对时间线 · {affected.length} 届</summary><p>{affected.join(' → ')}</p></details>}
      <div className="cs-scroll">{rows.map(r=>{
        const h=r.history.at(-1)!;
        return <div className="cs-line" key={r.id}><strong>{r.name}　{fmt(ledger!.table.get(r.id)?.r??initial(next,r.id))} → {fmt(r.r)}</strong>
        {h.adjustments?<small>{h.adjustments.map(a=>a.name+' '+diff(a.amount)+'（±'+a.limit+'）').join(' · ')}</small>:h.limit>0&&<small>{h.name} · 调整前 {fmt(h.after-h.natural)} · 权重 {h.weight.toFixed(2)} · ±{h.limit} · 实际 {diff(h.natural)}</small>}</div>
      })}{removed.map(r=><p key={r.id}>{r.name} 将移出榜单</p>)}</div></>,()=>commit(next))
  }
  const season=l?.seasons.at(-1);
  const roster=store.state.participants.map(t=>({id:t.id,name:t.name,value:l?initial(l,t.id):1500}));
  function nextSeason(){
    if(book.systems?.some(s=>s.season===season?.id&&!s.archived)){tell('该赛年已关联赛事体系，请在赛事体系中复制至下一赛年，或先归档该体系。');return}
    const next=stableSeason(l!);
    preview({...l!,half:season!.stable?l!.half:stableHalf,seasons:[...l!.seasons.slice(0,-1),{...season!,closed:true},next]},
      season!.stable?'结束赛季并进入下一季':'结束赛季，下一季使用稳定版'+(season!.g2?'（继承本季基础分）':''));
  }
  const periods=season?periodsOf(season):[];
  const target=periods.find(p=>p.id===destination)?.id??'';
  function update(s:Season,edit:Partial<Season>,review=true){
    const next={...l!,seasons:l!.seasons.map(v=>v===s?{...v,...edit}:v)};
    if(review)preview(next);else void attempt(()=>commit(next));
  }
  function change(s:Season,it:Item,edit:Partial<Item>){
    const items=s.items.map(v=>v===it?{...v,...edit}:v);
    if(!s.ordered)items.sort(dateSort);
    update(s,{items},edit.star===undefined&&(!!s.periods||!!facts.get(it.id)?.done));
  }
  function move(s:Season,from:number,to:number){
    if(from===to||from<0||to<0||to>=s.items.length)return;
    if(s.periods){
      const periods=periodsOf(s);
      const p=periods.find(v=>v.items.includes(s.items[from]!))!;
      const dest=p.items.indexOf(s.items[to]!);
      if(dest<0)return;
      p.items=rearrange(p.items,p.items.indexOf(s.items[from]!),dest);
      update(s,withPeriods(s,periods),false);
    }else update(s,{items:rearrange(s.items,from,to),ordered:true});
  }
  function load(f:Fact){
    const base=ledger!.bases.get(f.id);
    if(!base){tell('请先完成前期赛事结算。');return}
    const config=ratingConfig(l!,f,base);
    confirm('载入系列实力',<><p>{season?.stable?'使用本期开始前的实力。重复载入不会重抽临场状态。':'使用本赛年的年度状态和基础实力。'}</p>
      {config.form?.g2&&<Breakdown open frame={config.form.g2} entries={f.teams.map(t=>({id:t.entry,displayName:t.name}))}/>}</>,async()=>{
      const ok=f.family==='legacy'?await store.update(w=>({...w,tournaments:w.tournaments.map(t=>t.id===f.id?configureSimulation(t,config):t)}),'已载入系列实力。')
        :await multi.update(m=>applyMulti(m,f,config),'已载入系列实力。',right);
      if(ok)tell('已载入，可进入赛事开始模拟。');
    })
  }
  const items=l?.seasons.flatMap(s=>s.items)??[],used=new Set(items.map(i=>i.id));
  const choices=[...facts.values()].filter(f=>!used.has(f.id)).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
  const selected=choices.find(f=>f.id===pick)??choices[0];
  const events=(l?.seasons.flatMap(s=>periodsOf(s).flatMap(p=>[...p.items].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)))??[]).map(i=>facts.get(i.id)).filter((f):f is Fact=>!!f);
  const teams=[...new Map(events.flatMap(f=>f.teams).reverse().map(t=>[t.id,t])).values()].reverse();
  const names=new Map(teams.map(t=>[t.id,t.name]));
  for(const p of store.state.participants)names.set(p.id,p.name);
  const row=ledger?.table.get(who)??ledger?.ranking[0];
  const stale=prompt&&(prompt.raw!==raw||prompt.left!==left||prompt.right!==right);
  const blocked=store.blocked||multi.blocked||store.needsMigration||multi.needsMigration;
  const timeline=(s:Season)=>{
    const offsets=new Map(s.items.map((it,i)=>[it.id,i]));
    return <>
      <div className="cs-tools"><button onClick={()=>editPeriods({season:s,raw})}>划分时间段</button>
        <small>{s.periods?s.periods.length+' 期 · 手动划分':'默认每届单独一期'}　上早 ↓ 下晚</small>
      </div>
      <PeriodList key={s.id} periods={s===season?periods:periodsOf(s)}>{(p,i)=><div key={p.id} className={s.periods?'cs-period':''}>
        {s.periods&&<div className="cs-period-head">
          <strong>第 {i+1} 期{p.name?' · '+p.name:''}</strong>
          <span>{ledger!.status.get(JSON.stringify([s.id,p.id]))}</span>
          <small>{p.items.length} 届 · 半衰期 {p.half} 期</small>
        </div>}
        {p.items.map((it,index)=>{
    const n=offsets.get(it.id)!;
    const f=facts.get(it.id),base=ledger!.bases.get(it.id);
    const loaded=f?.seed===seed(l!,it.id)&&(s.stable?!f.g2&&!!base&&f.teams.every(t=>t.r===base.get(t.id)):!!s.g2&&s.g2.seed===f?.g2?.year);
    return <article key={it.id} className="cs-event" draggable onDragStart={e=>e.dataTransfer.setData('text/plain',it.id)}
      onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();move(s,s.items.findIndex(i=>i.id===e.dataTransfer.getData('text/plain')),n)}}>
      <div className="cs-tools"><b>{s.periods?index+1:n+1}　{f?.name??'缺少赛事，请导入原档'}</b>
      <span>{!live.has(it.id)?'归档':f?.done?'已完赛':f?.started?'进行中':'待开赛'}</span>
      {f?.champ&&<span>冠军 · {names.get(f.champ)}</span>}</div>
      {f?.qualifiers&&<details><summary>{f.family==='swiss'?'瑞士轮晋级名单':'出线名单'}</summary>{f.qualifiers.map(g=><p key={g.group}>{g.group}{f.family==='swiss'||g.group==='晋级'?'':' 组'}　{g.teams.map((id,i)=>(f.family==='swiss'||g.group==='晋级'?'':(i+1)+'. ')+(names.get(id)??f.teams.find(t=>t.id===id)?.name)).join('　')}</p>)}</details>}
      <div className="cs-tools"><input aria-label="赛事日期" type="date" value={it.date.slice(0,10)} onChange={e=>{if(e.target.value)change(s,it,{date:e.target.value})}}/>
      <select aria-label="本届级别" value={it.level} onChange={e=>change(s,it,{level:e.target.value as Level})}>{levelOptions}</select>
      <button aria-label="上移" disabled={s.periods?!index:!n} onClick={()=>move(s,n,n-1)}>↑</button><button aria-label="下移" disabled={s.periods?index===p.items.length-1:n===s.items.length-1} onClick={()=>move(s,n,n+1)}>↓</button>
      <button onClick={()=>change(s,it,{star:!it.star})}>{it.star?'★ 已收藏':'☆ 收藏'}</button></div>
      {f&&s.g2&&!loaded&&!f.started&&<p role="status">尚未使用本赛年 G2+，请在开赛前载入。</p>}
      <small>{!s.periods&&<>半衰期 {it.half} 期 · </>} {it.manual?'仅人工':'全部来源'} · {f?.results.length??0} 场 {loaded?'· 已载入系列实力':''}</small>
      <div className="cs-tools">{f&&live.has(it.id)&&<>
        {s.stable&&!s.closed&&!f.started&&!loaded&&<small>{base?'请在开赛前载入本期实力。':'等待前期结算。'}</small>}
        {(s.g2||s.stable&&base)&&!s.closed&&!f.started&&!f.locked&&<button className="cs-primary" onClick={()=>load(f)}>{loaded?'重新载入':'载入系列实力'}</button>}
        <button onClick={()=>onOpen(f.family+':'+f.id)}>进入赛事</button></>}
        <button onClick={()=>update(s,removeItem(s,it.id))}>移出系列</button>
      </div>
      {f?.g2&&<Breakdown frame={f.g2} entries={f.teams.map(t=>({id:t.entry,displayName:names.get(t.id)??t.name}))}/>}
      {f&&!f.g2&&base&&<LazyDetails title="赛前分与临场状态">{()=><div className="cs-scroll">{f.teams.map(t=><p key={t.id}>{names.get(t.id)}　系列 {fmt(base!.get(t.id)!)} · 本届 {fmt(t.r)} · 状态 {diff(t.form)}</p>)}</div>}</LazyDetails>}
    </article>
  })}</div>}</PeriodList>{s.ordered&&!s.periods&&<button onClick={()=>update(s,{ordered:false,items:[...s.items].sort(dateSort)})}>恢复按日期排列</button>}
    {s.periods&&<button onClick={()=>update(s,{periods:undefined,ordered:false,items:[...s.items].sort(dateSort)})}>取消划分并按日期排列</button>}</>;
  };
  return <div className="cs-page page-stack">
    <section className="panel-card"><div className="cs-tools"><h2>系列赛</h2>
      {l&&<select aria-label="切换系列" value={l.id} onChange={e=>remember(e.target.value)}>{book.leagues.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>}
      <input placeholder="系列名称" maxLength={60} value={name} onChange={e=>setName(e.target.value)}/>
      <button className="cs-primary" disabled={blocked||busy||!name.trim()} onClick={()=>attempt(async()=>{await commit(stableLeague(name.trim()));setName('')})}>创建系列</button></div>
      <p>{season&&!season.stable?'旧赛季继续按原规则运行。结束本季后，下一季自动使用稳定版。':'稳定版 · 每期结束后按对手和战绩更新实力，同期赛事共用赛前分。未参赛不扣分。'}</p>
      {msg&&<p role="status">{msg}</p>}
    </section>
    {l&&season&&ledger&&<div className="cs-grid" key={l.id}>
      <section className="panel-card"><h2>{season.name} · 赛事时间线</h2>
        {season.g2&&<YearPanel year={season.g2} teams={roster}/>}
        {season.stable&&<details><summary>稳定版 · 查看当前实力和规则</summary>
          <p>开赛状态 ±20 分，每场最多变动 8 分，临场总偏差最多 30 分。胜负按单局实力计算。</p>
          <p>每期战绩最多调整 30 分。半衰期只减缓本季连续涨跌，不将实力拉回 1500。赛季末自然调整最多 12 分。</p>
          <div className="cs-scroll">{roster.sort((a,b)=>ledger.rating(b.id)-ledger.rating(a.id)).map(t=><p key={t.id}>{t.name}　{fmt(ledger.rating(t.id))}</p>)}</div>
        </details>}
        <div className="cs-tools"><label>{season.stable?'本季战绩半衰期':'历史榜半衰期'} <select value={l.half} onChange={e=>attempt(()=>commit({...l,half:+e.target.value}))}>{halfOptions(season.stable).map(n=><option key={n} value={n}>{n} 期</option>)}</select></label>
          <label>{season.stable?'自然调整':'历史榜调整'} <select value={season.mode} onChange={e=>update(season,{mode:e.target.value as Season['mode']},!!season.items.length)}><option value="season">赛季末</option>{!season.stable&&<option value="event">每届结束</option>}<option value="off">关闭</option></select></label>
          
          <label><input type="checkbox" checked={l.manual} onChange={()=>attempt(()=>commit({...l,manual:!l.manual}))}/> 只计人工</label></div>
        <small>{season.stable?'新设置用于新增时间段。已载入的赛事可在开赛前重新载入。':'以上设置只影响历史榜。'}</small>
        <div className="cs-tools"><button onClick={()=>preview({...l,seasons:l.seasons.map(s=>s.stable!==season.stable?s:({...s,periods:s.periods?.map(p=>({...p,half:l.half})),items:s.items.map(i=>({...i,half:l.half,manual:l.manual}))}))},'将半衰期和来源应用至同版本赛季')}>预览重算历史</button>
        <button onClick={onCreate}>新建赛事</button>{(season.g2||season.stable)&&<small>自动载入本赛年，创建后在下方加入本季。</small>}</div>
        <div className="cs-tools"><select aria-label="选择加入的赛事" disabled={!choices.length} value={selected?.id??''} onChange={e=>select(e.target.value)}>
          {!choices.length&&<option>暂无可加入赛事</option>}{choices.map(f=><option value={f.id} key={f.id}>{f.name} · {f.date.slice(0,10)}</option>)}</select>
          <select aria-label="赛事级别" value={level} onChange={e=>setLevel(e.target.value as Level)}>{levelOptions}</select>
          {!!periods.length&&<select aria-label="加入时间段" value={target} onChange={e=>setDestination(e.target.value)}>
            <option value="">单独一期</option>
            {periods.map((p,i)=><option value={p.id} key={p.id}>第 {i+1} 期 · {p.name||facts.get(p.items[0]?.id??'')?.name||'空期'}</option>)}
          </select>}
          <button className="cs-primary" disabled={!selected||!!blocked||busy} onClick={()=>{if(selected){
            const next=addItem(season,{id:selected.id,date:selected.date,level,half:l.half,manual:l.manual},target);
            update(season,next,(!!target||selected.done)&&season.items.length>0)
          }}}>加入本季</button></div>
        {timeline(season)}
        {ledger.pending.size>0&&<p>还有 {ledger.pending.size} 届计分赛事未完成或缺少原档，请先完赛、移出或设为不计分。</p>}
        <button className="cs-primary" disabled={!!season.stable&&!season.items.length||!!ledger.pending.size} onClick={nextSeason}>{season.stable?'结束赛季':'结束本季并转入稳定版'}</button>
        {l.seasons.slice(0,-1).reverse().map(s=><LazyDetails key={s.id} title={s.name+' · '+s.items.length+' 届'}>{()=>timeline(s)}</LazyDetails>)}
      </section>
      <section className="panel-card"><h2>{season.stable?'系列实力榜':'历史榜 R'}</h2>
        {events.filter(f=>!f.g2&&f.started&&!f.done&&f.seed===seed(l,f.id)).map(f=><details key={f.id} open><summary>赛中 · {f.name}</summary><div className="cs-scroll">{[...f.teams].sort((a,b)=>b.r+b.form-a.r-a.form).map(t=><p key={t.id}>{names.get(t.id)}　正式 {fmt(ledger.table.get(t.id)?.r??initial(l,t.id))} · 临场 {diff(t.form)} · 有效 {fmt(Math.max(0,Math.min(3000,t.r+t.form)))}</p>)}</div></details>)}
        {!row&&<p>首个计分时间段结算后显示排名，默认初始分 1500。</p>}
        <div className="cs-scroll">{ledger.ranking.map((r,i)=><button className={'cs-rank '+(row===r?'active':'')} key={r.id} onClick={()=>{focus(r.id);versus('')}}><span>{i+1}　{names.get(r.id)}</span><b>{fmt(r.r)}　{diff(r.r-r.history.at(-1)!.before)}</b></button>)}</div>
        {row&&<><Trend row={{...row,name:names.get(row.id)??row.name}}/>
        <LazyDetails title="历史交手 · 按对手筛选">{()=><>
          <select value={other} onChange={e=>versus(e.target.value)}><option value="">全部对手</option>{teams.filter(t=>t.id!==row.id).map(t=><option key={t.id} value={t.id}>{names.get(t.id)}</option>)}</select>
          <div className="cs-scroll">{events.slice().reverse().map(f=>f.results.map((m,i)=>{
            if(m.a!==row.id&&m.b!==row.id)return null;
            const a=m.a===row.id,rival=a?m.b:m.a,y=a?m.y:1-m.y;
            if(other&&rival!==other)return null;
            return <p key={f.id+i}>{f.name} · {names.get(rival)} · BO{m.bo} {y===1?'胜':y===0?'负':'平'} · {m.origin} · 状态 {diff(m.offset[a?0:1])}</p>
          }))}</div></>}</LazyDetails></>}
        {(!!teams.length||season.stable)&&<TeamEditor key={l.lineage.at(-1)} l={l} teams={season.stable?[...teams,...roster.filter(t=>!teams.some(v=>v.id===t.id)).map(t=>({id:t.id,entry:t.id,name:t.name,form:0,r:t.value}))]:teams} save={preview}/>}
      </section>
    </div>}
    {editing&&<PeriodEditor season={editing.season} facts={facts} half={editing.season.stable===season?.stable?l!.half:4} stale={editing.raw!==raw}
      onClose={()=>editPeriods(null)} onPreview={s=>preview({...l!,seasons:l!.seasons.map(v=>v.id===s.id?s:v)},'确认时间段与历史榜变化')}/>}
    {prompt&&<Modal title={prompt.title} onCancel={()=>ask(null)}>{prompt.body}{stale&&<p>存档发生变化，请取消并重新预览。</p>}<div className="dialog-actions"><button className="secondary-button" onClick={()=>ask(null)}>取消</button><button disabled={busy||!!stale||!!blocked} className="primary-button" onClick={()=>attempt(prompt.run)}>确认应用</button></div></Modal>}
  </div>
}
