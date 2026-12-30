import {checkSnapshot,g2Odds} from '../circuit/g2';
import { forms, checkForm, clamp, type FormRule } from '../circuit/form';
import type { Pair, Tournament } from '../domain/models';
import { gradeProbability, validateGrade, type Grade } from './grade';

export interface SimulationConfig {
  form?: FormRule;
  version: 1 | 2;
  mode: 'random' | 'strength' | 'grade';
  ratings: Record<string, number>;
  grades?: Record<string, Grade>;
}
export interface SimulationDraw {
  matchId: string;
  gameIndex: number;
  resultId: string;
  gameId: string | null;
  entryIds: Pair<string>;
  mode: 'random' | 'strength' | 'grade';
  algorithm: 'equal-v1' | 'g2plus-360-v1' | 'elo-400-v1' | 'grade-gap-v1';
  ratings: Pair<number>;
  grades?: Pair<Grade>;
  probability: number;
  roll: number;
  winnerEntryId: string;
}
export function validateRating(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 3000) throw new Error('实力须为 0–3000 的有限数字，不能留空。');
}
export function parseRating(raw: string): number {
  if (!raw.trim()) throw new Error('实力不能留空。');
  const value = Number(raw); validateRating(value); return value;
}
export function strengthProbability(a: number, b: number): number {
  validateRating(a); validateRating(b);
  return 1 / (1 + 10 ** ((b - a) / 400));
}
export function validateSimulationConfig(value: SimulationConfig, ids: string[]) {
  if(value?.form!==undefined){checkForm(value.form); if(value.mode!=='strength')throw Error('动态实力需使用数值模式');}
  if (!value || ![1, 2].includes(value.version) || !['random', 'strength', 'grade'].includes(value.mode)
    || Object.keys(value).some(key => !['version', 'mode', 'ratings', 'grades', 'form'].includes(key))
    || !value.ratings || typeof value.ratings !== 'object' || Array.isArray(value.ratings)
    || Object.keys(value.ratings).length !== ids.length || ids.some(id => !Object.hasOwn(value.ratings, id))) throw new Error('模拟配置版本或队伍实力字段无效。');
  if(value.form?.g2!==undefined){
    if(!value.form.active||value.form.carry!==undefined)throw Error('G2+ 不能叠加旧版临场规则');
    checkSnapshot(value.form.g2,value.ratings);
  }else Object.values(value.ratings).forEach(validateRating);
  if (value.version === 1) {
    if (value.mode === 'grade' || value.grades !== undefined) throw new Error('等级配置需要版本2。');
  } else {
    if (!value.grades || typeof value.grades !== 'object' || Array.isArray(value.grades) || Object.keys(value.grades).length !== ids.length || ids.some(id => !Object.hasOwn(value.grades!, id))) throw new Error('队伍等级字段缺失或无效。');
    Object.values(value.grades).forEach(validateGrade);
  }
}
export function defaultSimulationConfig(event: Pick<Tournament, 'entries'>): SimulationConfig {
  return { version: 1, mode: 'random', ratings: Object.fromEntries(event.entries.map(e => [e.id, 1500])) };
}
export function matchupProbability(event: Tournament, pair: Pair<string>, matchId?:string) {
  const config = event.simulationConfig ?? defaultSimulationConfig(event);
  validateSimulationConfig(config, event.entries.map(e => e.id));
  const offsets=forms(event,matchId);
  const ratings = pair.map(id=>config.ratings[id]!+(offsets[id]??0)) as [number,number];
  if(config.form?.g2)return {mode:'strength' as const,algorithm:'g2plus-360-v1' as const,ratings,probability:g2Odds(...ratings)};
  ratings[0]=clamp(ratings[0]);ratings[1]=clamp(ratings[1]);
  if (config.mode === 'grade') {
    const grades: Pair<Grade> = [config.grades![pair[0]]!, config.grades![pair[1]]!];
    return { mode: config.mode, algorithm: 'grade-gap-v1' as const, ratings, grades, probability: gradeProbability(...grades) };
  }
  return { mode: config.mode, algorithm: config.mode === 'strength' ? 'elo-400-v1' as const : 'equal-v1' as const,
    ratings, probability: config.mode === 'strength' ? strengthProbability(...ratings) : 0.5 };
}
export function validateDraw(draw: SimulationDraw, event: Tournament) {
  if (!draw || Object.keys(draw).some(key => !['matchId', 'gameIndex', 'resultId', 'gameId', 'entryIds', 'mode', 'algorithm', 'ratings', 'grades', 'probability', 'roll', 'winnerEntryId'].includes(key))
    || !event.matches.some(m => m.id === draw.matchId) || !Number.isSafeInteger(draw.gameIndex) || draw.gameIndex < 1
    || typeof draw.resultId !== 'string' || !draw.resultId || (event.seriesConfig ? typeof draw.gameId !== 'string' || !draw.gameId : draw.gameId !== null) || !Array.isArray(draw.entryIds) || draw.entryIds.length !== 2 || draw.entryIds[0] === draw.entryIds[1]
    || draw.entryIds.some(id => !event.entries.some(e => e.id === id)) || !Array.isArray(draw.ratings) || draw.ratings.length !== 2
    || !['random', 'strength', 'grade'].includes(draw.mode)) throw new Error('模拟抽样记录无效。');
  const g2=draw.algorithm==='g2plus-360-v1';
  if(g2){
    if(draw.mode!=='strength'||!event.simulationConfig?.form?.g2||draw.ratings.some(r=>!Number.isFinite(r)||Math.abs(r)>50000))throw Error('G2+ 抽样依据无效');
  }else draw.ratings.forEach(validateRating);
  if (draw.mode === 'grade') {
    if (!Array.isArray(draw.grades) || draw.grades.length !== 2) throw new Error('缺少模拟等级依据。');
    draw.grades.forEach(validateGrade);
  } else if (draw.grades !== undefined) throw new Error('非等级模式不能携带等级抽样依据。');
  const p = g2 ? g2Odds(draw.ratings[0]!,draw.ratings[1]!) : draw.mode === 'grade' ? gradeProbability(draw.grades![0], draw.grades![1]) : draw.mode === 'strength' ? strengthProbability(draw.ratings[0]!, draw.ratings[1]!) : 0.5;
  if (draw.algorithm !== (g2 ? 'g2plus-360-v1' : draw.mode === 'grade' ? 'grade-gap-v1' : draw.mode === 'strength' ? 'elo-400-v1' : 'equal-v1') || draw.probability !== p
    || !Number.isFinite(draw.roll) || draw.roll < 0 || draw.roll >= 1
    || draw.winnerEntryId !== draw.entryIds[draw.roll < p ? 0 : 1]) throw new Error('模拟概率、算法或抽样胜者无效。');
}
