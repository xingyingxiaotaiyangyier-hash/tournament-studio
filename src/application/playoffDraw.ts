import {advanceG2} from '../circuit/g2';
import { carryForm } from '../circuit/form';
import type { SlotSource, TournamentTemplate } from '../domain/models';
import type { PlayoffConfiguration } from '../domain/multiStage';
import type { SwissEvent, SwissEventView } from '../domain/swissEvent';
import type { SeriesConfig } from '../core/scorekeeping/config';
import { validateSeriesConfig } from '../core/scorekeeping/config';
import { singleElimination8 } from '../templates/single-elimination-8';
import { singleElimination4 } from '../templates/single-elimination-4';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { calculateSwissStandings } from '../core/swiss/standings';
import { createTournament } from '../core/engine';
import { seriesScoreRef } from './seriesActions';
import { applyStageStrength } from './multiStageStrength';

/** Version 1 deterministic PRNG: the seed is persisted in the command journal. */
export function drawRandom(seed: number) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('抽签随机种子无效');
  let state = seed;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}
export function playoffTemplate(format: PlayoffConfiguration['format']) {
  if (format === 'single-elimination-4') return singleElimination4;
  if (format === 'single-elimination-8') return singleElimination8;
  if (format === 'modified-double-elimination-8-a') return modifiedDoubleElimination8A;
  throw new Error('不支持的八强赛制');
}
/** Derive halves from the winner-final dependency tree, never from array positions. */
export function playoffHalves(template: TournamentTemplate): number[][] {
  const stage = template.stages.find(s => s.id === 'winners') ?? template.stages[0]!;
  const finalId = stage.rounds.at(-1)!.matchIds[0]!;
  const walk = (source: SlotSource): number[] => {
    if (source.kind === 'seed') return [source.seed];
    if (source.outcome !== 'winner') throw new Error('胜者半区路径无效');
    const match = template.matches.find(m => m.id === source.matchId);
    if (!match) throw new Error('半区依赖缺失');
    return match.sources.flatMap(walk);
  };
  const halves = template.matches.find(m => m.id === finalId)!.sources.map(walk);
  if (halves.some(h => h.length !== 4) || new Set(halves.flat()).size !== 8) throw new Error('八强半区不完整');
  return halves;
}
export function preparePlayoffs(source: SwissEvent, view: SwissEventView, configuration: PlayoffConfiguration, seed: number, config: SeriesConfig, at: string) {
  if (source.standalone) throw new Error('独立瑞士轮只决出晋级队伍');
  if (view.event.swiss.status !== 'completed' || view.event.playoffs.status !== 'unconfigured') throw new Error('瑞士轮尚未结束或八强已经锁定');
  const template = playoffTemplate(configuration.format);
  validateSeriesConfig(config, template);
  const random = drawRandom(seed);
  const shuffle = <T,>(items: T[]) => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [copy[i], copy[j]] = [copy[j]!, copy[i]!]; }
    return copy;
  };
  const stage = view.event.swiss;
  const qualified = calculateSwissStandings(stage.entries, stage.rounds, stage.rules).filter(r => r.status === 'qualified');
  if (qualified.length !== stage.rules.qualifiersCount || template.entrantCount !== qualified.length) throw new Error('淘汰赛规模必须与实际晋级人数一致');
  if (qualified.length === 4 && (configuration.format !== 'single-elimination-4' || configuration.drawMethod !== 'random')) throw new Error('四强仅支持单败完全随机抽签');
  const first = template.matches.filter(m => m.sources.every(s => s.kind === 'seed'));
  const placements = new Map<number, string>();
  const put = (match: typeof first[number], ids: string[]) => match.sources.forEach((s, i) => { if (s.kind !== 'seed') throw new Error('首轮席位无效'); placements.set(s.seed, ids[i]!); });
  if (configuration.drawMethod === 'random') {
    const ids = shuffle(qualified.map(r => r.entryId)); first.forEach((m, i) => put(m, ids.slice(i * 2, i * 2 + 2)));
  } else if (configuration.drawMethod === 'swiss-seeded') {
    const halves = playoffHalves(template);
    const top = shuffle(qualified.filter(r => r.wins === 3 && r.losses === 0));
    const low = shuffle(qualified.filter(r => r.wins === 3 && r.losses === 2));
    const middle = qualified.filter(r => r.wins === 3 && r.losses === 1);
    if (top.length !== 2 || low.length !== 3 || middle.length !== 3) throw new Error('战绩分布不符合2/3/3，不能进行种子抽签；请核查结果或选择完全随机抽签');
    const used = new Set<string>();
    halves.forEach((half, i) => {
      const candidates = first.filter(m => m.sources.every(s => s.kind === 'seed' && half.includes(s.seed)));
      const match = shuffle(candidates)[0]!; used.add(match.id);
      put(match, shuffle([top[i]!.entryId, low[i]!.entryId]));
    });
    const others = shuffle([...middle, low[2]!].map(r => r.entryId));
    first.filter(m => !used.has(m.id)).forEach((m, i) => put(m, others.slice(i * 2, i * 2 + 2)));
  } else throw new Error('不支持的八强抽签方式');
  const entries = [...placements].map(([slot, id]) => ({ ...source.entries.find(e => e.id === id)!, seed: slot }));
  const tournament = createTournament(`${source.id}:playoffs`, source.name, entries, seriesScoreRef, at, template);
  tournament.scoringMode = source.scoringMode; tournament.seriesConfig = structuredClone(config);
  return { status: 'active' as const, configuration: structuredClone(configuration), lockedAt: at, tournament: view.simulationConfig ? applyStageStrength(tournament, view.simulationConfig.form?.g2 ? advanceG2(view.simulationConfig,tournament.entries.map(e=>e.id)) : carryForm(view.simulationConfig,Object.values(view.roundTournaments??{})), at) : tournament,
    qualification: { swissRevision: stage.revision, entries: qualified.map(r => ({ entryId: r.entryId, wins: r.wins, losses: r.losses, playoffSeed: entries.find(e => e.id === r.entryId)!.seed })) } };
}
