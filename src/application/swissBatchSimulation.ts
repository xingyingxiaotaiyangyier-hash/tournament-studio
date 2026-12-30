import type { SwissEvent, SwissEventAction, SwissBatchAction } from '../domain/swissEvent';
import { appendSwissAction, replaySwissEvent } from './swissActions';
import { prepareSwissDraw } from '../core/swiss/pairing';
import { drawRandom } from './playoffDraw';
import { simulationEndpointMatches } from './simulationEndpoint';

export type SimulationTarget = Extract<SwissEventAction, { type: 'simulation-batch' }>['target'] | { matchId: string; roundNumber?: number };
export function randomFirstRound(source: SwissEvent, seed: number, id: string, at: string): Extract<SwissEventAction, { type: 'draw' }> {
  const view = replaySwissEvent(source), stage = view.event.swiss;
  if (stage.rounds.length > 1 || stage.rounds[0]?.startedAt || view.event.playoffs.status !== 'unconfigured') throw new Error('第一轮已锁定，不能重抽');
  const ids = source.entries.map(e => e.id), random = drawRandom(seed);
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [ids[i], ids[j]] = [ids[j]!, ids[i]!]; }
  // Same persisted pairing contract as manual arrangement; the user confirms this preview.
  return { type: 'draw', proposal: { id, roundNumber: 1, baseRevision: stage.revision, createdAt: at, method: 'manual', pairings: Array.from({ length: source.entries.length / 2 }, (_, i) => ({ matchId: `${id}:R1M${i + 1}`, entryIds: [ids[i * 2]!, ids[i * 2 + 1]!] })) } };
}

export function prepareSwissBatch(source: SwissEvent, target: SimulationTarget, seed: number, id: string, at: string) {
  if (source.standalone && (target==='champion' || target==='playoffs' || (typeof target==='object' && target.roundNumber===undefined)))
    throw new Error('独立瑞士轮只决出晋级队伍');
  const initial = replaySwissEvent(source), round = initial.event.swiss.rounds.at(-1);
  const title = initial.event.swiss.rules.qualifiersCount === 4 ? '四强' : '八强';
  const nodeId = typeof target === 'object' && target !== null ? target.matchId : undefined;
  if (typeof target === 'object' && target.roundNumber !== undefined) {
    if (source.lockedAt) throw new Error('赛事已锁定');
    if (!round || target.roundNumber !== round.number || initial.event.playoffs.status !== 'unconfigured') throw new Error('历史轮次已锁定，不能模拟');
    const match = round.matches.find(m => m.matchId === target.matchId);
    if (!match) throw new Error('模拟终点不是当前轮的比赛节点');
    if (match.result?.decision.status === 'decided') throw new Error('目标已经完成，不会改写历史');
    // Peers in a Swiss round are independent; all earlier rounds already finished.
    const action: Extract<SwissEventAction, { type: 'simulation-batch' }> = { type: 'simulation-batch', id, target: 'current', at,
      actions: [{ type: 'simulation', roundNumber: round.number, matchId: match.matchId, mode: 'match', seed, at }] };
    const next = appendSwissAction(source, source.actions.length, action);
    return { action, next, stop: `已完成目标比赛 ${match.matchId}，本轮其他比赛未改变`, matches: 1, draws: 0 };
  }
  if (!nodeId && !['current', 'swiss', 'playoffs', 'champion'].includes(String(target)) && !(Number.isInteger(target) && Number(target) >= 1 && Number(target) <= initial.event.swiss.rules.maxRounds)) throw new Error('模拟终点无效');
  let nodeMatches: string[] | undefined;
  if (nodeId) {
    if (!('tournament' in initial.event.playoffs)) throw new Error(`${title}尚未解锁或未配置，请先完成${title}配置`);
    nodeMatches = simulationEndpointMatches(initial.event.playoffs.tournament, nodeId);
  }
  if (!round) throw new Error('请先手动安排或随机抽签，并确认第一轮对阵');
  if (target === 'playoffs' && initial.event.playoffs.status === 'unconfigured') throw new Error(`${title}尚未解锁或未配置，请先完成瑞士轮及${title}配置`);
  const limit = target === 'current' ? round.number : typeof target === 'number' ? target : initial.event.swiss.rules.maxRounds;
  if (limit < round.number || ((typeof target === 'number' || target === 'current' || target === 'swiss') && initial.event.playoffs.status !== 'unconfigured')) throw new Error('目标早于当前进度，不会撤销历史');
  let working = source, stop = '已到达指定终点';
  const actions: SwissBatchAction[] = [], random = drawRandom(seed);
  const nextSeed = () => Math.floor(random() * 0x100000000);
  const add = (action: SwissBatchAction) => { working = appendSwissAction(working, working.actions.length, action); actions.push(action); };
  while (actions.length < 64) {
    const view = replaySwissEvent(working), stage = view.event.swiss, current = stage.rounds.at(-1)!;
    if (stage.status !== 'completed' && target !== 'playoffs' && !nodeId) {
      const unfinished = current.matches.find(m => m.result?.decision.status !== 'decided');
      if (unfinished) {
        try { add({ type: 'simulation', roundNumber: current.number, matchId: unfinished.matchId, mode: 'match', seed: nextSeed(), at }); }
        catch (e) { stop = `比赛 ${unfinished.matchId} 需要人工处理：${e instanceof Error ? e.message : '无法模拟'}`; break; }
        continue;
      }
      if (current.number >= limit) break;
      const draw = prepareSwissDraw(stage, current.number + 1, `${id}:draw:${current.number + 1}`, at, nextSeed());
      if (draw.minimumRematches) { stop = '下一轮不存在无重赛配对，请使用抽签入口人工确认异常重赛后再继续'; break; }
      add({ type: 'draw', proposal: draw.proposal }); continue;
    }
    if (target !== 'champion' && target !== 'playoffs' && !nodeId) break;
    const playoffs = view.event.playoffs;
    if (!('tournament' in playoffs)) { stop = `瑞士轮已结束，请先完成${title}配置（赛制、抽签方式及对阵确认），再继续模拟至冠军`; break; }
    if (playoffs.status === 'completed') break;
    if (nodeId && playoffs.tournament.matches.find(m => m.id === nodeId)?.status === 'completed') break;
    const next = nodeMatches
      ? playoffs.tournament.matches.find(m => m.id === nodeMatches.find(id => playoffs.tournament.matches.find(m => m.id === id)?.status !== 'completed'))
      : playoffs.tournament.matches.find(m => m.status === 'ready' || m.status === 'pending');
    if (!next) { stop = `${title}暂无可执行比赛，请检查前序结果`; break; }
    if (next.status === 'blocked') { stop = `比赛 ${next.id} 的依赖或执行顺序尚未满足，已停止模拟`; break; }
    try { add({ type: 'playoff-simulation', matchId: next.id, mode: 'match', seed: nextSeed(), at }); }
    catch (e) { stop = `比赛 ${next.id} 需要人工处理：${e instanceof Error ? e.message : '无法模拟'}`; break; }
  }
  if (source.standalone && actions.length && replaySwissEvent(working).event.swiss.status==='completed')
    stop = '瑞士轮结束，已确定 ' + initial.event.swiss.rules.qualifiersCount + ' 支晋级队伍';
  if (!actions.length) throw new Error(stop === '已到达指定终点' ? '目标已经完成，无需再次模拟' : stop);
  if (actions.length === 64) throw new Error('模拟步数异常，未保存任何结果');
  if (nodeId && stop === '已到达指定终点') stop = `已完成目标比赛 ${nodeId}，未继续模拟后续比赛`;
  // Node endpoints are bounded playoff batches. The final child records the actual endpoint,
  // so existing v4 readers/undo keep working without a new persisted target representation.
  const action: Extract<SwissEventAction, { type: 'simulation-batch' }> = { type: 'simulation-batch', id, target: nodeId ? 'playoffs' : target as Exclude<SimulationTarget, object>, actions, at };
  const next = appendSwissAction(source, source.actions.length, action);
  return { action, next, stop, matches: actions.filter(a => a.type !== 'draw').length, draws: actions.filter(a => a.type === 'draw').length };
}
