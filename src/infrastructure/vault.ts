export type Snapshot={id:number;label:string;rev:number;at:string;auto:number};
export type Inventory={snapshots:Snapshot[];active:number;bytes:number};
type Cards=[string,import('../flow/cardCache').FlowCard][];
type Records=[string,string][];
declare global{
 interface Window{
  StudioVault?:{
   status():Promise<{source?:number;revision:number}>;
   load(id?:number,keys?:string[]):Promise<Records>;
   migrate(rows:Records,cards:Cards):Promise<void>;
   save(revision:number,rows:[string,string|null][],cards:Cards):Promise<number>;
   backup(rev:number,label:string):Promise<number>;
   verify(id?:number):Promise<number>;
   list():Promise<Inventory>;
  }
 }
}
export function vault(){
 if(!window.StudioVault)throw Error('需要 Windows 桌面版存档服务');
 return window.StudioVault;
}
