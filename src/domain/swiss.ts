import type { Id, MatchResult, Pair, TournamentEntry } from './models';

/** Pairing policy is independent of the 16-entry event's progression rules. */
export interface SwissPairingPolicy {
  recordMatching: 'same-record' | 'any-record';
  rematches: 'forbid' | 'require-confirmation';
}

export interface SwissRules {
  entrantCount: number;
  winsToQualify: number;
  lossesToEliminate: number;
  maxRounds: number;
  qualifiersCount: number;
  pairing: SwissPairingPolicy;
}

export interface SwissStanding {
  entryId: Id;
  wins: number;
  losses: number;
  status: 'active' | 'qualified' | 'eliminated';
  opponentIds: Id[];
}

export interface SwissPairing {
  matchId: Id;
  entryIds: Pair<Id>;
}

export interface SwissMatch extends SwissPairing {
  /** Sticky: undoing results never erases the fact that play started. */
  startedAt: string | null;
  /** Existing scoring engine's result, including its partial-series payload. */
  result: MatchResult | null;
}

export interface SwissRound {
  number: number;
  status: 'paired' | 'in-progress' | 'completed' | 'sealed';
  drawId: Id;
  startedAt: string | null;
  sealedAt: string | null;
  matches: SwissMatch[];
}

export interface RematchConfirmation {
  entryPairs: Pair<Id>[];
  reason: string;
  /** Supplied by the future pairing module/user; this layer does not prove impossibility. */
  unavoidableReason: string;
  confirmedBy: string;
  confirmedAt: string;
}

/** Prepared pairings only; no random matching algorithm lives in the state layer. */
export interface SwissDrawProposal {
  id: Id;
  roundNumber: number;
  baseRevision: number;
  createdAt: string;
  method: 'manual' | 'external';
  algorithm?: { id: string; version: string; seed?: string };
  pairings: SwissPairing[];
  rematchConfirmation?: RematchConfirmation;
}

export interface SwissDrawRecord extends SwissDrawProposal {
  appliedRevision: number;
  replacesDrawId: Id | null;
  standings: Pick<SwissStanding, 'entryId' | 'wins' | 'losses' | 'status'>[];
}

export interface SwissStage {
  kind: 'swiss';
  id: Id;
  status: 'ready' | 'active' | 'completed';
  revision: number;
  entries: TournamentEntry[];
  rules: SwissRules;
  rounds: SwissRound[];
  drawHistory: SwissDrawRecord[];
  createdAt: string;
  updatedAt: string;
}
