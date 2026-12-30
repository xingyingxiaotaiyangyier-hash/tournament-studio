import { prepareWholeEvent, prepareComposedTarget, type ComposedTarget } from './engine';
import type { ComposedEvent } from './model';
export type SimulationPreview = Pick<ReturnType<typeof prepareWholeEvent>, 'action' | 'stop' | 'steps' | 'preview'>;

self.onmessage = (message: MessageEvent<{ event: ComposedEvent; seed: number; at: string; target?: ComposedTarget }>) => {
  try {
    const { event, seed, at, target } = message.data;
    const result = target ? prepareComposedTarget(event, target, seed, at) : prepareWholeEvent(event, seed, at);
    const { action, stop, steps, preview } = result;
    self.postMessage({ result: { action, stop, steps, preview } satisfies SimulationPreview });
  } catch (error) { self.postMessage({ error: (error as Error).message }); }
};
