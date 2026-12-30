import type { Workspace } from '../domain/models';

export function selectTournament(state: Workspace, id: string): Workspace {
  if (!state.tournaments.some(t => t.id === id)) throw new Error('赛事已不存在，请刷新列表。');
  return { ...state, activeTournamentId: id };
}

/** Compare the reviewed event before deleting; never remove other events or profiles. */
export function deleteTournament(state: Workspace, id: string, reviewed: string): Workspace {
  const tournament = state.tournaments.find(t => t.id === id);
  if (!tournament || JSON.stringify(tournament) !== reviewed) throw new Error('赛事已变化，请取消并重新确认删除。');
  if (tournament.lockedAt) throw new Error('已锁定赛事不能删除。');
  return { ...state, tournaments: state.tournaments.filter(t => t.id !== id),
    activeTournamentId: state.activeTournamentId === id ? null : state.activeTournamentId };
}
