import type { Decision, Pair } from '../../domain/models';

/** Decimal strings keep caller input exact; no binary float rounding. */
export interface ScoreRule {
  id: 'single-score' | 'mean-variance';
  version: 1;
  min: string;
  max: string;
  decimalPlaces: number;
  higherWins: boolean;
}

export interface GameInput {
  mode?: 'score';
  id: string;
  seriesId: string;
  index: number;
  entryIds: Pair<string>;
  rule: ScoreRule;
  scores: Pair<readonly string[]>;
}

/** Direct outcome input has no fabricated points or scoring rule. */
export interface WinnerGameInput {
  mode: 'winner';
  id: string;
  seriesId: string;
  index: number;
  entryIds: Pair<string>;
  winnerEntryId: string | null;
  rule?: never;
  scores?: never;
}
export type AnyGameInput = GameInput | WinnerGameInput;

export interface Operation {
  origin?: 'manual' | 'simulation';
  actor: string;
  reason: string;
  at: string;
}

export interface Adjudication extends Operation {
  winnerEntryId: string;
  gameRevision: number;
  inputFingerprint: string;
}

export interface GameSnapshot {
  input: AnyGameInput;
  revision: number;
  adjudication: Adjudication | null;
}

export interface AuditEvent extends Operation {
  id: string;
  action: 'record' | 'rescore' | 'adjudicate' | 'revoke' | 'select-winner' | 'clear-winner';
  before: GameSnapshot | null;
  after: GameSnapshot;
}

export interface ScoredGame extends GameSnapshot { history: AuditEvent[] }

export interface SeriesResult {
  status: 'in-progress' | 'pending' | 'completed';
  wins: Pair<number>;
  decision: Decision | null;
  nextGameIndex: number | null;
}
