import {Modal} from '../components/Modal';
import {spec,type Plan,type Kind} from './plan';

const plan=(size:number,...stages:Plan['stages']):Plan=>({size,stages});
const group=()=>spec('group',4,2);
const hybrid=(n:number)=>plan(n,spec('single',1,8),spec('double'));
export const startingPlan=plan(24,group(),{...spec('swiss'),invites:8},spec('double'));
export const shortcuts:[string,string,string,Kind,string,Plan][]=[
  ['独立小组赛','分组赛制','单循环 · 按组取前几名','group','grid',plan(16,group())],
  ['独立瑞士轮','积分配对','8 进 4 / 16 进 8','swiss','swiss',plan(16,spec('swiss'))],
  ['小组赛＋八强','组合赛事','四组前二 · 单败或双败','group','pool',plan(16,group(),spec('double'))],
  ['瑞士轮＋淘汰赛','组合赛事','8 或 16 队 · 晋级后淘汰赛','swiss','playoff',plan(16,spec('swiss'),spec('double'))],
  ['8 队单败','单败淘汰','3 轮 · 7 场','single','tree',plan(8,spec('single'))],
  ['8 队双败','双败淘汰','14 场 · 总决赛不重置','double','double',plan(8,spec('double'))],
  ['16 队单败','单败淘汰','4 轮 · 15 场','single','tree16',plan(16,spec('single'))],
  ['16 队单败转双败','混合淘汰','单败至八强 · 双败','double','hybrid',hybrid(16)],
  ['32 队单败','单败淘汰','5 轮 · 31 场','single','tree32',plan(32,spec('single'))],
  ['32 队单败转双败','混合淘汰','单败至八强 · 双败','double','hybrid32',hybrid(32)],
];
const glyphs={gsl:'M3 4h7v7H3zM14 4h7v7h-7zM7 11v5h10v-5M12 16v5',bolt:'M13.5 2 4 14h7l-.5 8L20 10h-7z',
 go:'M4 12h15m-6-6 6 6-6 6',up:'M12 20V4m-6 6 6-6 6 6',down:'M12 4v16m-6-6 6 6 6-6',close:'M6 6l12 12M6 18 18 6',
 back:'M20 12H4m6-6-6 6 6 6',plus:'M5 12h14M12 5v14',right:'m9 5 7 7-7 7',ok:'M4 12l5 5L20 6',
 save:'M6 3h12v18l-6-4-6 4z M9 8h6 M12 5v6',book:'M3 5h7l2 2h9v13H3z M3 10h18',
 people:'M14 20v-2c0-3-2-5-5-5H7c-3 0-5 2-5 5v2 M11.5 7a3.5 3.5 0 1 0-7 0 3.5 3.5 0 0 0 7 0 M16 4q6 3 0 7M17 14q5 1 5 6',
 group:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 swiss:'M3 6h4l10 12h4M3 18h4L17 6h4M17 3l4 3-4 3M17 15l4 3-4 3',
 single:'M3 4h6v16H3M3 9h6M3 15h6M9 7h6v10H9M15 12h6',
 double:'M3 4h6v7H3M9 7h7v10H9M16 12h5M3 14h6v7H3',
 shuffle:'M3 5h4l9 14h5M16 15l5 4-5 3M3 19h4l3-5M14 9l2-4h5M17 2l4 3-4 4'
};
export function Glyph({id}:{id:keyof typeof glyphs}){
 return <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={glyphs[id]}/></svg>
}
// Diagram paths are generated exclusively from the built-in shapes and dimensions.
function art(kind:string){
 let content='';
 const path=(d:string,o=1)=>'<path d="'+d+'" opacity="'+o+'"/>';
 const dot=(x:number,y:number,r=2.4)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="currentColor" stroke="none"/>';
 const box=(x:number,y:number,w=10,h=9)=>'<rect x="'+x+'" y="'+y+'" rx="2.3" width="'+w+'" height="'+h+'" fill="currentColor" fill-opacity=".14"/>';
 function tree(x:number,width:number,n:number,mid=26,h=42){
   let out='',step=width/Math.log2(n);
   for(let j=0;j<n;j++)out+=dot(x,mid-h/2+(j+.5)*h/n,n>8?1.15:1.9);
   while(n>1){
     const dy=h/n;
     for(let j=0;j<n;j+=2){
      const y=mid-h/2+(j+.5)*dy;
      out+=path('M'+x+' '+y+'h'+step*.6+'v'+dy+'H'+x+'M'+(x+step*.6)+' '+(y+dy*.5)+'H'+(x+step),.84);
     }
     x+=step;n/=2;
   }
   return out+dot(x,mid,3);
 }
 if(kind.startsWith('tree'))content=tree(7,57,kind==='tree'?4:kind==='tree16'?8:16);
 if(kind==='combo')content=box(3,19,14,14)+box(30,5,14,14)+box(30,33,14,14)+path('M17 26h7V12h6M24 26v14h6M44 12h7v28h-7M51 26h13')+dot(64,26,4);
 if(kind==='grid')for(let i=0;i<3;i++)for(let j=0;j<3;j++)content+=box(9+i*19,5+j*15,14,11);
 if(kind==='swiss'||kind==='playoff'){
  const d=kind==='swiss'?28:20;
  for(let j=0;j<3;j++)for(let i=0;i<j+1;i++){let x=6+j*d,y=26+(i-j/2)*18;
   if(j<2)content+=path('M'+x+' '+y+'l'+d+' -9M'+x+' '+y+'l'+d+' 9',.67);
   content+=dot(x,y,3.2)}
  if(d===20)content+=path('M46 8h10v36H46M46 26h20')+dot(66,26,3);
 }
 if(kind.startsWith('double'))content=tree(6,35,4,15,23)+tree(6,35,4,39,19)+path('M41 15h12v24H41M53 27h12')+dot(65,27,3);
 if(kind==='pool')content=box(4,10)+box(18,10)+box(4,30)+box(18,30)+tree(36,29,4);
 if(kind.startsWith('hybrid'))content=tree(5,27,kind==='hybrid'?4:8)+path('M32 26h7V12h10M39 26v14h10M49 12h7v28h-7M56 26h10')+dot(66,26,3)+dot(49,12)+dot(49,40);
 return <svg className="qb-art" aria-hidden="true" viewBox="0 0 72 52" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" dangerouslySetInnerHTML={{__html:content}}/>;
}
export function QuickBuild({apply,close}:{apply:(p:Plan,n:string)=>void;close:()=>void}){
 return <Modal title="快速构建赛事" className="qb-window" onCancel={close}>
   <div className="qb-top"><span>{shortcuts.length} 种赛制</span><button type="button" aria-label="关闭快速构建赛事" onClick={close}>×</button></div>
   <div className="qb-grid">{shortcuts.map(([name,category,desc,kind,shape,p])=><button key={name} type="button" className={'qb-item qb-'+kind} aria-label={'套用'+name} onClick={()=>apply(p,name)}>
     {art(shape)}<span><small>{category}</small><strong>{name}</strong><span>{desc}</span></span><b>→</b>
   </button>)}</div>
 </Modal>
}
