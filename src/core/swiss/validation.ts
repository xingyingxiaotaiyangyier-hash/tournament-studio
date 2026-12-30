import type { Pair } from '../../domain/models';
import type { SwissDrawProposal, SwissStage } from '../../domain/swiss';
import { calculateSwissStandings } from './standings';

export function requireSwissText(value: string, label: string): void {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空`);
}

export function requireSwissTime(value: string): void {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('时间无效');
}

export function requireSwissRevision(stage: SwissStage, revision: number): void {
  if (!Number.isSafeInteger(revision) || revision !== stage.revision) throw new Error('操作已过期，请重新读取赛事');
}

const pairKey = (pair: Pair<string>) => JSON.stringify([...pair].sort());

/** Returns the exact standings that the accepted draw must record. */
export function validateSwissDraw(stage: SwissStage, proposal: SwissDrawProposal, manualOverride = false) {
  requireSwissRevision(stage, proposal.baseRevision);
  requireSwissText(proposal.id, '抽签编号');
  requireSwissTime(proposal.createdAt);
  if (stage.status === 'completed') throw new Error('瑞士轮已经结束');
  if (stage.drawHistory.some(draw => draw.id === proposal.id)) throw new Error('抽签编号已存在');
  if (!['manual', 'external'].includes(proposal.method)) throw new Error('未知抽签方式');
  if (proposal.method === 'external' && !proposal.algorithm) throw new Error('外部抽签需要算法版本');
  if (proposal.algorithm) {
    requireSwissText(proposal.algorithm.id, '算法编号');
    requireSwissText(proposal.algorithm.version, '算法版本');
  }
  const last = stage.rounds.at(-1);
  const redraw = last?.number === proposal.roundNumber;
  if (redraw) {
    if (last.status !== 'paired' || last.startedAt !== null || last.sealedAt !== null
      || last.matches.some(match => match.startedAt !== null || match.result !== null)) throw new Error('已开始轮次不可重抽');
  } else if (proposal.roundNumber !== stage.rounds.length + 1 || (last && last.status !== 'completed')) {
    throw new Error('必须完成当前轮后按顺序生成下一轮');
  }
  if (!Number.isSafeInteger(proposal.roundNumber) || proposal.roundNumber < 1
    || proposal.roundNumber > stage.rules.maxRounds) throw new Error('轮次超出范围');
  const rounds = redraw ? stage.rounds.slice(0, -1) : stage.rounds;
  const standings = calculateSwissStandings(stage.entries, rounds, stage.rules);
  const active = standings.filter(row => row.status === 'active');
  if (!active.length || active.length % 2) throw new Error('有效队伍数量无法两两配对');
  const byId = new Map(active.map(row => [row.entryId, row]));
  const occupied = new Set<string>();
  // Old draw IDs/match IDs remain reserved, preventing stale result reuse after redraw.
  const matchIds = new Set(stage.drawHistory.flatMap(draw => draw.pairings.map(pair => pair.matchId)));
  const rematches = new Set<string>();
  for (const pairing of proposal.pairings) {
    requireSwissText(pairing.matchId, '比赛编号');
    if (matchIds.has(pairing.matchId)) throw new Error('比赛编号重复或已使用');
    matchIds.add(pairing.matchId);
    if (pairing.entryIds.length !== 2) throw new Error('对阵必须包含两名队伍');
    const rows = pairing.entryIds.map(id => {
      const row = byId.get(id);
      if (!row || occupied.has(id)) throw new Error('队伍重复占位、已出局或不存在');
      occupied.add(id);
      return row;
    });
    const [a, b] = [rows[0]!, rows[1]!];
    if (!manualOverride && stage.rules.pairing.recordMatching === 'same-record' && (a.wins !== b.wins || a.losses !== b.losses)) {
      throw new Error('当前规则要求同战绩匹配');
    }
    if (a.opponentIds.includes(b.entryId)) rematches.add(pairKey(pairing.entryIds));
  }
  if (occupied.size !== active.length) throw new Error('抽签遗漏有效队伍');
  const confirmation = proposal.rematchConfirmation;
  if (rematches.size && !manualOverride) {
    if (stage.rules.pairing.rematches === 'forbid') throw new Error('当前规则禁止重赛');
    if (!confirmation) throw new Error('异常重赛需要用户明确确认');
  }
  if (confirmation) {
    requireSwissText(confirmation.reason, '确认理由');
    requireSwissText(confirmation.unavoidableReason, '无法避免重赛的说明');
    requireSwissText(confirmation.confirmedBy, '确认人');
    requireSwissTime(confirmation.confirmedAt);
    if (confirmation.entryPairs.some(pair => pair.length !== 2)) throw new Error('重赛确认对阵无效');
    const confirmed = new Set(confirmation.entryPairs.map(pairKey));
    if (!rematches.size || confirmed.size !== confirmation.entryPairs.length || confirmed.size !== rematches.size
      || [...rematches].some(key => !confirmed.has(key))) throw new Error('确认范围必须与实际重赛完全一致');
  }
  return standings.map(({ entryId, wins, losses, status }) => ({ entryId, wins, losses, status }));
}
