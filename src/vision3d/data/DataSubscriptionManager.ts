import type { DataSample, SceneBinding, SceneDataMode } from '../scene/SceneDocument';
import { loadPiSamples, type HistoricalQueryOptions } from './GrafanaDataAdapter';

export type DataLoader = (bindings: readonly SceneBinding[], mode: SceneDataMode, options?: HistoricalQueryOptions) => Promise<Record<string, DataSample>>;

/** One poll loop per scene, with overlapping refreshes coalesced and obsolete results ignored. */
export class DataSubscriptionManager {
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;

  constructor(private readonly loader: DataLoader = loadPiSamples) {}

  subscribe(
    bindings: readonly SceneBinding[], mode: SceneDataMode, intervalMs: number,
    onSamples: (samples: Record<string, DataSample>) => void,
    onError: (error: Error) => void,
    options?: HistoricalQueryOptions,
  ): () => void {
    this.stop();
    this.disposed = false;
    const generation = ++this.generation;
    const requestBindings = bindings.filter((binding) => binding.source);
    let active = false;
    let failures = 0;
    let retryAfterMs = 0;
    const run = async () => {
      if (active || this.disposed || generation !== this.generation) {return;}
      active = true;
      try {
        const result = await this.loader(requestBindings, mode, options);
        if (!this.disposed && generation === this.generation) {
          const samples: Record<string, DataSample> = {};
          requestBindings.forEach((binding) => { if (result[binding.field]) {samples[binding.field] = result[binding.field];} });
          onSamples(samples);
          failures = Object.keys(samples).length > 0 && Object.values(samples).every((sample) => sample.updateState === 'error' || sample.updateState === 'no-data') ? failures + 1 : 0;
          if (failures === 0) {retryAfterMs = 0;}
        }
      } catch (error) {
        failures += 1;
        const retryAfter = error && typeof error === 'object' ? (error as { retryAfterMs?: unknown }).retryAfterMs : undefined;
        retryAfterMs = typeof retryAfter === 'number' && Number.isFinite(retryAfter) ? Math.max(0, retryAfter) : 0;
        if (!this.disposed && generation === this.generation) {onError(error instanceof Error ? error : new Error(String(error)));}
      } finally {
        active = false;
        if (!this.disposed && generation === this.generation && mode === 'online') {
          const backoff = Math.min(60_000, Math.max(1000, intervalMs) * (2 ** Math.min(failures, 4)));
          this.timer = setTimeout(run, Math.max(backoff, retryAfterMs));
        }
      }
    };
    void run();
    return () => this.stop();
  }

  stop(): void {
    this.generation += 1;
    if (this.timer) {clearTimeout(this.timer);}
    this.timer = undefined;
    this.disposed = true;
  }
}
