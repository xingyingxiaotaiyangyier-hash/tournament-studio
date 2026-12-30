import type { Match, MatchResult, Pair, Tournament, TournamentEntry, ModuleRef, TournamentTemplate } from '../domain/models';
import type { ResultChangePreview } from './contracts';
import { singleElimination8 } from '../templates/single-elimination-8';
import { executionPrerequisiteIds } from './executionOrder';

export function createTournament(id: string, name: string, entries: TournamentEntry[], scoring: ModuleRef, now: string, definition: TournamentTemplate = singleElimination8): Tournament {
  if (!name.trim() || name.trim().length > 80) throw new Error('赛事名称须为 1–80 个字符。');
  const count = definition.entrantCount;
  if (!Number.isSafeInteger(count) || count < 2 || entries.length !== count) throw new Error(`请选择恰好 ${count} 名队伍。`);
  if (new Set(entries.map(entry => entry.id)).size !== count || new Set(entries.map(entry => entry.participantId)).size !== count) throw new Error('报名队伍不能重复。');
  if (entries.map(entry => entry.seed).sort((a, b) => a - b).some((seed, index) => seed !== index + 1)) throw new Error(`种子须为不重复的 1–${count}。`);
  if (entries.some(entry => !entry.displayName.trim())) throw new Error('参赛者名称不能为空。');
  const template = structuredClone(definition);
  return rebuildTournament({ schemaVersion: 1, id, name: name.trim(), entries: structuredClone(entries), template, scoring: structuredClone(scoring), status: 'active',
    matches: template.matches.map(match => ({ ...match, entryIds: [null, null], status: 'blocked', games: [], result: null })), createdAt: now, updatedAt: now, history: [] });
}

/** Rebuild only replaces the match array and status on its argument.
 * Checking a save does not require copying the previous simulation/undo tree. */
export function matchesRebuild(tournament:Tournament){
  const result=rebuildOwnedTournament({...tournament});
  return result.status===tournament.status && JSON.stringify(result.matches)===JSON.stringify(tournament.matches);
}

/** Pure topological reconstruction: never looks at a name or raw score. */
export function rebuildTournament(tournament: Tournament): Tournament {
  return rebuildOwnedTournament(structuredClone(tournament));
}

/** Private: only accepts a detached copy owned by this module, never caller data. */
function rebuildOwnedTournament(next: Tournament): Tournament {
  const resolved = new Map<string, Match>();
  next.matches = next.template.matches.map(definition => {
    if (resolved.has(definition.id)) throw new Error('比赛编号重复。');
    const current = next.matches.find(match => match.id === definition.id);
    if (!current) throw new Error('比赛数据缺失。');
    const entryIds = definition.sources.map(source => {
      if (source.kind === 'seed') {
        const entry = next.entries.find(candidate => candidate.seed === source.seed);
        if (!entry) throw new Error('种子席位缺失。');
        return entry.id;
      }
      const previous = resolved.get(source.matchId);
      if (!previous) throw new Error('晋级依赖不存在或形成循环。');
      const decision = previous.result?.decision;
      return decision?.status === 'decided' ? decision[source.outcome === 'winner' ? 'winnerEntryId' : 'loserEntryId'] : null;
    }) as unknown as Pair<string | null>;
    const match: Match = { ...current, ...definition, entryIds };
    const [left, right] = entryIds;
    if (left && right && left === right) throw new Error('同一队伍不能同时出现在比赛两侧。');
    if (match.result) {
      const result = match.result;
      if (!left || !right || result.matchId !== match.id || result.entryIds[0] !== left || result.entryIds[1] !== right) throw new Error('比赛结果与当前参赛双方不一致。');
      if (result.decision.status === 'decided') {
        const { winnerEntryId, loserEntryId } = result.decision;
        if (winnerEntryId === loserEntryId || !entryIds.includes(winnerEntryId) || !entryIds.includes(loserEntryId)) throw new Error('胜负判定包含无效队伍。');
      }
    }
    match.status = !left || !right ? 'blocked' : !match.result ? 'ready' : match.result.decision.status === 'pending' ? 'pending' : 'completed';
    // Opt-in scheduling constraint, independent of entrant identity and advancement edges.
    if (!match.result && executionPrerequisiteIds(next.template, match.id)
      .some(id => resolved.get(id)?.status !== 'completed')) match.status = 'blocked';
    resolved.set(match.id, match);
    return match;
  });
  next.status = next.matches.every(match => match.status === 'completed') ? 'completed' : 'active';
  return next;
}

export function descendantMatchIds(tournament: Tournament, matchId: string): string[] {
  const descendants = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const match of tournament.matches) {
      if (!descendants.has(match.id) && match.sources.some(source => source.kind === 'match-result' && (source.matchId === matchId || descendants.has(source.matchId)))) {
        descendants.add(match.id);
        changed = true;
      }
    }
  }
  return [...descendants];
}

/** A reset clears live results, but must not reuse IDs from the audit history. */
export function nextResultRevision(tournament: Tournament, matchId: string): number {
  let revision = tournament.matches.find(match => match.id === matchId)?.result?.revision ?? 0;
  for (const operation of tournament.simulation?.history ?? []) {
    for (const result of operation.archivedResults) if (result.matchId === matchId) revision = Math.max(revision, result.revision);
  }
  for (const change of tournament.history) {
    for (const result of [change.previous, change.replacement, ...change.clearedResults]) {
      if (result?.matchId === matchId) revision = Math.max(revision, result.revision);
    }
  }
  return revision + 1;
}

export function previewResultChange(tournament: Tournament, result: MatchResult, copy: 'deep'|'batch' = 'deep'): ResultChangePreview {
  const match = tournament.matches.find(candidate => candidate.id === result.matchId);
  if (!match || match.status === 'blocked') throw new Error('比赛双方尚未确定，不能录入比分。');
  if (result.entryIds[0] !== match.entryIds[0] || result.entryIds[1] !== match.entryIds[1]) throw new Error('比赛双方已变化，请重新录入。');
  if (match.result && JSON.stringify(match.result.payload) === JSON.stringify(result.payload) && JSON.stringify(match.result.decision) === JSON.stringify(result.decision)) {
    return { next: tournament, invalidatedMatchIds: [] };
  }
  if (result.revision !== nextResultRevision(tournament, match.id)) throw new Error('比赛结果版本已变化，请重新录入。');
  const route = (value: MatchResult | null) => value?.decision.status === 'decided' ? `${value.decision.winnerEntryId}|${value.decision.loserEntryId}` : '';
  const invalidatedMatchIds = route(match.result) !== route(result) ? descendantMatchIds(tournament, match.id) : [];
  // A batch already owns its source snapshot. Only match shells and the history
  // array are written below. Public one-off edits still return an isolated clone.
  const next = copy==='batch'
    ? {...tournament,matches:tournament.matches.map(m=>({...m})),history:tournament.history.slice()}
    : structuredClone(tournament);
  const clearedResults = next.matches.filter(item => invalidatedMatchIds.includes(item.id) && item.result).map(item => item.result!);
  for (const item of next.matches) {
    if (item.id === match.id) item.result = structuredClone(result);
    if (invalidatedMatchIds.includes(item.id)) { item.result = null; item.games = []; }
  }
  next.history.push({ recordedAt: result.recordedAt, matchId: match.id, previous: structuredClone(match.result), replacement: structuredClone(result), clearedResults });
  next.updatedAt = result.recordedAt;
  return { next: rebuildOwnedTournament(next), invalidatedMatchIds };
}

export function champion(tournament: Tournament): TournamentEntry | undefined {
  if (tournament.status !== 'completed') return undefined;
  const consumed = new Set(tournament.matches.flatMap(match => match.sources.flatMap(source => source.kind === 'match-result' ? [source.matchId] : [])));
  const final = tournament.matches.find(match => !consumed.has(match.id));
  const decision = final?.result?.decision;
  return decision?.status === 'decided' ? tournament.entries.find(entry => entry.id === decision.winnerEntryId) : undefined;
}

export function entryStanding(tournament: Tournament, entryId: string): 'champion' | 'runner-up' | 'eliminated' | 'active' {
  const winner = champion(tournament);
  if (winner?.id === entryId) return 'champion';
  const losses = tournament.matches.filter(match => match.result?.decision.status === 'decided' && match.result.decision.loserEntryId === entryId).length;
  const modifiedDouble = tournament.template.stages.some(stage => stage.format.id === 'modified-double-elimination');
  if (modifiedDouble && winner) {
    const consumed = new Set(tournament.matches.flatMap(match => match.sources.flatMap(source => source.kind === 'match-result' ? [source.matchId] : [])));
    const final = tournament.matches.find(match => !consumed.has(match.id));
    if (final?.result?.decision.status === 'decided' && final.result.decision.loserEntryId === entryId) return 'runner-up';
  }
  return losses >= (modifiedDouble ? 2 : 1) ? 'eliminated' : 'active';
}
