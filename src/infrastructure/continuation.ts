import type { Tournament, Workspace } from '../domain/models';
import type { MultiStageWorkspace } from '../domain/swissEvent';
import type { UnifiedData } from './unifiedBackup';

type Current = { legacy: Workspace; multiStage: MultiStageWorkspace };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const prefix = (a: unknown[], b: unknown[]) => b.length >= a.length && same(a, b.slice(0, a.length));

function advancesBracket(before: Tournament, after: Tournament) {
  const definition = ({ matches, history, updatedAt, status, simulation, ...fixed }: Tournament) => fixed;
  if (before.lockedAt || after.lockedAt || before.status === 'completed' ||
      !same(definition(before), definition(after)) ||
      !prefix(before.history, after.history) || after.history.length <= before.history.length ||
      !prefix(before.simulation?.history ?? [], after.simulation?.history ?? [])) return false;
  // Existing scores (including unfinished series) must remain exactly as played.
  return before.matches.every(m => (!m.result && !m.games.length) || same(m, after.matches.find(n => n.id === m.id)))
    && after.matches.some(m => m.result && !before.matches.find(n => n.id === m.id)?.result);
}

function advancesLog<T extends { actions: unknown[]; lockedAt?: string }>(old: T, next: T) {
  const { actions: a, ...left } = old;
  const { actions: b, ...right } = next;
  return !old.lockedAt && !next.lockedAt && same(left, right) && b.length > a.length && prefix(a, b);
}

// Only parsed and validated backups reach this point. Never infer ancestry from timestamps.
export function continuations(current: Current, incoming: UnifiedData) {
  const choices: {id: string; name: string; progress: string}[] = [];
  for (const next of incoming.legacy?.tournaments ?? []) {
    const old = current.legacy.tournaments.find(t => t.id === next.id);
    if (old && advancesBracket(old, next)) {
      const count = (t: Tournament) => t.matches.filter(m => m.status === 'completed').length;
      choices.push({id: next.id, name: next.name, progress: '完赛 ' + count(old) + ' → ' + count(next) + ' 场'});
    }
  }
  function compare<T extends { id:string; name:string; actions: unknown[]; lockedAt?: string }>(local: T[], incoming: T[]) {
    for (const next of incoming) {
      const old = local.find(e => e.id === next.id);
      if (old && advancesLog(old, next)) choices.push({id: next.id, name: next.name,
        progress: '操作记录 ' + old.actions.length + ' → ' + next.actions.length + ' 条'});
    }
  }
  compare(current.multiStage.events, incoming.multiStage?.events ?? []);
  compare(current.multiStage.composedEvents ?? [], incoming.multiStage?.composedEvents ?? []);
  return choices;
}

export function applyContinuations(copy: Current, incoming: UnifiedData, selected: string[]) {
  const eligible = new Set(continuations(copy, incoming).map(e => e.id));
  if (selected.some(id => !eligible.has(id))) throw Error('续赛记录已变化或历史不一致，请重新预览。');
  function advance<T extends { id: string }>(local: T[], source: T[]) {
    let changed = false;
    for (const event of source) {
      if (!selected.includes(event.id)) continue;
      const index = local.findIndex(e => e.id === event.id);
      if (index < 0) throw Error('未找到本机赛事');
      local[index] = structuredClone(event);
      changed = true;
    }
    return changed;
  }
  const legacy = advance(copy.legacy.tournaments, incoming.legacy?.tournaments ?? []);
  const swiss = advance(copy.multiStage.events, incoming.multiStage?.events ?? []);
  const composed = advance(copy.multiStage.composedEvents ?? [], incoming.multiStage?.composedEvents ?? []);
  return { legacy, multi: swiss || composed };
}
