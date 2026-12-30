import type { TournamentEntry, ResultRevision, Tournament } from './models';
import type { PlayoffConfiguration } from './multiStage';
import type { MultiStageTournament } from './multiStage';
import type { SwissDrawProposal } from './swiss';
import type { SeriesConfig } from '../core/scorekeeping/config';
import type { SeriesCommand } from '../application/seriesActions';
import type { Operation } from '../core/scorekeeping/types';
import type { SimulationConfig } from '../core/strength';

export type SwissEventAction =
  | { type: 'manual-draw'; proposal: SwissDrawProposal; actor: string; reason: string }
  | { type: 'history-change'; id: string; roundNumber: number; matchId: string; command: SeriesCommand; operation: Operation; seed: number }
  | { type: 'history-change-undo'; id: string; at: string }
  | { type: 'simulation-batch'; id: string; target: 'current' | 'swiss' | 'playoffs' | 'champion' | number; actions: SwissBatchAction[]; at: string }
  | { type: 'simulation-batch-undo'; batchId: string; at: string }
  | { type: 'simulation-configure'; config: SimulationConfig; at: string }
  | { type: 'draft'; selections: string[]; at: string }
  | { type: 'draw'; proposal: SwissDrawProposal }
  | { type: 'series'; roundNumber: number; matchId: string; command: SeriesCommand; operation: Operation }
  | { type: 'simulation'; roundNumber: number; matchId: string; mode: 'next' | 'match' | 'undo'; seed: number; at: string }
  | { type: 'playoff-confirm'; configuration: PlayoffConfiguration; seed: number; seriesConfig: SeriesConfig; at: string }
  | { type: 'playoff-configure'; seriesConfig: SeriesConfig; at: string }
  | { type: 'playoff-series'; matchId: string; command: SeriesCommand; operation: Operation }
  | { type: 'playoff-simulation'; matchId: string; mode: 'next' | 'match' | 'undo'; seed: number; at: string };

export type SwissBatchAction = Extract<SwissEventAction, { type: 'draw' | 'simulation' | 'playoff-simulation' }>;

/** Versioned command journal. Never persists nested Tournament/history snapshots.
 * Replay uses the existing V0.5 series engine to rebuild results and audit history.
 */
export interface SwissEvent {
  kind: 'swiss-event';
  version: 1 | 2 | 3 | 4 | 5;
  swissSize?: 8 | 16;
  /** Absent on the original Swiss + playoffs format, even before the draw. */
  standalone?: true;
  id: string;
  name: string;
  entries: TournamentEntry[];
  /** V0.9 optional event region; absent means independent event. */
  regionId?: string;
  /** Historical region name snapshot. */
  regionName?: string;
  /** V0.9 reserved lock marker; phase 4 owns behaviour. */
  lockedAt?: string;
  scoringMode: 'score' | 'winner';
  seriesConfig: SeriesConfig;
  swissBo?: { normal: number; decisive: number };
  createdAt: string;
  actions: SwissEventAction[];
}

export interface SwissEventView {
  event: MultiStageTournament;
  draft: string[];
  history: ResultRevision[];
  roundTournaments?: Record<number, Tournament>;
  simulationConfig?: SimulationConfig;
  recalculation?: { id: string; fromRound: number; regeneratedMatches: number; retainedManualPairs: number; invalidatedManualPairs: number; clearedManualResults: number; playoffsReset: boolean };
}

export interface MultiStageWorkspace {
  format: 'tournament-studio-multistage';
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  revision: number;
  events: SwissEvent[];
  activeEventId: string | null;
  /** Internal child stages only; absent on all existing V0.9 saves. */
  groupStages?: import('../groupStage/model').GroupStage[];
  composedEvents?: import('../composed/model').CombinedEvent[];
  activeComposedId?: string | null;
}
