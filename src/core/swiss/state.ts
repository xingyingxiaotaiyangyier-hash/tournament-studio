import type { MatchResult, TournamentEntry } from '../../domain/models';
import type { MultiStageTournament } from '../../domain/multiStage';
import type { SwissDrawProposal, SwissPairingPolicy, SwissRules, SwissStage } from '../../domain/swiss';
import { calculateSwissStandings, validateSwissEntries, validateSwissResult } from './standings';
import { requireSwissRevision, requireSwissText, requireSwissTime, validateSwissDraw } from './validation';

export const SWISS_16_RULES: Readonly<Omit<SwissRules, 'pairing'>> & { readonly pairing: Readonly<SwissPairingPolicy> } = Object.freeze({
  entrantCount: 16, winsToQualify: 3, lossesToEliminate: 3, maxRounds: 5, qualifiersCount: 8,
  pairing: Object.freeze({ recordMatching: 'same-record', rematches: 'require-confirmation' }),
});

export const SWISS_8_RULES = Object.freeze({ ...SWISS_16_RULES, entrantCount: 8, winsToQualify: 2, lossesToEliminate: 2, maxRounds: 3, qualifiersCount: 4 });
export function swissRulesForSize(size: number) {
  if (size === 8) return SWISS_8_RULES;
  if (size === 16) return SWISS_16_RULES;
  throw new Error('本版本仅支持8队或16队瑞士轮');
}
export function swissExpectedMatches(size: number): number {
  swissRulesForSize(size);
  return size === 8 ? 10 : 33;
}

export function createSwissStage(id: string, entries: TournamentEntry[], at: string, pairing: SwissPairingPolicy = SWISS_16_RULES.pairing, size = 16): SwissStage {
  requireSwissText(id, '阶段编号');
  requireSwissTime(at);
  const rules = structuredClone({ ...swissRulesForSize(size), pairing });
  validateSwissEntries(entries, rules);
  return {
    kind: 'swiss', id, status: 'ready', revision: 0, entries: structuredClone(entries), rules,
    rounds: [], drawHistory: [], createdAt: at, updatedAt: at,
  };
}

export function createMultiStageTournament(id: string, name: string, entries: TournamentEntry[], at: string, size = 16): MultiStageTournament {
  requireSwissText(id, '赛事编号');
  requireSwissText(name, '赛事名称');
  return {
    kind: 'multi-stage', schemaVersion: 1, id, name: name.trim(),
    swiss: createSwissStage(`${id}:swiss`, entries, at, SWISS_16_RULES.pairing, size), playoffs: { status: 'unconfigured' }, createdAt: at,
  };
}

/** Accepts validated prepared pairings atomically; it never generates pairings. */
export function applySwissDraw(stage: SwissStage, proposal: SwissDrawProposal, manualOverride = false): SwissStage {
  const standings = validateSwissDraw(stage, proposal, manualOverride);
  const next = structuredClone(stage);
  const previous = next.rounds.at(-1);
  const redraw = previous?.number === proposal.roundNumber;
  const replacesDrawId = redraw ? previous.drawId : null;
  if (redraw) next.rounds.pop();
  else if (previous) {
    previous.status = 'sealed';
    previous.sealedAt = proposal.createdAt;
  }
  next.rounds.push({
    number: proposal.roundNumber, status: 'paired', drawId: proposal.id, startedAt: null, sealedAt: null,
    matches: proposal.pairings.map(pair => ({ ...structuredClone(pair), startedAt: null, result: null })),
  });
  next.revision++;
  next.status = 'active';
  next.updatedAt = proposal.createdAt;
  next.drawHistory.push({ ...structuredClone(proposal), appliedRevision: next.revision, replacesDrawId, standings });
  return next;
}

function editableMatch(stage: SwissStage, matchId: string, revision: number, at: string) {
  requireSwissRevision(stage, revision);
  requireSwissTime(at);
  const next = structuredClone(stage);
  const round = next.rounds.find(item => item.matches.some(match => match.matchId === matchId));
  const match = round?.matches.find(item => item.matchId === matchId);
  if (!round || !match) throw new Error('比赛不存在或属于已替代的抽签');
  if (round.status === 'sealed' || round.sealedAt !== null || round !== next.rounds.at(-1)) {
    throw new Error('后续轮次已依赖此结果，禁止直接修改');
  }
  next.revision++;
  next.updatedAt = at;
  return { next, round, match };
}

/** Call only when a game/start action is committed, never on viewing or previewing. */
export function markSwissMatchStarted(stage: SwissStage, matchId: string, revision: number, at: string): SwissStage {
  const { next, round, match } = editableMatch(stage, matchId, revision, at);
  if (match.startedAt !== null) throw new Error('比赛已经开始');
  match.startedAt = at;
  round.startedAt ??= at;
  round.status = 'in-progress';
  return next;
}

/** Boundary for existing BO/score/manual-adjudication results, not a second scoring engine. */
export function setSwissMatchResult(stage: SwissStage, matchId: string, result: MatchResult | null, revision: number, at: string): SwissStage {
  const { next, round, match } = editableMatch(stage, matchId, revision, at);
  if (result) {
    validateSwissResult(match, result);
    if (match.result && result.revision <= match.result.revision) throw new Error('结果版本重复或已过期');
    match.startedAt ??= at;
    round.startedAt ??= at;
  } else if (!match.result) throw new Error('没有可撤销的结果');
  match.result = structuredClone(result);
  const finished = round.matches.every(item => item.result?.decision.status === 'decided');
  round.status = finished ? 'completed' : 'in-progress';
  const standings = calculateSwissStandings(next.entries, next.rounds, next.rules);
  const active = standings.filter(row => row.status === 'active');
  next.status = 'active';
  if (finished && !active.length) {
    if (standings.filter(row => row.status === 'qualified').length !== next.rules.qualifiersCount) {
      throw new Error('晋级人数异常，不能进入八强配置');
    }
    next.status = 'completed';
  } else if (finished && round.number === next.rules.maxRounds) {
    throw new Error('达到最大轮数但仍有未决队伍');
  }
  return next;
}
