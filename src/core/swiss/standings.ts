import type { MatchResult, TournamentEntry } from '../../domain/models';
import type { SwissMatch, SwissRound, SwissRules, SwissStanding } from '../../domain/swiss';

export function validateSwissRules(rules: SwissRules): void {
  for (const value of [rules.entrantCount, rules.winsToQualify, rules.lossesToEliminate, rules.maxRounds, rules.qualifiersCount]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error('瑞士轮规则必须使用正整数');
  }
  if (rules.entrantCount % 2 || rules.qualifiersCount >= rules.entrantCount) throw new Error('瑞士轮人数配置无效');
  if (!['same-record', 'any-record'].includes(rules.pairing.recordMatching)
    || !['forbid', 'require-confirmation'].includes(rules.pairing.rematches)) throw new Error('未知配对规则');
}

export function validateSwissEntries(entries: TournamentEntry[], rules: SwissRules): void {
  validateSwissRules(rules);
  if (entries.length !== rules.entrantCount) throw new Error(`需要 ${rules.entrantCount} 名队伍`);
  for (const key of ['id', 'participantId', 'seed'] as const) {
    if (new Set(entries.map(entry => entry[key])).size !== entries.length) throw new Error('队伍或种子重复');
  }
  for (const entry of entries) {
    if (!entry.id.trim() || !entry.participantId.trim() || !entry.displayName.trim()
      || !Number.isSafeInteger(entry.seed) || entry.seed < 1 || entry.seed > entries.length) throw new Error('队伍快照无效');
  }
}

/** Trusts score evaluation to the existing engine, but checks identity and finality. */
export function validateSwissResult(match: Pick<SwissMatch, 'matchId' | 'entryIds'>, result: MatchResult): void {
  if (result.matchId !== match.matchId || result.entryIds.length !== 2
    || result.entryIds.some((id, index) => id !== match.entryIds[index])) throw new Error('比赛结果与对阵不一致');
  if (!result.id.trim() || !Number.isSafeInteger(result.revision) || result.revision < 1
    || !Number.isFinite(Date.parse(result.recordedAt))) throw new Error('比赛结果元信息无效');
  const decision = result.decision;
  if (decision.status === 'pending') {
    if (!decision.reason.trim()) throw new Error('待裁定结果需要原因');
  } else if (decision.status !== 'decided' || decision.winnerEntryId === decision.loserEntryId
    || !match.entryIds.includes(decision.winnerEntryId) || !match.entryIds.includes(decision.loserEntryId)) {
    throw new Error('胜负队伍与对阵不一致');
  }
}

/** Recompute from the current results; audit history and small-game scores never count. */
export function calculateSwissStandings(entries: TournamentEntry[], rounds: SwissRound[], rules: SwissRules): SwissStanding[] {
  validateSwissEntries(entries, rules);
  if (rounds.length > rules.maxRounds) throw new Error('超出瑞士轮最大轮数');
  const standings = entries.map<SwissStanding>(entry => ({ entryId: entry.id, wins: 0, losses: 0, status: 'active', opponentIds: [] }));
  const byId = new Map(standings.map(row => [row.entryId, row]));
  const matchIds = new Set<string>();
  rounds.forEach((round, index) => {
    if (round.number !== index + 1) throw new Error('瑞士轮轮次必须连续');
    if (index > 0 && rounds[index - 1]!.matches.some(match => match.result?.decision.status !== 'decided')) {
      throw new Error('上一轮尚未完成');
    }
    const expected = standings.filter(row => row.status === 'active').map(row => row.entryId);
    const occupied = new Set<string>();
    for (const match of round.matches) {
      if (!match.matchId.trim() || matchIds.has(match.matchId)) throw new Error('比赛编号重复或无效');
      matchIds.add(match.matchId);
      if (match.entryIds.length !== 2) throw new Error('对阵必须包含两名队伍');
      const rows = match.entryIds.map(id => {
        const row = byId.get(id);
        if (!row || row.status !== 'active' || occupied.has(id)) throw new Error('队伍重复占位、已出局或不存在');
        occupied.add(id);
        return row;
      });
      if (match.result) {
        validateSwissResult(match, match.result);
        if (match.result.decision.status === 'decided') {
          for (const row of rows) {
            if (row.entryId === match.result.decision.winnerEntryId) row.wins++;
            else row.losses++;
            row.status = row.wins >= rules.winsToQualify ? 'qualified'
              : row.losses >= rules.lossesToEliminate ? 'eliminated' : 'active';
          }
        }
      }
      // Scheduled encounters also protect against a rematch after a pending result.
      rows[0]!.opponentIds.push(rows[1]!.entryId);
      rows[1]!.opponentIds.push(rows[0]!.entryId);
    }
    if (occupied.size !== expected.length || expected.some(id => !occupied.has(id))) throw new Error('轮次遗漏有效队伍');
  });
  return standings;
}
