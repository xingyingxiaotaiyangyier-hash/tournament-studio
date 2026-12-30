import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { FlowCreation } from '../flow/FlowCreation';

export function CreateEventPage({ seriesId, store, swissStore, initialRegionId, onCreated, onSwissCreated, onComposedCreated, onGoTeams }: {
  seriesId?:string; store: WorkspaceController; swissStore: MultiStageController; initialRegionId?: string; onCreated: () => void; onSwissCreated: () => void; onComposedCreated: () => void; onGoTeams: () => void;
}) {
  return <FlowCreation seriesId={seriesId} store={store} multi={swissStore} initialRegionId={initialRegionId}
    onCreated={onComposedCreated} onKnockout={onCreated} onSwiss={onSwissCreated} onGoTeams={onGoTeams}/>;
}
