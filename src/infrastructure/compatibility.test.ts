import {afterEach,expect,it,vi} from 'vitest';
import {withBrowserWrite} from './storageGate';
import {WRITE_LOCK} from './compatibility';
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()});
it('checks durable authority inside the existing origin lock and fails closed when unreadable',async()=>{
 const order:string[]=[];
 vi.stubGlobal('navigator',{locks:{request:async(name:string,_options:unknown,callback:()=>Promise<unknown>)=>{
   if(name===WRITE_LOCK+'-admission')return (callback as (lock:object)=>Promise<unknown>)({});
   expect(name).toBe(WRITE_LOCK);order.push('lock');return callback();
 }}});
 vi.stubGlobal('indexedDB',{open(){order.push('authority');throw Error('storage unavailable')}});
 const write=vi.fn();
 await expect(withBrowserWrite(write)).rejects.toThrow('storage unavailable');
 expect(order).toEqual(['lock','authority']);expect(write).not.toHaveBeenCalled();
});
