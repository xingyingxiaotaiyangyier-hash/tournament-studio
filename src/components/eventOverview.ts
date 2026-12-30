import type { Tournament } from '../domain/models';

/** Display-only projection; never changes execution order or match state. */
export function eventOverview(t: Tournament) {
  const completed = t.matches.filter(m => m.status === 'completed').length;
  const started = t.matches.some(m => m.result !== null || m.games.length > 0);
  const status = t.status === 'completed' ? '已完成' : started ? '进行中' : '未开始';
  const available = t.matches.filter(m => m.status === 'pending' || m.status === 'ready');
  const rounds = t.template.stages.flatMap(s => s.rounds.filter(r => available.some(m => r.matchIds.includes(m.id))).map(r => `${s.name} · ${r.name}`));
  return { completed, status, stage: status === '已完成' ? '赛事结束' : rounds.join(' / ') || '等待比赛就绪' } as const;
}
