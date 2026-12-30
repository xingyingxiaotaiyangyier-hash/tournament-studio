import type { Pair, TournamentEntry, Tournament } from '../domain/models';
import type { SimulationConfig } from '../core/strength';
import type { SeriesCommand } from '../application/seriesActions';
import type { Operation } from '../core/scorekeeping/types';

export interface GroupEntry extends TournamentEntry { regionSeed?: number }
export type GroupScoring = { mode: 'score'; draws: 'allowed' } | { mode: 'bo'; bestOf: number };
export type GroupAction =
  | { type: 'score'; matchId: string; scores: Pair<number>; at: string; actor: string; reason: string }
  | { type: 'series'; matchId: string; command: SeriesCommand; operation: Operation }
  | { type: 'simulate'; matchId: string; seed: number; at: string }
  | { type: 'undo-game'; matchId: string; at: string }
  | { type: 'simulate-next'; matchId: string; seed: number; at: string }
  | { type: 'configure-simulation'; config: SimulationConfig; at: string }
  | { type: 'undo'; targetAction: number; at: string; actor: string; reason: string };

/** Internal child stage, never an independently creatable event or a knockout template. */
export interface GroupStage {
  kind: 'round-robin-stage';
  version: 1;
  dataOrigin: 'registered' | 'demo';
  id: string;
  parentEventId: string;
  name: string;
  createdAt: string;
  lockedAt?: string;
  entries: GroupEntry[];
  groups: { id: string; entryIds: string[] }[];
  scoring: GroupScoring;
  format?: 'double'|'gsl';
  priority?: string;
  cutoffOnly?:boolean;
  simulationConfig: SimulationConfig;
  /** Compact commands only. Runtime projections/snapshots are never persisted. */
  actions: GroupAction[];
}
export interface GroupFixture { id: string; groupId: string; round: number; slot: number; entryIds: Pair<string> }
export interface GroupStageView { tournament: Tournament; fixtures: GroupFixture[]; status: 'ready' | 'active' | 'completed' }
