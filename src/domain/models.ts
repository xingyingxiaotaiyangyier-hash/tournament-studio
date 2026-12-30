/** JSON-compatible extension data; never stores executable plugin code. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type Extensions = Record<string, JsonValue>;
export type Id = string;
export type Pair<T> = readonly [T, T];

/** Reusable profile. Event seeds belong to TournamentEntry, not the profile. */
export interface Participant {
  id: Id;
  name: string;
  avatarUrl?: string;
  attributes: Record<string, number>;
  extensions: Extensions;
  /** V0.9: at most one independent region. Missing means unassigned. */
  regionId?: Id;
}

export interface TournamentEntry {
  id: Id;
  participantId: Id;
  displayName: string;
  seed: number;
  /** V0.9 historical identity snapshot. Old saves leave these unset. */
  regionId?: Id;
  regionName?: string;
  avatarUrl?: string;
}

export interface ModuleRef {
  id: string;
  version: number;
  config: Extensions;
}

/** The engine follows sources, without inspecting names or sport-specific scores. */
export type SlotSource =
  | { kind: 'seed'; seed: number }
  | { kind: 'match-result'; matchId: Id; outcome: 'winner' | 'loser' };

export interface MatchDefinition {
  id: Id;
  roundId: Id;
  sources: Pair<SlotSource>;
}

export interface Round {
  id: Id;
  name: string;
  matchIds: Id[];
}

export interface Stage {
  id: Id;
  name: string;
  format: ModuleRef;
  rounds: Round[];
}

export interface TournamentTemplate {
  id: string;
  version: number;
  name: string;
  entrantCount: number;
  stages: Stage[];
  matches: MatchDefinition[];
}

/** Unresolved ties cannot accidentally be interpreted as completed results. */
export type Decision =
  | { status: 'decided'; winnerEntryId: Id; loserEntryId: Id }
  | { status: 'pending'; reason: string };

export interface Game {
  id: Id;
  matchId: Id;
  index: number;
  scoring: ModuleRef;
  payload: Extensions;
  decision: Decision;
}

export interface MatchResult {
  id: Id;
  matchId: Id;
  entryIds: Pair<Id>;
  scoring: ModuleRef;
  payload: Extensions;
  decision: Decision;
  origin: 'manual' | 'simulation';
  recordedAt: string;
  revision: number;
}

export interface Match extends MatchDefinition {
  entryIds: Pair<Id | null>;
  status: 'blocked' | 'ready' | 'pending' | 'completed';
  games: Game[];
  result: MatchResult | null;
}

export interface Tournament {
  simulationConfig?: import('../core/strength').SimulationConfig;
  strengthHistory?: { at: string; before: import('../core/strength').SimulationConfig; after: import('../core/strength').SimulationConfig }[];
  simulation?: {
    history: SimulationRevision[];
    undo?: { operationId: string; before: string; after: string };
  };
  /** Missing on old saves means score mode; immutable after creation. */
  scoringMode?: 'score' | 'winner';
  /** Absent for legacy events: never implicitly reinterpret V0.1 scores. */
  seriesConfig?: import('../core/scorekeeping/config').SeriesConfig;
  /** V0.9 optional event region; absent means independent event. */
  regionId?: Id;
  /** Historical region name at event creation/migration. */
  regionName?: string;
  /** V0.9 reserved lock marker. Phase 1 only reads/writes the field; phase 4 owns behaviour. */
  lockedAt?: string;
  /** Confirmed large-bracket draw metadata; absent on existing tournaments. */
  drawSeed?: number;
  finalDrawSeed?: number;
  schemaVersion: 1 | 2;
  id: Id;
  name: string;
  status: 'draft' | 'active' | 'completed';
  entries: TournamentEntry[];
  /** Snapshot prevents future template edits from changing an existing event. */
  template: TournamentTemplate;
  scoring: ModuleRef;
  matches: Match[];
  createdAt: string;
  updatedAt: string;
  history: ResultRevision[];
}

export interface SimulationRevision {
  draws?: import('../core/strength').SimulationDraw[];
  id: string;
  kind: 'simulate' | 'resimulate' | 'undo';
  at: string;
  scope: string;
  affectedMatchIds: string[];
  archivedResults: MatchResult[];
}

export interface ResultRevision {
  recordedAt: string;
  matchId: Id;
  previous: MatchResult | null;
  replacement: MatchResult;
  clearedResults: MatchResult[];
}

/**
 * V0.9 independent region. It is not tied to one event; events reference it.
 * Membership is stored only on Participant.regionId. `legacyEventId` preserves
 * the V0.8 event id for audit and is never used as a live relation.
 */
export interface Region {
  id: Id;
  name: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  legacyEventId?: Id;
}

export interface Workspace {
  /** 1 is accepted on read and migrated in memory; new writes use 2. */
  schemaVersion: 1 | 2;
  revision: number;
  participants: Participant[];
  registration: string[];
  tournaments: Tournament[];
  activeTournamentId: Id | null;
  regions?: Region[];
}
