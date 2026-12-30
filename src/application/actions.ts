import type { Workspace, Tournament, MatchResult, Pair, TournamentTemplate } from '../domain/models';
import { createTournament, nextResultRevision, previewResultChange } from '../core/engine';
import { integerScoreRef, integerScoreRule, parseScore } from '../core/scoring';
import { validateSeriesConfig, type SeriesConfig } from '../core/scorekeeping/config';
import { singleElimination8 } from '../templates/single-elimination-8';
import { finalDrawSeed, isLargeKnockoutTemplate, validDrawSeed } from '../templates/large-knockout';

export interface TournamentCreationOptions {
  /** Explicit team selection; falls back to the legacy registration draft for old calls. */
  participantIds?: string[];
  /** Selected independent region, or null/undefined for an independent event. */
  region?: import('../domain/models').Region | null;
  drawSeed?: number;
}

export function createRegisteredTournament(state: Workspace, id: string, name: string, now: string, seriesConfig?: SeriesConfig, template: TournamentTemplate = singleElimination8, scoringMode: 'score' | 'winner' = 'score', options: TournamentCreationOptions = {}): Workspace {
  if (!['score', 'winner'].includes(scoringMode) || (scoringMode === 'winner' && !seriesConfig)) throw new Error('胜者模式必须配置 BO。');
  if (state.tournaments.some(tournament => tournament.id === id)) throw new Error('赛事编号重复。');
  const participantIds = options.participantIds ?? state.registration;
  if (participantIds.length !== template.entrantCount) throw new Error(`本模板需要 ${template.entrantCount} 名参赛者。`);
  if (new Set(participantIds).size !== participantIds.length) throw new Error('参赛队伍不能重复。');
  if (options.region?.archivedAt) throw new Error('赛区已归档，不能创建新赛事。');
  if (options.region && !(state.regions ?? []).some(region => region.id === options.region!.id)) throw new Error('所选赛区已不存在。');
  if (options.region) {
    const outside = participantIds.filter(participantId => state.participants.find(person => person.id === participantId)?.regionId !== options.region!.id);
    if (outside.length) throw new Error('赛区赛事只能选择当前所属赛区的战队，搜索或界面选择不能绕过该限制。');
  }
  const entries = participantIds.map((participantId, index) => {
    const participant = state.participants.find(person => person.id === participantId);
    if (!participant) throw new Error(`请先为全部 ${template.entrantCount} 个种子席位选择队伍。`);
    const region = participant.regionId ? (state.regions ?? []).find(item => item.id === participant.regionId) : undefined;
    return {
      id: `${id}:entry:${index + 1}`, participantId, displayName: participant.name, seed: index + 1,
      ...(region ? { regionId: region.id, regionName: region.name } : {}),
      ...(participant.avatarUrl ? { avatarUrl: participant.avatarUrl } : {}),
    };
  });
  const tournament = createTournament(id, name, entries, integerScoreRef, now, template);
  if (options.drawSeed !== undefined) {
    if (!validDrawSeed(options.drawSeed) || !isLargeKnockoutTemplate(template, finalDrawSeed(options.drawSeed))) throw new Error('抽签种子与赛制模板不一致');
    tournament.drawSeed = options.drawSeed;
    if (template.id.startsWith('hybrid-double-')) tournament.finalDrawSeed = finalDrawSeed(options.drawSeed);
  } else if (template.id.startsWith('hybrid-double-')) throw new Error('混合赛事需要确认抽签种子');
  if (options.region) { tournament.regionId = options.region.id; tournament.regionName = options.region.name; }
  if (scoringMode === 'winner') tournament.scoringMode = 'winner';
  if (seriesConfig) {
    validateSeriesConfig(seriesConfig, tournament.template);
    tournament.seriesConfig = structuredClone(seriesConfig);
  }
  return { ...state, tournaments: [...state.tournaments, tournament], activeTournamentId: id };
}

export function prepareScore(tournament: Tournament, matchId: string, left: string, right: string, now: string, simulated=false) {
  if (tournament.seriesConfig) throw new Error('逐局赛事须通过系列计分入口录入。');
  const match = tournament.matches.find(candidate => candidate.id === matchId);
  if (!match || !match.entryIds[0] || !match.entryIds[1]) throw new Error('比赛双方尚未确定。');
  const entryIds = match.entryIds as Pair<string>;
  const payload = { left: parseScore(left), right: parseScore(right) };
  const decision = integerScoreRule.evaluate(entryIds, payload, tournament.scoring.config);
  const revision = nextResultRevision(tournament, match.id);
  const result: MatchResult = { id: `${tournament.id}:${match.id}:${revision}`, matchId, entryIds, scoring: structuredClone(tournament.scoring), payload, decision, revision, origin: simulated?'simulation':'manual', recordedAt: now };
  return previewResultChange(tournament, result,simulated?'batch':'deep');
}
