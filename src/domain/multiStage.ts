import type { Id, Tournament } from './models';
import type { SwissStage } from './swiss';

/** Contract only. No playoff construction, UI or workspace migration in phase 1. */
export interface PlayoffConfiguration {
  format: 'single-elimination-4' | 'single-elimination-8' | 'modified-double-elimination-8-a';
  drawMethod: 'random' | 'swiss-seeded';
}

export interface PlayoffQualification {
  swissRevision: number;
  entries: { entryId: Id; wins: number; losses: number; playoffSeed: number }[];
}

export type PlayoffStage =
  | { status: 'unconfigured' }
  | {
    status: 'configured';
    configuration: PlayoffConfiguration;
    qualification: PlayoffQualification;
    lockedAt: string;
  }
  | {
    status: 'active' | 'completed';
    configuration: PlayoffConfiguration;
    qualification: PlayoffQualification;
    lockedAt: string;
    /** Reuse the existing knockout engine as a child event. */
    tournament: Tournament;
  };

/** Separate discriminated format; NOT accepted by the existing Workspace parser. */
export interface MultiStageTournament {
  kind: 'multi-stage';
  schemaVersion: 1;
  id: Id;
  name: string;
  swiss: SwissStage;
  playoffs: PlayoffStage;
  createdAt: string;
}

/** Derived, rather than a second mutable copy of stage state. */
export function multiStageStatus(event: MultiStageTournament) {
  if (event.swiss.status !== 'completed') {
    return event.swiss.status === 'ready' ? 'swiss-ready' : 'swiss-active';
  }
  switch (event.playoffs.status) {
    case 'unconfigured': return 'playoffs-configuration';
    case 'configured': return 'playoffs-ready';
    case 'active': return 'playoffs-active';
    case 'completed': return 'completed';
  }
}
