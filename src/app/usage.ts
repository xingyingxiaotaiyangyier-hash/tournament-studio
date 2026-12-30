import {storedBytes} from '../infrastructure/liveWorkspace';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function workspaceUsage(store: WorkspaceController, swissStore: MultiStageController) {
  const legacy = storedBytes(store.rawSnapshot());
  const multiStage = storedBytes(swissStore.rawSnapshot());
  return {
    legacy,
    multiStage,
    total: legacy + multiStage,
    legacyEvents: store.state.tournaments.length,
    swissEvents: swissStore.state.events.length,
    participants: store.state.participants.length,
    regions: store.state.regions?.length ?? 0,
  };
}
