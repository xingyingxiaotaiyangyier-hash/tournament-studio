import type { TournamentTemplate } from '../../domain/models';
import type { ScoreRule } from './types';
import { validateBestOf } from './series';
import { validateRule } from './scoring';

export interface SeriesConfig {
  defaultBestOf: number;
  stageBestOf: Record<string, number>;
  matchBestOf: Record<string, number>;
  gameRule: ScoreRule;
}
export const defaultSeriesConfig: SeriesConfig = {
  defaultBestOf: 1, stageBestOf: {}, matchBestOf: {},
  gameRule: { id: 'single-score', version: 1, min: '0', max: '100', decimalPlaces: 0, higherWins: true },
};
/** New competitions only. Replays and saved presets use their recorded BO values. */
export const newEventBo = {
  group: 5, swissNormal: 3, swissDecisive: 5, knockout: 7, grandFinal: 9,
} as const;

/** Create defaults only for a new knockout stage. */
export function championshipSeriesConfig(template: TournamentTemplate): SeriesConfig {
  const consumed = new Set(template.matches.flatMap(match => match.sources.flatMap(
    source => source.kind === 'match-result' ? [source.matchId] : [],
  )));
  const finals = template.matches.filter(match => !consumed.has(match.id));
  if (finals.length !== 1) throw new Error('淘汰赛缺少唯一冠军决赛');
  return { ...structuredClone(defaultSeriesConfig), defaultBestOf: newEventBo.knockout, matchBestOf: { [finals[0]!.id]: newEventBo.grandFinal } };
}
export function validateSeriesConfig(config: SeriesConfig, template: TournamentTemplate) {
  validateBestOf(config.defaultBestOf);
  validateRule(config.gameRule);
  for (const [map, ids] of [[config.stageBestOf, template.stages.map(stage => stage.id)],
    [config.matchBestOf, template.matches.map(match => match.id)]] as const) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) throw new Error('BO 覆盖配置无效。');
    for (const [id, value] of Object.entries(map)) {
      if (!ids.includes(id)) throw new Error('BO 配置引用了不存在的阶段或比赛。');
      validateBestOf(value);
    }
  }
}
export function resolveBestOf(config: SeriesConfig, template: TournamentTemplate, matchId: string): number {
  validateSeriesConfig(config, template);
  const stage = template.stages.find(item => item.rounds.some(round => round.matchIds.includes(matchId)));
  if (!stage) throw new Error('比赛不属于任何阶段。');
  return config.matchBestOf[matchId] ?? config.stageBestOf[stage.id] ?? config.defaultBestOf;
}
