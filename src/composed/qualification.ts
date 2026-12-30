import { playoffTemplate } from '../application/playoffDraw';
import type { PlayoffSettings } from './model';
import { groupTotals, replayGroupStage } from '../groupStage/engine';
import type { GroupStage } from '../groupStage/model';
import type { AdvancementRules, ComposedView } from './model';

export function advancementError(group: GroupStage, rules: AdvancementRules, downstream: PlayoffSettings | null): string | null {
  if (!downstream) return null;
  const groups = group.groups;
  const capacity = playoffTemplate(downstream.format).entrantCount;
  const detail = groups.map(g => g.id + '组 ' + (rules.perGroup[g.id] ?? '未设置')).join('、');
  const counts = groups.map(g => rules.perGroup[g.id]);
  if (counts.some((n, i) => !Number.isSafeInteger(n) || n! < 1 || n! > groups[i]!.entryIds.length))
    return detail + '。请为每组填写不超过参赛人数的正整数晋级名额。';
  const total = counts.reduce<number>((sum, n) => sum + n!, 0);
  if (total !== capacity) return detail + '。当前晋级名额合计为 ' + total + ' 人，下游八强需要 ' + capacity + ' 人。请调整各组晋级名额后再开始比赛。';
  if (downstream.draw === 'group-seeded-avoid-rematch' && (groups.length !== 4 || counts.some(n => n !== 2)))
    return detail + '。当前抽签要求四组各前二，请调整名额。';
  return null;
}

export function assertAdvancement(group: GroupStage, rules: AdvancementRules, downstream: PlayoffSettings | null) {
  const error = advancementError(group, rules, downstream);
  if (error) throw new Error(error);
}

export function ruleError(stage: GroupStage, rules: AdvancementRules): string | null {
  if (stage.scoring.mode === 'score' && !rules.points) return '缺少小组赛胜/平/负积分配置';
  if (stage.scoring.mode === 'bo' && !rules.boRanking) return '缺少 BO 排名依据（胜场或净胜分）';
  for (const group of stage.groups) if (!Number.isSafeInteger(rules.perGroup[group.id]) || rules.perGroup[group.id]! < 1 || rules.perGroup[group.id]! > group.entryIds.length) return group.id + '组缺少有效晋级名额';
  return null;
}
export function metric(stage: GroupStage, rules: AdvancementRules, row: ReturnType<typeof groupTotals>[number]): number {
  return stage.scoring.mode === 'score' ? row.wins * rules.points!.win + row.draws * rules.points!.draw + row.losses * rules.points!.loss : rules.boRanking === 'wins' ? row.wins : row.difference;
}
function rankingData(stage: GroupStage, rules: AdvancementRules) {
  const projected=replayGroupStage(stage);
  const scores=new Map(groupTotals(stage,projected).map(row=>[row.entryId,metric(stage,rules,row)]));
  return {scores, totals:new Map(groupTotals(stage,projected).map(r=>[r.entryId,r])), matches:projected.tournament.matches};
}
type RankingData=ReturnType<typeof rankingData>;
function blocks(data: RankingData, ids: string[]): string[][] {
  const value = (id: string) => data.scores.get(id)!;
  const sorted = [...ids].sort((a, b) => value(b) - value(a));
  const result: string[][] = [];
  for (const id of sorted) { const last = result.at(-1); if (last && value(last[0]!) === value(id)) last.push(id); else result.push([id]); }
  return result;
}
function headToHead(data: RankingData, ids: string[]): string[][] {
  if (ids.length !== 2) return [ids];
  const match = data.matches.find(m => ids.every(id => m.entryIds.includes(id)));
  if (match?.result?.decision.status !== 'decided') return [ids];
  return [[match.result.decision.winnerEntryId], [match.result.decision.loserEntryId]];
}
/** Only ties relevant to qualification or qualifier seeding cause playoffs to wait. */
export function qualification(view: Pick<ComposedView, 'group' | 'rules' | 'tiebreaks'>) {
  const error = ruleError(view.group, view.rules);
  const pending: { groupId: string; entryIds: string[]; startRank: number }[] = [];
  const rows: { groupId: string; entryId: string; rank: number; tied: boolean; qualifies: boolean }[] = [];
  if (error) return { error, pending, rows };
  const cache = new Map<GroupStage,RankingData>();
  const refine = (stage: GroupStage, ids: string[], from: number): string[][] => {
    const data=cache.get(stage) ?? rankingData(stage,view.rules);
    cache.set(stage,data);
    // Old competitions retain the exact 1.4.5 tiebreak algorithm.
    function ordered(list:string[],keys:string):string[][]{
      if(list.length<2||!keys)return [list];
      const scores=new Map<string,number>();
      for(const id of list){
        const row=data.totals.get(id)!;
        const wins=data.matches.filter(m=>m.result?.decision.status==='decided'&&m.result.decision.winnerEntryId===id&&list.includes(m.result.decision.loserEntryId)).length;
        scores.set(id,keys[0]==='W'?row.wins:keys[0]==='D'?row.difference:wins);
      }
      return blocks({...data,scores},list).flatMap(part=>ordered(part,keys.slice(1)));
    }
    if(stage.format==='gsl'){
      const scores=new Map(ids.map(id=>{const r=data.totals.get(id)!;return [id,r.wins*3-r.losses]}));
      return blocks({...data,scores},ids);
    }
    const split = stage.priority?ordered(ids,stage.priority):blocks(data, ids);
    return split.flatMap(tie => {
      if (tie.length < 2) return [tie];
      const direct = stage.priority?[tie]:headToHead(data, tie); if (direct.length > 1) return direct;
      const next = view.tiebreaks.findIndex((candidate, i) => i >= from && candidate.groups.some(g => g.entryIds.length === tie.length && tie.every(id => g.entryIds.includes(id))));
      if (next >= 0 && replayGroupStage(view.tiebreaks[next]!).status === 'completed') return refine(view.tiebreaks[next]!, tie, next + 1);
      return [tie];
    });
  };
  for (const g of view.group.groups) {
    let rank = 1;
    for (const tie of refine(view.group, g.entryIds, 0)) {
      const count = view.rules.perGroup[g.id]!;
      if (tie.length > 1 && rank <= count && (!view.group.cutoffOnly||rank+tie.length-1>count)) pending.push({ groupId: g.id, entryIds: tie, startRank: rank });
      for (const id of tie) rows.push({ groupId: g.id, entryId: id, rank, tied: tie.length > 1, qualifies: rank <= count && !(tie.length > 1 && rank + tie.length - 1 > count) });
      rank += tie.length;
    }
  }
  return { error: null, pending, rows };
}
