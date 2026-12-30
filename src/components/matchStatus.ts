import type { Match } from '../domain/models';
import { aggregateSeries } from '../core/scorekeeping/series';
import { seriesPayload } from '../application/seriesActions';

export const statusNames = { blocked: '等待对手', ready: '可录入', pending: '待裁定', completed: '已完成' };

export function matchStatusLabel(match: Match): string {
  if (match.status === 'blocked' && match.entryIds.every(Boolean)) return '等待前序比赛';
  if (match.result?.scoring.id === 'game-series') {
    const payload = seriesPayload(match.result);
    if (aggregateSeries(match.id, match.result.entryIds, payload.bestOf, payload.games).status === 'in-progress') return '进行中';
  }
  return statusNames[match.status];
}

/** Display-only variant that also distinguishes an untouched match from one in progress. */
export function matchStateLabel(match: Match): '未开始' | '进行中' | '已完成' | '待裁定' | '等待前序' {
  const label = matchStatusLabel(match);
  if (label === '进行中') return '进行中';
  if (match.status === 'pending') return '待裁定';
  if (match.status === 'completed') return '已完成';
  if (match.status === 'blocked') return '等待前序';
  return '未开始';
}
