import {it,expect} from 'vitest';
import {removalList,removalPlan} from './quickDelete';
import {legacyFixture,swissFixture} from '../test/phase4Fixtures';
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage';
import {createLeague,type Book} from '../circuit/league';
import {newYear} from '../circuit/g2';
import {validate} from '../circuit/data';
import {tiers} from '../flow/placement';
import {potRating} from '../flow/SeatStudio';

function fixture(){
 const w=legacyFixture(),m=emptyMultiStageWorkspace(),l=createLeague('赛历'),s=l.seasons[0]!;
 m.events=[swissFixture()];
 const ids=[w.tournaments[0]!.id,m.events[0]!.id];
 s.g2=newYear(l.id+'/'+s.id,{a:1600,b:1400});
 s.items=[...ids,'keep'].map(id=>({id,level:'B' as const,half:4,manual:false,date:'2026-01-01'}));
 s.ordered=true;
 s.periods=['春季','','夏季'].map((name,i)=>({id:'p'+i,name,half:4,size:1}));
 const book:Book={version:2,leagues:[l],archive:[]};
 return {w,m,book,s,ids};
}
it('shows one decimal but still ranks by the exact score',()=>{
 const ratings={a:1492.0932034184086,b:1492.094};
 expect(potRating(ratings.a)).toBe('1492.1');
 expect(potRating(ratings.b)).toBe('1492.1');
 expect(potRating(1639.955966085286)).toBe('1640.0');
 expect(potRating()).toBe('1500.0');
 expect(potRating(0)).toBe('0.0');
 expect(tiers({method:'strength'},{ratings,teams:[{id:'a',displayName:'A'},{id:'b',displayName:'B'}]})).toEqual([1,0]);
});
it('linked removal is explicit, updates every timeline and preserves year, team and other event data',()=>{
 const {w,m,book,s,ids}=fixture();
 const other=createLeague('另一个系列');other.seasons[0]!.items=[s.items[1]!];book.leagues.push(other);
 const initial=JSON.stringify({book,w,m});
 expect(()=>removalPlan(w,m,book,new Set(ids),false)).toThrow();
 const next=validate(removalPlan(w,m,book,new Set(ids),true)),season=next.leagues[0]!.seasons[0]!;
 expect(next.leagues[1]!.seasons[0]!.items).toEqual([]);
 expect(season.items.map(t=>t.id)).toEqual(['keep']);
 expect(season.periods!.map(x=>[x.name,x.size])).toEqual([['春季',0],['夏季',1]]);
 expect(season.g2).toEqual(s.g2);
 expect(JSON.stringify({book,w,m})).toBe(initial);
});
it('rejects a whole batch on any locked, starred, stale or ambiguous item',()=>{
 const {w,m,book,s,ids}=fixture();
 for(const selected of [[],[...ids,'stale']])expect(()=>removalPlan(w,m,book,new Set(selected),true)).toThrow();
 s.items[1]!.star=true;
 expect(()=>removalPlan(w,m,book,new Set(ids),true)).toThrow();
 s.items[1]!.star=false;
 w.tournaments[0]!.lockedAt='2026-01-02';
 expect(()=>removalPlan(w,m,book,new Set(ids),true)).toThrow();
 delete w.tournaments[0]!.lockedAt;
 m.events[0]!.id=w.tournaments[0]!.id;
 expect(removalList(w,m,book).every(t=>t.reason==='编号重复')).toBe(true);
 expect(()=>removalPlan(w,m,book,new Set([ids[0]!]),true)).toThrow();
});
