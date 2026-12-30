import type { GroupFixture } from './model';

/** Circle rotation; no draws, seed pots, ranking or qualification policy. */
export function roundRobinSchedule(groups: { id: string; entryIds: string[] }[],format?:'double'|'gsl') {
  if (!groups.length || new Set(groups.map(g => g.id)).size !== groups.length) throw new Error('小组不能为空或重复。');
  const all = groups.flatMap(g => g.entryIds);
  if (groups.some(g => !g.id || g.entryIds.length < 2) || new Set(all).size !== all.length) throw new Error('每组至少两队，队伍不能重复报名。');
  const fixtures: GroupFixture[] = [], byes: { groupId: string; round: number; entryId: string }[] = [];
  const rounds: Record<string, number> = Object.create(null);
  for (const group of groups) {
    const ring: (string | null)[] = [...group.entryIds];
    if (ring.length % 2) ring.push(null);
    rounds[group.id] = ring.length - 1;
    let index = 0;
    for (let round = 1; round < ring.length; round++) {
      let slot = 0;
      for (let i = 0; i < ring.length / 2; i++) {
        const a = ring[i]!, b = ring[ring.length - 1 - i]!;
        if (a === null || b === null) { byes.push({ groupId: group.id, round, entryId: (a ?? b)! }); continue; }
        fixtures.push({ id: group.id + '-' + (++index), groupId: group.id, round, slot: ++slot, entryIds: [a, b] });
      }
      ring.splice(1, 0, ring.pop()!);
    }
  }
  if(format==='double'){
    for(const f of fixtures.slice())fixtures.push({...f,id:f.id+'-return',round:f.round+rounds[f.groupId]!,entryIds:[f.entryIds[1],f.entryIds[0]]});
    for(const b of byes.slice())byes.push({...b,round:b.round+rounds[b.groupId]!});
    for(const g of groups)rounds[g.id]!*=2;
  }
  if(format==='gsl'){
    if(groups.some(g=>g.entryIds.length!==4))throw Error('GSL 每组固定 4 队');
    for(let i=fixtures.length-1;i>=0;i--)if(fixtures[i]!.slot===2&&fixtures[i]!.round===3)fixtures.splice(i,1);
  }
  fixtures.sort((a, b) => a.round - b.round || a.slot - b.slot || a.groupId.localeCompare(b.groupId));
  if (new Set(fixtures.map(m => m.id)).size !== fixtures.length) throw new Error('小组编号导致比赛编号冲突。');
  return { fixtures, rounds, byes };
}
