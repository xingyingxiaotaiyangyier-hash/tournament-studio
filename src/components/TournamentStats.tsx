import type { Tournament } from '../domain/models';
import { champion, entryStanding } from '../core/engine';

export function TournamentStats({ tournament }: { tournament: Tournament }) {
  const winner = champion(tournament);
  const completed = tournament.matches.filter(match => match.status === 'completed').length;
  return <section className="info-panel panel-first"><h2>{tournament.name}</h2><p>已完成 {completed} / {tournament.matches.length} 场 · {winner ? `冠军：${winner.displayName}` : '冠军尚未产生'}</p><div className="table-scroll"><table><thead><tr><th>种子</th><th>队伍</th><th>胜</th><th>负</th><th>状态</th></tr></thead><tbody>{tournament.entries.slice().sort((a, b) => a.seed - b.seed).map(entry => {
    let wins = 0, losses = 0;
    for (const match of tournament.matches) {
      const decision = match.result?.decision;
      if (decision?.status === 'decided') { if (decision.winnerEntryId === entry.id) wins++; if (decision.loserEntryId === entry.id) losses++; }
    }
    return <tr key={entry.id}><td>{entry.seed}</td><td>{entry.displayName}</td><td>{wins}</td><td>{losses}</td><td>{{ champion: '冠军', 'runner-up': '亚军（总决赛例外）', eliminated: '已淘汰', active: '参赛中' }[entryStanding(tournament, entry.id)]}</td></tr>;
  })}</tbody></table></div></section>;
}
