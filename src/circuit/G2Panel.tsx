import {effective,type Snapshot,type Year} from './g2';
import './g2.css';

type Entry={id:string;displayName:string};
const number=(v:number)=>v.toFixed(1);
const signed=(v:number)=>(v>0?'+':'')+number(v);
export function Breakdown({frame,entries,title='G2+ · 参赛实力明细',open=false}:{frame:Snapshot;entries:Entry[];title?:string;open?:boolean}){
 const rows=entries.map(e=>({...e,...frame.rows[e.id]!})).filter(r=>r.B!==undefined).sort((a,b)=>effective(b)-effective(a));
 return <details className="g2" open={open}><summary>{title} · {rows.length} 队</summary>
 <div><table><thead><tr><th>队伍</th><th>基础 B</th><th>年度 A</th><th>巅峰 P</th><th>特殊 X</th><th>赛事 F</th><th>参赛 S</th></tr></thead>
 <tbody>{rows.map(r=><tr key={r.id}><th>{r.displayName}</th><td>{number(r.B)}</td><td>{signed(r.A)}</td><td>{signed(r.P)}</td><td>{signed(r.X)}</td><td>{signed(r.F)}</td><td>{number(effective(r))}</td></tr>)}</tbody></table></div>
 <small>参赛实力为五项之和。每进入一个新阶段，晋级队更新一次 F，直邀队首次出场使用初始 F。每局按 360 分尺度计算胜率。</small></details>
}
export function YearPanel({year,teams}:{year:Year;teams:{id:string;name:string}[]}){
 const sorted=year?Object.entries(year.teams).sort((a,b)=>b[1].B-a[1].B):[];
 const peak=sorted.find(([,r])=>r.P>0);
 const name=(id:string)=>teams.find(t=>t.id===id)?.name??'历史队伍';
 return <section className="g2-year"><h3>G2+ · 年度实力</h3>
 <p>{peak?'年度巅峰　'+name(peak[0])+'　'+signed(peak[1].P):'本赛年无巅峰队'}　·　{sorted.length} 队</p>
 <details className="g2"><summary>查看基础实力与全年状态</summary><div><table><thead><tr><th>队伍</th><th>基础 B</th><th>年度 A</th><th>巅峰 P</th><th>特殊 X</th></tr></thead><tbody>{sorted.map(([id,r])=><tr key={id}><th>{name(id)}</th><td>{number(r.B)}</td><td>{signed(r.A)}</td><td>{signed(r.P)}</td><td>{signed(r.X)}</td></tr>)}</tbody></table></div></details>
 <small>旧赛季保留年度状态。转入稳定版时只继承基础实力 B。</small></section>
}
