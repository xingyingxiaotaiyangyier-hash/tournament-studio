const icons:Record<string,string>={
 trophy:'M7 3h10v6a5 5 0 0 1-10 0z M7 5H3v2q0 5 5 5m9-7h4v2q0 5-5 5m-4 2v5m-4 2h8M9 19h6',
 net:'M9 2h6v5H9zM2 16h6v5H2zM16 16h6v5h-6zM12 7v5m-7 4v-4h14v4',
 bars:'M2 20h20M5 17V9m7 8V3m7 14v-6',plus:'M12 5v14M5 12h14',
 team:'M14 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2m9-13a3 3 0 1 1-6 0 3 3 0 1 1 6 0M16 4a3 3 0 0 1 0 6m1 4q5 0 5 6',
 pin:'M12 22C7 16 4 12 4 9a8 8 0 1 1 16 0c0 3-3 7-8 13M15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 box:'M3 4h18v4H3zM5 8v12h14V8m-9 4h4',settings:'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
 right:'m9 6 6 6-6 6',arrow:'M3 12h17m-6-6 6 6-6 6',minus:'M5 12h14',x:'m6 6 12 12M18 6 6 18',check:'m4 12 5 5 11-11',
 fit:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',edit:'m15 5 4 4M4 16l13-13 4 4-13 13-5 1z',copy:'M9 9h12v12H9zM5 15H3V3h12v2',
 link:'M10 13a5 5 0 0 1 1-6l3-3a5 5 0 0 1 7 7l-3 3m-4-3a5 5 0 0 1-1 6l-3 3a5 5 0 0 1-7-7l3-3',
 play:'M6 4l13 8-13 8z',calendar:'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18',
 grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 list:'M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1',
 crown:'M2 6l5 5 5-8 5 8 5-5-3 12H5zM6 21h12',
 china:'m3 18 4-11 5 4 5-4 4 11-9-4zM9 5l3-3 3 3M8 19l4 3 4-3',
 pac:'M2 9c6-1 6-7 12-5l-4 5c3-2 8-3 12-1l-3 5Q16 20 8 21l4-6-7 2 4-6z',
 eu:'m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3zM4 4l2 2m12 12 2 2m0-16-2 2M4 20l2-2',
 us:'m2 5 10 3 10-3-4 6-6 3-6-3zM5 15l7 4 7-4M12 8v6',
 wild:'m12 2 9 10-9 10-9-10zM12 7l4 5-4 5-4-5z',
 layers:'m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5'
};

export function I({k}:{k:string}){return <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[k]}/></svg>}
export function Trophy(){return <svg viewBox="0 0 80 80" fill="currentColor" aria-hidden="true"><path d="M16 9h48l-3 7H19zM20 19h40l-5 20-15 13-15-13zM35 52l5 4 5-4 2 9H33zM30 63h20l5 6H25z"/><path opacity=".5" d="M5 13h10l1 6h-5l3 11 8 5 2 7-15-9zm70 0H65l-1 6h5l-3 11-8 5-2 7 15-9zM22 71h36v3H22z"/><path d="m40 21 3 7 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1z" fill="var(--sheet)"/></svg>}
export function Badge({index}:{index:number}){
 const names=['china','pac','eu','us','bars','wild','crown','team']
 const color=['red','cyan','purple','blue','gold','ok','gold','cyan'][index%8]
 return <span className="emblem" style={{'--tone':'var(--'+color+')'} as React.CSSProperties}><I k={names[index%8]!}/></span>
}
