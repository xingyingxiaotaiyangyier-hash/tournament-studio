import type { Tournament } from '../domain/models';
import type { GroupStage, GroupAction } from '../groupStage/model';
import type { SeriesConfig } from '../core/scorekeeping/config';
import type { SeriesCommand } from '../application/seriesActions';
import type { Operation } from '../core/scorekeeping/types';
import type { SimulationConfig } from '../core/strength';

// The first supported sequential composition. Later stage kinds require their own
// explicitly configured transition; this does not reinterpret old Swiss events.
export interface AdvancementRules {
  points: { win: number; draw: number; loss: number } | null;
  boRanking: 'wins' | 'difference' | null;
  perGroup: Record<string, number>;
}
export interface PlayoffSettings {
  format: 'single-elimination-8' | 'modified-double-elimination-8-a';
  scoring: 'score' | 'winner' | 'series';
  series: SeriesConfig;
  draw: 'group-seeded-avoid-rematch';
  simulation: SimulationConfig;
}
export type PlayoffOperation =
  | { type: 'score'; matchId: string; scores: [string, string]; at: string }
  | { type: 'series'; matchId: string; command: SeriesCommand; operation: Operation }
  | { type: 'simulate'; matchId: string; mode: 'next' | 'match' | 'undo'; seed: number; at: string }
  | { type: 'strength'; config: SimulationConfig; at: string };
export type ComposedStep =
  | { type: 'group'; action: GroupAction }
  | { type: 'tiebreak-start'; at: string }
  | { type: 'tiebreak'; index: number; action: GroupAction }
  | { type: 'rules'; rules: AdvancementRules; playoffs: PlayoffSettings | null; at: string }
  | { type: 'playoff-start'; seed: number; at: string }
  | { type: 'playoff'; action: PlayoffOperation };
export type ComposedAction = ComposedStep
  | { type: 'batch'; id: string; steps: ComposedStep[]; at: string; stop: string }
  | { type: 'undo'; target: number; at: string; reason: string };
export type CombinedEvent=ComposedEvent | import('../flow/plan').FlowEvent;
export interface ComposedEvent {
  // Absent on legacy compositions, including those awaiting playoff settings.
  standalone?: true;
  kind: 'composed-event'; version: 1; id: string; name: string; createdAt: string; lockedAt?: string;
  group: GroupStage;
  rules: AdvancementRules;
  playoffs: PlayoffSettings | null;
  actions: ComposedAction[];
}
export interface ComposedView {
  standalone?: true;
  group: GroupStage; tiebreaks: GroupStage[]; rules: AdvancementRules; settings: PlayoffSettings | null;
  tournament: Tournament | null;
  audit: { index: number; type: string; description: string }[];
}
