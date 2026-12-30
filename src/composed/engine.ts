import { carryForm } from '../circuit/form';
import type { Tournament } from '../domain/models';
import { appendGroupAction, nextGroupMatch, groupMatchCompleted, replayGroupStage } from '../groupStage/engine';
import { champion, createTournament } from '../core/engine';
import { prepareScore } from '../application/actions';
import { configureSeries, prepareSeriesChange } from '../application/seriesActions';
import { simulateStageMatch, simulateNextGame, undoLastSimulatedGame } from '../application/simulation';
import { configureSimulation } from '../application/strengthSettings';
import { drawRandom, playoffTemplate } from '../application/playoffDraw';
import { integerScoreRef } from '../core/scoring';
import { assertAdvancement, qualification, ruleError } from './qualification';
import type { ComposedAction, ComposedEvent, ComposedStep, ComposedView } from './model';
import { validateComposedDefinition, validateComposedAction } from './validation';
import { simulationEndpointMatches } from '../application/simulationEndpoint';

import {advanceG2} from '../circuit/g2';
function subsetConfig(config: NonNullable<ComposedView['settings']>['simulation'], ids: string[]) {
  return { ...config, ratings: Object.fromEntries(ids.map(id => [id, config.ratings[id]!])), ...(config.grades ? { grades: Object.fromEntries(ids.map(id => [id, config.grades![id]!])) } : {}) };
}
function shuffle<T>(input: T[], random: () => number) { const copy = [...input]; for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [copy[i], copy[j]] = [copy[j]!, copy[i]!]; } return copy; }
export function buildPlayoffs(event: ComposedEvent, view: ComposedView, seed: number, at: string) {
  if (replayGroupStage(view.group).status !== 'completed') throw new Error('小组赛尚未完成');
  const q = qualification(view); if (q.error) throw new Error(q.error);
  if (q.pending.length) throw new Error('晋级或种子名次仍有同分，请完成循环加赛');
  if (!view.settings) throw new Error('缺少八强赛制、计分、BO、模拟及抽签配置');
  assertAdvancement(view.group, view.rules, view.settings);
  const random = drawRandom(seed), first = shuffle(q.rows.filter(r => r.rank === 1), random), second = shuffle(q.rows.filter(r => r.rank === 2), random);
  const pair = (i: number, available: typeof second): typeof second | null => {
    if (i === first.length) return [];
    for (const other of available) if (other.groupId !== first[i]!.groupId) { const rest = pair(i + 1, available.filter(r => r !== other)); if (rest) return [other, ...rest]; }
    return null;
  };
  const opponents = pair(0, second); if (!opponents) throw new Error('不存在回避同组的小组第一对第二完整抽签');
  const template = playoffTemplate(view.settings.format);
  const initialMatches = template.matches.filter(m => m.sources.every(s => s.kind === 'seed'));
  const entries = initialMatches.flatMap((m, i) => m.sources.map((s, side) => {
    if (s.kind !== 'seed') throw new Error('首轮席位来源无效');
    const row = side === 0 ? first[i]! : opponents[i]!;
    return { ...view.group.entries.find(e => e.id === row.entryId)!, seed: s.seed };
  })).sort((a, b) => a.seed - b.seed);
  let t = createTournament(event.id + ':playoffs', event.name + ' · 八强', entries, integerScoreRef, at, template);
  if (view.settings.scoring !== 'score') { t.scoringMode = view.settings.scoring === 'winner' ? 'winner' : 'score'; t.seriesConfig = structuredClone(view.settings.series); t = configureSeries(t, view.settings.series); }
  t = configureSimulation(t, subsetConfig(view.settings.simulation.form?.g2 ? advanceG2(view.settings.simulation,entries.map(e=>e.id)) : view.settings.simulation.form ? carryForm(view.settings.simulation,[view.group,...view.tiebreaks].map(g=>replayGroupStage(g).tournament)) : view.settings.simulation, entries.map(e => e.id)), at);
  return t;
}
export function advance(event: ComposedEvent, view: ComposedView, step: ComposedStep): ComposedView {
  validateComposedAction(step);
  if (event.standalone && (step.type === 'playoff-start' || step.type === 'playoff'))
    throw new Error('独立小组赛没有淘汰赛阶段');
  if (step.type === 'rules') {
    if (view.tournament) throw new Error('八强已创建，配置永久锁定');
    if (view.group.actions.some(a => a.type !== 'configure-simulation')) {
      if(view.settings?.simulation.form && JSON.stringify(view.settings.simulation)!==JSON.stringify(step.playoffs?.simulation))throw Error('系列赛已开赛，八强实力已冻结。');
      if (view.rules.points && JSON.stringify(step.rules.points) !== JSON.stringify(view.rules.points)) throw new Error('已有结果，不能改写积分规则');
      if (view.rules.boRanking && step.rules.boRanking !== view.rules.boRanking) throw new Error('已有结果，不能改写排名规则');
      for (const [id, n] of Object.entries(view.rules.perGroup)) if (step.rules.perGroup[id] !== n) throw new Error('已有结果，不能改写已设晋级名额');
    }
    validateComposedDefinition({ ...event, rules: step.rules, playoffs: step.playoffs });
    return { ...view, rules: structuredClone(step.rules), settings: structuredClone(step.playoffs) };
  }
  if (step.type === 'group') {
    if (view.tournament || view.tiebreaks.length) throw new Error('后续阶段或加赛已依赖小组结果，不能修改此前比赛');
    return { ...view, group: appendGroupAction(view.group, view.group.actions.length, step.action) };
  }
  if (step.type === 'tiebreak-start') {
    if (view.tournament || replayGroupStage(view.group).status !== 'completed' || view.tiebreaks.some(t => replayGroupStage(t).status !== 'completed')) throw new Error('请先完成当前比赛，不能提前生成加赛');
    const q = qualification(view); if (q.error) throw new Error(q.error); if (!q.pending.length) throw new Error('没有需要加赛的同分队伍');
    const ids = q.pending.flatMap(p => p.entryIds);
    // Later tiebreaks inherit the most recently edited effective strengths.
    const currentConfig = replayGroupStage(view.tiebreaks.at(-1) ?? view.group).tournament.simulationConfig!;
    const tie = { ...view.group, id: event.id + ':tiebreak:' + (view.tiebreaks.length + 1), name: '循环加赛 ' + (view.tiebreaks.length + 1), createdAt: step.at,
      entries: ids.map((id, i) => ({ ...view.group.entries.find(e => e.id === id)!, seed: i + 1 })),
      groups: q.pending.map(p => ({ id: p.groupId + '-加赛-' + p.startRank, entryIds: p.entryIds })),
      simulationConfig: subsetConfig(carryForm(currentConfig,[view.group,...view.tiebreaks].map(g=>replayGroupStage(g).tournament)), ids), actions: [] };
    delete tie.format; delete tie.cutoffOnly;
    replayGroupStage(tie); return { ...view, tiebreaks: [...view.tiebreaks, tie] };
  }
  if (step.type === 'tiebreak') {
    if (view.tournament || step.index !== view.tiebreaks.length - 1) throw new Error('只能操作当前加赛，历史加赛已有后续依赖');
    return { ...view, tiebreaks: view.tiebreaks.map((t, i) => i === step.index ? appendGroupAction(t, t.actions.length, step.action) : t) };
  }
  if (step.type === 'playoff-start') {
    if (view.tournament) throw new Error('八强对阵已锁定，不可重复抽签');
    return { ...view, tournament: buildPlayoffs(event, view, step.seed, step.at) };
  }
  if (!view.tournament) throw new Error('八强尚未解锁');
  const t = view.tournament, action = step.action; let next: Tournament;
  if (action.type === 'score') next = prepareScore(t, action.matchId, ...action.scores, action.at).next;
  else if (action.type === 'series') next = prepareSeriesChange(t, action.matchId, action.command, action.operation).next;
  else if (action.type === 'strength') next = configureSimulation(t, action.config, action.at);
  else next = action.mode === 'undo' ? undoLastSimulatedGame(t, action.matchId, action.at) : action.mode === 'next' ? simulateNextGame(t, action.matchId, drawRandom(action.seed), action.at) : simulateStageMatch(t, action.matchId, drawRandom(action.seed), action.at);
  if (next.simulation) next.simulation = { history: next.simulation.history };
  return { ...view, tournament: next };
}
interface ReplayState { view: ComposedView; before?: ComposedView }
function coldReplayComposed(event: ComposedEvent, prefix?: ReplayState): ReplayState {
  validateComposedDefinition(event);
  let view: ComposedView = prefix?.view ?? { ...(event.standalone ? { standalone: true } : {}), group: event.group, tiebreaks: [], rules: event.rules, settings: event.playoffs, tournament: null, audit: [] };
  let before: ComposedView | undefined = prefix?.before;
  event.actions.forEach((action, index) => {
    if (prefix && index < event.actions.length - 1) return;
    validateComposedAction(action);
    const original = view;
    if (action.type === 'undo') {
      if (!before || action.target !== index - 1 || event.actions[action.target]?.type === 'undo' || event.actions[action.target]?.type === 'rules') throw new Error('撤销目标已过期或为配置操作，不能覆盖新状态');
      view = { ...before, audit: view.audit }; before = undefined;
    } else {
      if (action.type === 'batch') for (const step of action.steps) view = advance(event, view, step);
      else view = advance(event, view, action);
      before = original;
    }
    view = { ...view, audit: [...view.audit, { index, type: action.type, description: action.type === 'batch' ? `${action.steps.length} 项操作 · ${action.stop}` : action.type === 'undo' ? action.reason : action.type }] };
  });
  return { view, before };
}
export function appendComposed(event: ComposedEvent, expectedRevision: number, action: ComposedAction): ComposedEvent {
  if (event.lockedAt) throw new Error('赛事已锁定，只读');
  if (event.actions.length !== expectedRevision) throw new Error('赛事已变化，请重新预览');
  // Apply admission checks to new commands only. Historical replay remains readable.
  if (action.type !== 'undo') {
    const view = replayComposed(event);
    if (action.type === 'rules') assertAdvancement(view.group, action.rules, action.playoffs);
    else assertAdvancement(view.group, view.rules, view.settings);
  }
  const next = { ...event, actions: [...event.actions, structuredClone(action)] }; replayComposed(next); return next;
}
export function prepareWholeEvent(event: ComposedEvent, seed: number, at: string) {
  return prepareStageProgress(event, seed, at);
}

function prepareStageProgress(event: ComposedEvent, seed: number, at: string, targetId?: string) {
  if (event.lockedAt) throw new Error('赛事已锁定');
  let view = replayComposed(event), stop = '赛事已完成';
  assertAdvancement(view.group, view.rules, view.settings);
  const steps: ComposedStep[] = [], random = drawRandom(seed), nextSeed = () => Math.floor(random() * 0x100000000);
  let remaining: string[] | undefined;
  if (targetId && (!view.settings || !playoffTemplate(view.settings.format).matches.some(m => m.id === targetId))) {
    throw new Error('缺少有效的八强配置或目标节点');
  }
  // A work budget per click, not a sporting limit: an unresolved tie can continue
  // in another transaction indefinitely, never randomly select a qualifier.
  for (let budget = 0; budget < 200; budget++) {
    let step: ComposedStep;
    try {
      const missing = ruleError(view.group, view.rules); if (missing) throw new Error(missing);
      if (!event.standalone && !view.settings) throw new Error('缺少八强赛制、BO、模拟参数或抽签方式');
      if (view.tournament) {
        if (targetId) remaining ??= simulationEndpointMatches(view.tournament, targetId, 'round-through-target');
        if (champion(view.tournament)) break;
        const id = remaining?.shift();
        const m = id ? view.tournament.matches.find(m => m.id === id) : view.tournament.matches.find(m => m.status === 'ready' || m.status === 'pending');
        if (!m) throw new Error('没有满足依赖的八强比赛');
        step = { type: 'playoff', action: { type: 'simulate', matchId: m.id, mode: 'match', seed: nextSeed(), at } };
      } else {
        const tieIndex = view.tiebreaks.length - 1, tie = view.tiebreaks[tieIndex];
        const pending = nextGroupMatch(tie ?? view.group);
        if (pending) {
          const action = { type: 'simulate' as const, matchId: pending, seed: nextSeed(), at };
          step = tie ? { type: 'tiebreak', index: tieIndex, action } : { type: 'group', action };
        } else if (qualification(view).pending.length) step = { type: 'tiebreak-start', at };
        else if (event.standalone) { stop = '各组出线名次已确定'; break; }
        else step = { type: 'playoff-start', seed: nextSeed(), at };
      }
      view = advance(event, view, step); steps.push(step);
      if (targetId && step.type === 'playoff' && step.action.type === 'simulate' && step.action.matchId === targetId) { stop = '已完成目标 ' + targetId; break; }
      if (budget === 199) stop = '本次操作达到安全计算预算；当前结果可保存，继续点击将推进剩余比赛，不会代替比赛裁定晋级';
    } catch (e) { stop = (e as Error).message; break; }
  }
  if (targetId && !view.tournament?.matches.some(m => m.id === targetId && m.status === 'completed')) throw new Error(stop);
  if (!steps.length) throw new Error(stop);
  const action: ComposedAction = { type: 'batch', id: event.id + ':batch:' + event.actions.length, steps, at, stop };
  return { next: appendComposed(event, event.actions.length, action), action, stop, steps: steps.length, preview: view.tournament ?? undefined };
}

// Bounded, content-addressed projections. Full content (including lock/config and
// every audit command) is checked; callers always own their returned view.
const replayCache = new Map<string, ReplayState>();
const projectionByEvent=new WeakMap<ComposedEvent,{signature:string;view:ComposedView}>();
export function replayComposed(event: ComposedEvent): ComposedView {
  const signature = JSON.stringify(event);
  const hit=projectionByEvent.get(event);
  if(hit?.signature===signature)return structuredClone(hit.view);
  const cached = replayCache.get(signature);
  if (cached) {
    projectionByEvent.set(event,{signature,view:cached.view});
    return structuredClone(cached.view);
  }
  // Reuse only an exact validated prefix, including all definition/config fields.
  // Cache owns its objects; neither commands nor public views can mutate them.
  const prefix = event.actions.length ? replayCache.get(JSON.stringify({ ...event, actions: event.actions.slice(0, -1) })) : undefined;
  const state = coldReplayComposed(event, prefix && structuredClone(prefix));
  if (replayCache.size >= 6) replayCache.delete(replayCache.keys().next().value!);
  const saved=structuredClone(state);
  replayCache.set(signature,saved);
  projectionByEvent.set(event,{signature,view:saved.view});
  return state.view;
}

export type ComposedTarget = { stageId: string; matchId: string };
/** Target only existing nodes. Group matches have no invented dependencies. */
export function prepareComposedTarget(event: ComposedEvent, target: ComposedTarget, seed: number, at: string) {
  if (event.lockedAt) throw new Error('赛事已锁定');
  let view = replayComposed(event);
  assertAdvancement(view.group, view.rules, view.settings);
  const steps: ComposedStep[] = [], random = drawRandom(seed);
  const nextSeed = () => Math.floor(random() * 0x100000000);
  if (target.stageId === 'playoffs') {
    if (!view.tournament) return prepareStageProgress(event, seed, at, target.matchId);
    for (const matchId of simulationEndpointMatches(view.tournament, target.matchId, 'round-through-target')) {
      const step: ComposedStep = { type: 'playoff', action: { type: 'simulate', mode: 'match', matchId, seed: nextSeed(), at } };
      view = advance(event, view, step); steps.push(step);
    }
  } else {
    const index = view.tiebreaks.findIndex(t => t.id === target.stageId);
    const group = target.stageId === view.group.id ? view.group : view.tiebreaks[index];
    if (!group) throw new Error('目标阶段不存在');
    const t = replayGroupStage(group).tournament;
    if (!t.matches.some(m => m.id === target.matchId)) throw new Error('目标比赛不存在');
    if (groupMatchCompleted(group, t, target.matchId)) throw new Error('目标比赛已经完成');
    const action = { type: 'simulate' as const, matchId: target.matchId, seed: nextSeed(), at };
    const step: ComposedStep = index < 0 ? { type: 'group', action } : { type: 'tiebreak', index, action };
    view = advance(event, view, step); steps.push(step);
  }
  const stop = `已完成 ${target.matchId}，仅推进目标及必要前序依赖`;
  const action: ComposedAction = { type: 'batch', id: event.id + ':batch:' + event.actions.length, steps, at, stop };
  return { next: appendComposed(event, event.actions.length, action), action, stop, steps: steps.length, preview: view.tournament ?? undefined };
}
