import type {
  Decision, Extensions, Id, MatchResult, ModuleRef, Pair, Participant,
  Tournament, TournamentTemplate,
} from '../domain/models';

export interface ValidationIssue { path: string; message: string }

/** Scoring resolves a submitted payload. Advancement is a separate concern. */
export interface ScoringRule {
  id: string;
  version: number;
  evaluate(entryIds: Pair<Id>, payload: Extensions, config: Extensions): Decision;
}

export interface FormatModule {
  id: string;
  version: number;
  createTemplate(entrantCount: number, config: Extensions): TournamentTemplate;
  validate(template: TournamentTemplate): ValidationIssue[];
}

/** Future simulation outputs a proposal; it cannot write a tournament. */
export interface SimulationModule {
  id: string;
  version: number;
  propose(
    participants: Pair<Readonly<Participant>>,
    scoring: ModuleRef,
    config: Extensions,
    random: () => number,
  ): Extensions;
}

/** Future history changes must preview the downstream impact before commit. */
export interface ResultChangePreview {
  invalidatedMatchIds: Id[];
  next: Tournament;
}

export interface TournamentEngine {
  previewResultChange(tournament: Tournament, result: MatchResult): ResultChangePreview;
}

export interface TournamentRepository {
  list(): Promise<Tournament[]>;
  get(id: Id): Promise<Tournament | undefined>;
  save(tournament: Tournament): Promise<void>;
  remove(id: Id): Promise<void>;
}
