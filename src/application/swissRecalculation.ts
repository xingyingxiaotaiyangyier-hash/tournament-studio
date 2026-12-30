import type { SwissEvent, SwissEventAction, SwissEventView } from '../domain/swissEvent';
import type { SwissDrawProposal, SwissPairing, SwissStage } from '../domain/swiss';
import type { Match, Tournament } from '../domain/models';
import { calculateSwissStandings } from '../core/swiss/standings';
import { completeMatching, prepareSwissDraw } from '../core/swiss/pairing';
import { setSwissMatchResult } from '../core/swiss/state';
import { prepareSeriesChange, seriesPayload } from './seriesActions';
import { resolveBestOf } from '../core/scorekeeping/config';
import { prepareSimulation } from './simulation';
import { drawRandom, preparePlayoffs } from './playoffDraw';
import { swissRoundTournament } from './swissMatchAdapter';
import { applyStageStrength } from './multiStageStrength';

export function manualDrawWarnings(stage: SwissStage, proposal: SwissDrawProposal): string[] {
  const rows = calculateSwissStandings(stage.entries, stage.rounds.filter(r => r.number < proposal.roundNumber), stage.rules);
  return proposal.pairings.flatMap(p => {
    const [a, b] = p.entryIds.map(id => rows.find(r => r.entryId === id));
    if (!a || !b) return [];
    return [a.wins !== b.wins || a.losses !== b.losses ? `${p.matchId}：跨战绩配对` : '', a.opponentIds.includes(b.entryId) ? `${p.matchId}：重复交手` : ''].filter(Boolean);
  });
}

/** Preserve the largest feasible subset of manual pairs, then use the existing solver. */
function repairManualPairs(stage: SwissStage, pairs: SwissPairing[], seed: number) {
  const active = calculateSwissStandings(stage.entries, stage.rounds, stage.rules).filter(r => r.status === 'active');
  // A previously manual pair can become cross-record after a correction. Treat it
  // as invalid for automatic continuation rather than silently authorizing a new exception.
  const eligible = pairs.filter(p => {
    const [a, b] = p.entryIds.map(id => active.find(r => r.entryId === id));
    return a && b && a.wins === b.wins && a.losses === b.losses;
  });
  const candidates = Array.from({ length: 1 << eligible.length }, (_, mask) => eligible.filter((_, i) => mask & (1 << i))).sort((a, b) => b.length - a.length);
  for (const keep of candidates) {
    const ids = new Set(keep.flatMap(p => [...p.entryIds]));
    const remaining = active.filter(r => !ids.has(r.entryId));
    if (!remaining.length) return { pairs: keep.map(p => p.entryIds), kept: keep.length };
    try {
      const matched = completeMatching(remaining, { ...stage.rules.pairing, rematches: 'forbid' }, seed);
      return { pairs: [...keep.map(p => p.entryIds), ...matched.pairs], kept: keep.length };
    } catch { /* Try the next, smaller protected subset; never relax structural rules. */ }
  }
  throw new Error('历史修改后无法避免异常重赛；本次重算未保存，请核查配对');
}

function hasManual(match: Match) {
  return !!match.result && seriesPayload(match.result).games.some(g => g.history.at(-1)?.origin !== 'simulation');
}

/** Replay only the prefix needed to protect manual games, through the existing series engine. */
function retainManualPrefix(t: Tournament, id: string, old: Match | undefined): Tournament {
  if (!old?.result || !hasManual(old)) return t;
  const current = t.matches.find(m => m.id === id)!;
  if (JSON.stringify(current.entryIds) !== JSON.stringify(old.entryIds)
    || resolveBestOf(t.seriesConfig!, t.template, id) !== seriesPayload(old.result).bestOf) return t;
  const games = seriesPayload(old.result).games;
  let last = -1;
  games.forEach((g, i) => { if (g.history.at(-1)?.origin !== 'simulation') last = i; });
  let next = t;
  for (const game of games.slice(0, last + 1)) {
    const op = game.history.at(-1)!;
    const command = game.input.mode === 'winner'
      ? { kind: 'record-winner' as const, winnerEntryId: game.input.winnerEntryId!, expectedMatchRevision: next.matches.find(m => m.id === id)!.result?.revision ?? 0 }
      : { kind: 'record' as const, scores: game.input.scores };
    next = prepareSeriesChange(next, id, command, op).next;
    if (game.adjudication) {
      const g = seriesPayload(next.matches.find(m => m.id === id)!.result!).games.at(-1)!;
      next = prepareSeriesChange(next, id, { kind: 'adjudicate', index: g.input.index, expectedRevision: g.revision, winnerEntryId: game.adjudication.winnerEntryId }, game.adjudication).next;
    }
  }
  return next;
}

type Change = Extract<SwissEventAction, { type: 'history-change' }>;
type Apply = (view: SwissEventView, action: SwissEventAction) => SwissEventView;

/** Derived suffix only: the immutable journal remains the audit source, never nested snapshots. */
export function recomputeSwissHistory(source: SwissEvent, original: SwissEventView, change: Change, apply: Apply): SwissEventView {
  const oldStage = original.event.swiss;
  const round = oldStage.rounds.find(r => r.number === change.roundNumber);
  if (!round?.matches.some(m => m.matchId === change.matchId && m.result)) throw new Error('只能重算已经录入结果的比赛');
  const random = drawRandom(change.seed), nextSeed = () => Math.floor(random() * 4294967296);
  const stage = structuredClone(oldStage);
  stage.rounds = stage.rounds.slice(0, change.roundNumber);
  stage.drawHistory = stage.drawHistory.filter(d => d.roundNumber <= change.roundNumber);
  stage.status = 'active';
  const last = stage.rounds.at(-1)!; last.sealedAt = null; last.status = 'in-progress';
  const summary = { id: change.id, fromRound: change.roundNumber, regeneratedMatches: 0, retainedManualPairs: 0, invalidatedManualPairs: 0, clearedManualResults: 0, playoffsReset: false };
  let next: SwissEventView = { ...original, event: { ...original.event, swiss: stage, playoffs: { status: 'unconfigured' } },
    roundTournaments: Object.fromEntries(Object.entries(original.roundTournaments ?? {}).filter(([n]) => Number(n) <= change.roundNumber)), recalculation: summary };
  if (next.simulationConfig) {
    const target = swissRoundTournament(source, next, change.roundNumber);
    next.roundTournaments![change.roundNumber] = applyStageStrength(target, next.simulationConfig, change.operation.at);
  }
  next = apply(next, { type: 'series', roundNumber: change.roundNumber, matchId: change.matchId, command: change.command, operation: change.operation });
  const horizon = oldStage.status === 'completed' ? stage.rules.maxRounds : oldStage.rounds.length;
  const at = change.operation.at;
  // Finish the edited round without changing its other completed matches.
  for (const m of next.event.swiss.rounds.at(-1)!.matches) if (m.result?.decision.status !== 'decided') {
    next = apply(next, { type: 'simulation', roundNumber: change.roundNumber, matchId: m.matchId, mode: 'match', seed: nextSeed(), at });
    summary.regeneratedMatches++;
  }
  while (next.event.swiss.status !== 'completed' && next.event.swiss.rounds.length < horizon) {
    const n = next.event.swiss.rounds.length + 1;
    const oldRound = oldStage.rounds.find(r => r.number === n);
    const oldDraw = oldStage.drawHistory.find(d => d.id === oldRound?.drawId);
    const id = `${change.id}:round:${n}`, seed = nextSeed();
    if (oldDraw?.method === 'manual') {
      const repaired = repairManualPairs(next.event.swiss, oldDraw.pairings, seed);
      summary.retainedManualPairs += repaired.kept;
      summary.invalidatedManualPairs += oldDraw.pairings.length - repaired.kept;
      next = apply(next, { type: 'manual-draw', actor: change.operation.actor, reason: '历史重算保留有效人工对阵并补齐其余席位', proposal: {
        id, roundNumber: n, baseRevision: next.event.swiss.revision, createdAt: at, method: 'manual',
        pairings: repaired.pairs.map((entryIds, i) => ({ matchId: `${id}:M${i + 1}`, entryIds })),
      } });
    } else {
      const draw = prepareSwissDraw(next.event.swiss, n, id, at, seed);
      if (draw.minimumRematches) throw new Error('重算需要异常重赛确认，本次未保存；请核查历史修改');
      next = apply(next, { type: 'draw', proposal: draw.proposal });
    }
    let t = swissRoundTournament(source, next, n);
    const prior = oldRound ? swissRoundTournament(source, original, n) : undefined;
    const retained = new Set<string>();
    for (const m of t.matches) {
      const old = prior?.matches.find(p => JSON.stringify(p.entryIds) === JSON.stringify(m.entryIds));
      const before = t.history.length;
      t = retainManualPrefix(t, m.id, old);
      if (t.history.length > before && old) retained.add(old.id);
      if (t.matches.find(x => x.id === m.id)!.status !== 'completed') t = prepareSimulation(t, m.id, false, random, at).next;
      const result = t.matches.find(x => x.id === m.id)!.result!;
      next = { ...next, event: { ...next.event, swiss: setSwissMatchResult(next.event.swiss, m.id, result, next.event.swiss.revision, at) },
        roundTournaments: { ...next.roundTournaments, [n]: t }, history: [...next.history, ...t.history.slice(before)] };
      summary.regeneratedMatches++;
    }
    summary.clearedManualResults += prior?.matches.filter(m => hasManual(m) && !retained.has(m.id)).length ?? 0;
  }
  const oldPlayoffs = original.event.playoffs;
  if ('tournament' in oldPlayoffs) {
    const qualified = calculateSwissStandings(next.event.swiss.entries, next.event.swiss.rounds, next.event.swiss.rules).filter(r => r.status === 'qualified');
    const unchanged = qualified.length === oldPlayoffs.qualification.entries.length && qualified.every(r => oldPlayoffs.qualification.entries.some(p => p.entryId === r.entryId && p.wins === r.wins && p.losses === r.losses));
    if (unchanged) next.event.playoffs = structuredClone(oldPlayoffs);
    else {
      summary.playoffsReset = true;
      if (next.event.swiss.status !== 'completed') throw new Error('瑞士轮未结束，不能重建已配置的淘汰赛');
      // Keep the user's chosen format and draw method; never silently fall back to random.
      next.event.playoffs = preparePlayoffs(source, next, oldPlayoffs.configuration, nextSeed(), oldPlayoffs.tournament.seriesConfig!, at);
      let t = next.event.playoffs.tournament;
      for (const m of oldPlayoffs.tournament.matches.filter(m => m.result)) {
        const before = t.history.length;
        t = retainManualPrefix(t, m.id, m);
        if (hasManual(m) && t.history.length === before) summary.clearedManualResults++;
        if (t.matches.find(x => x.id === m.id)!.status !== 'completed') t = prepareSimulation(t, m.id, false, random, at).next;
        summary.regeneratedMatches++;
      }
      next.event.playoffs = { ...next.event.playoffs, tournament: t, status: t.status === 'completed' ? 'completed' : 'active' };
    }
  }
  return { ...next, recalculation: summary };
}
