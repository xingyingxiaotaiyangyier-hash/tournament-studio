import type { Tournament } from '../domain/models';
import { executionPrerequisiteIds } from '../core/executionOrder';

/** Required results plus the template's existing execution locks; never changes scheduling. */
export function simulationEndpointMatches(tournament: Tournament, matchId: string, scope: 'dependencies' | 'round-through-target' = 'dependencies'): string[] {
  const definitions = tournament.template.matches;
  const target = definitions.findIndex(m => m.id === matchId);
  if (target < 0) throw new Error('模拟终点不是当前赛程中的比赛节点');
  if (tournament.matches.find(m => m.id === matchId)?.status === 'completed') throw new Error(`目标 ${matchId} 已经完成，不会改写历史`);
  const required = new Set<string>(), visiting = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error('目标比赛依赖存在循环');
    if (required.has(id)) return;
    const definition = definitions.find(m => m.id === id), live = tournament.matches.find(m => m.id === id);
    if (!definition || !live) throw new Error(`缺少比赛依赖 ${id}`);
    if (live.status === 'completed') return;
    visiting.add(id);
    for (const source of definition.sources) if (source.kind === 'match-result') visit(source.matchId);
    for (const earlier of executionPrerequisiteIds(tournament.template, id)) visit(earlier);
    visiting.delete(id); required.add(id);
  };
  if (scope === 'round-through-target') {
    const round = tournament.template.stages.flatMap(stage => stage.rounds)
      .find(round => round.matchIds.includes(matchId));
    if (!round) throw new Error('目标比赛缺少轮次赛程');
    for (const id of round.matchIds) {
      visit(id);
      if (id === matchId) break;
    }
  } else {
    visit(matchId);
  }
  return definitions.filter(m => required.has(m.id)).map(m => m.id);
}
