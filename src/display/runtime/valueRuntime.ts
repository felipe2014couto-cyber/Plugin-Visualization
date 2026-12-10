import { piBindingResultKey } from '../../pi/piPointBinding';
import { useEffect, useRef, useState } from 'react';
import type { PiPointBinding } from '../../pi/piPointBinding';
import type { PiPointValue, PiPointValueResult } from '../../pi/piDataSource';
import {
  DATA_QUERY_BATCH_WINDOW_MS,
  DATA_QUERY_CURRENT_MAX_CONCURRENT_BATCHES,
  DATA_QUERY_CURRENT_MAX_TARGETS,
} from '../../pi/dataQueryPolicy';

export const VALUE_REFRESH_INTERVAL_MS = 5000;
// Four seconds keeps a re-added symbol responsive without extending beyond the
// normal five-second refresh cadence. The cap prevents long editing sessions
// with many distinct tags from growing the runtime indefinitely.
export const CURRENT_VALUE_CACHE_TTL_MS = 4000;
export const CURRENT_VALUE_CACHE_MAX_ENTRIES = 256;

export interface ValueRuntimeConsumer {
  elementId: string;
  binding: PiPointBinding;
}

export type ValueRuntimeState =
  | { status: 'loading'; result?: undefined }
  | { status: 'success'; result: PiPointValue }
  | { status: 'error'; result?: PiPointValue };

export type LoadCurrentValues = (
  bindings: readonly PiPointBinding[],
) => Promise<Record<string, PiPointValueResult>>;

export type ValueRuntimeListener = (states: Map<string, ValueRuntimeState>) => void;

export class ValueRuntime {
  private consumers = new Map<string, ValueRuntimeConsumer>();
  private states = new Map<string, ValueRuntimeState>();
  private cache = new Map<string, { value: PiPointValue; storedAt: number }>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private batchTimer: ReturnType<typeof setTimeout> | undefined;
  private activeRequest: { keys: Set<string>; lifecycle: number } | undefined;
  private pendingImmediate = new Map<string, PiPointBinding>();
  private lifecycle = 0;
  private consumerSignature = '';
  private consecutiveFailures = 0;
  private loader: LoadCurrentValues;
  private nextDelayMs: number;

  constructor(
    loader: LoadCurrentValues,
    private readonly onChange: ValueRuntimeListener,
    private readonly intervalMs = VALUE_REFRESH_INTERVAL_MS,
    initialDelayMs = intervalMs,
  ) {
    this.loader = loader;
    this.nextDelayMs = initialDelayMs;
  }

  updateLoader(loader: LoadCurrentValues): void {
    this.loader = loader;
  }

  setConsumers(consumers: readonly ValueRuntimeConsumer[]): void {
    const nextConsumers = new Map(consumers.map((consumer) => [consumer.elementId, consumer]));
    const signature = [...nextConsumers.values()]
      .map(({ elementId, binding }) => `${elementId}:${getBindingKey(binding)}`)
      .join('|');

    if (signature === this.consumerSignature) {
      return;
    }

    const previousConsumers = this.consumers;
    this.consumerSignature = signature;
    this.consumers = nextConsumers;
    const nextStates = new Map<string, ValueRuntimeState>();
    for (const [elementId, consumer] of nextConsumers) {
      const previousConsumer = previousConsumers.get(elementId);
      const previousState = this.states.get(elementId);
      const bindingKey = getBindingKey(consumer.binding);
      if (previousState && previousConsumer && getBindingKey(previousConsumer.binding) === bindingKey) {
        nextStates.set(elementId, previousState);
        continue;
      }
      const sharedState = findStateForBinding(previousConsumers, this.states, bindingKey);
      const cached = this.getFreshCacheValue(bindingKey);
      nextStates.set(elementId, sharedState ?? (cached
        ? { status: 'success', result: cached }
        : { status: 'loading' }));
    }
    this.replaceStates(nextStates);

    if (nextConsumers.size === 0) {
      this.stopTimer();
      this.stopBatchTimer();
      this.pendingImmediate.clear();
      return;
    }

    this.startTimer();
    const addedBindings = uniqueBindings([...nextConsumers.values()]
      .filter(({ elementId, binding }) => {
        const previous = previousConsumers.get(elementId);
        return !previous || getBindingKey(previous.binding) !== getBindingKey(binding);
      })
      .map(({ binding }) => binding));
    if (addedBindings.length > 0) {
      void this.request(addedBindings);
    }
  }

  getStates(): Map<string, ValueRuntimeState> {
    return new Map(this.states);
  }

  stop(): void {
    this.lifecycle += 1;
    this.consumers.clear();
    this.states.clear();
    this.cache.clear();
    this.pendingImmediate.clear();
    this.activeRequest = undefined;
    this.consumerSignature = '';
    this.stopTimer();
    this.stopBatchTimer();
  }

  refreshNow(): void {
    this.consecutiveFailures = 0;
    this.nextDelayMs = this.intervalMs;
    this.stopTimer();
    this.stopBatchTimer();
    if (this.consumers.size === 0) {
      return;
    }
    const bindings = uniqueBindings([...this.consumers.values()].map(({ binding }) => binding));
    if (this.activeRequest) {
      this.request(bindings);
      return;
    }
    void this.executeRequest(bindings);
  }

  private startTimer(): void {
    if (this.intervalMs <= 0) {
      return;
    }
    if (!this.timer) {
      const delay = this.nextDelayMs;
      this.nextDelayMs = this.intervalMs;
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.tick();
      }, delay);
    }
  }

  private stopTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private stopBatchTimer(): void {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = undefined;
    }
  }

  private async tick(): Promise<void> {
    if (this.consumers.size === 0) {
      return;
    }
    const bindings = uniqueBindings([...this.consumers.values()].map(({ binding }) => binding));
    if (this.activeRequest) {
      void this.request(bindings);
      return;
    }
    const pending = [...this.pendingImmediate.values()]
      .filter((binding) => hasBindingConsumer(this.consumers, getBindingKey(binding)));
    if (pending.length > 0) {
      this.pendingImmediate.clear();
      this.stopBatchTimer();
      await this.executeRequest(pending);
      return;
    }
    await this.executeRequest(bindings);
  }

  private request(bindings: readonly PiPointBinding[]): void {
    const unique = uniqueBindings(bindings);
    if (unique.length === 0 || this.consumers.size === 0) {
      return;
    }
    for (const binding of unique) {
      const key = getBindingKey(binding);
      if (!this.activeRequest || !this.activeRequest.keys.has(key)) {
        this.pendingImmediate.set(key, binding);
      }
    }
    if (this.activeRequest || this.pendingImmediate.size === 0) {
      return;
    }

    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        this.batchTimer = undefined;
        this.flushBatch();
      }, DATA_QUERY_BATCH_WINDOW_MS);
    }
  }

  private flushBatch(): void {
    if (this.activeRequest || this.pendingImmediate.size === 0 || this.consumers.size === 0) {
      return;
    }
    const bindings = [...this.pendingImmediate.values()]
      .filter((binding) => hasBindingConsumer(this.consumers, getBindingKey(binding)));
    this.pendingImmediate.clear();
    if (bindings.length > 0) {
      void this.executeRequest(bindings);
    }
  }

  private async executeRequest(bindings: readonly PiPointBinding[]): Promise<void> {
    const unique = uniqueBindings(bindings);

    const lifecycle = this.lifecycle;
    const keys = new Set(unique.map(getBindingKey));
    const request = { keys, lifecycle };
    this.activeRequest = request;

    try {
      // Keep the first batch independent from the rest of the display. The
      // PI loader may receive hundreds of tags and historically returned only
      // after every batch had finished, leaving the whole canvas in loading
      // state even when the first response was already available.
      const batches = chunkBindings(unique, DATA_QUERY_CURRENT_MAX_TARGETS);
      const applyBatchResults = (
        batch: readonly PiPointBinding[],
        results: Record<string, PiPointValueResult>,
      ): boolean => {
        if (lifecycle !== this.lifecycle) {
          return false;
        }
        const batchKeys = new Set(batch.map(getBindingKey));
        const hasSuccess = batch.some((binding) => results[getBindingKey(binding)]?.status === 'success');
        const nextStates = new Map(this.states);
        for (const [elementId, consumer] of this.consumers) {
          const key = getBindingKey(consumer.binding);
          if (!batchKeys.has(key)) {
            continue;
          }
          const result = results[key];
          const previous = this.states.get(consumer.elementId);
          if (result?.status === 'success') {
            this.putCacheValue(key, result.value);
            nextStates.set(elementId, stateWithValue(previous, result.value));
          } else {
            nextStates.set(elementId, stateWithError(previous));
          }
        }
        this.replaceStates(nextStates);
        return hasSuccess;
      };

      const loadBatch = async (batch: readonly PiPointBinding[]): Promise<boolean> => {
        try {
          const results = await this.loader(batch);
          return applyBatchResults(batch, results);
        } catch {
          const results = Object.fromEntries(batch.map((binding) => [
            getBindingKey(binding), { status: 'error' as const, error: new Error('Consulta de valores atuais indisponível') },
          ]));
          applyBatchResults(batch, results);
          return false;
        }
      };
      // Preserve the lightweight single-request path used by most displays;
      // only multi-batch displays need the progressive fan-out.
      const batchSuccesses = batches.length === 1
        ? [await loadBatch(batches[0])]
        : await runBatchLoads(batches, loadBatch);
      const hasSuccess = batchSuccesses.some(Boolean);
      if (lifecycle !== this.lifecycle) {
        return;
      }
      this.consecutiveFailures = hasSuccess ? 0 : this.consecutiveFailures + 1;
      this.nextDelayMs = hasSuccess
        ? this.intervalMs
        : Math.min(this.intervalMs * (2 ** Math.min(this.consecutiveFailures, 3)), 30_000);
    } catch {
      if (lifecycle === this.lifecycle) {
        this.consecutiveFailures += 1;
        this.nextDelayMs = Math.min(this.intervalMs * (2 ** Math.min(this.consecutiveFailures, 3)), 30_000);
        const nextStates = new Map(this.states);
        for (const [elementId, consumer] of this.consumers) {
          if (keys.has(getBindingKey(consumer.binding))) {
            nextStates.set(elementId, stateWithError(this.states.get(elementId)));
          }
        }
        this.replaceStates(nextStates);
      }
    } finally {
      if (this.activeRequest === request) {
        this.activeRequest = undefined;
        if (lifecycle === this.lifecycle && this.consumers.size > 0) {
          const pending = [...this.pendingImmediate.values()]
            .filter((binding) => hasBindingConsumer(this.consumers, getBindingKey(binding)));
          this.pendingImmediate.clear();
          if (pending.length > 0) {
            void this.executeRequest(pending);
          } else {
            this.scheduleNextTick();
          }
        }
      }
    }
  }

  private scheduleNextTick(): void {
    // Re-arm from the completed/blocked cycle so a slow query or a missed
    // callback can never leave the shared scheduler without future work.
    if (this.intervalMs > 0 && this.consumers.size > 0) {
      this.startTimer();
    }
  }

  private emit(): void {
    this.onChange(this.getStates());
  }

  private replaceStates(nextStates: Map<string, ValueRuntimeState>): void {
    if (sameStateMap(this.states, nextStates)) {
      return;
    }
    this.states = nextStates;
    this.emit();
  }

  private getFreshCacheValue(key: string): PiPointValue | undefined {
    const entry = this.cache.get(key);
    if (!entry) {
      return undefined;
    }
    if (Date.now() - entry.storedAt > CURRENT_VALUE_CACHE_TTL_MS) {
      this.cache.delete(key);
      return undefined;
    }
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  private putCacheValue(key: string, value: PiPointValue): void {
    this.cache.delete(key);
    this.cache.set(key, { value, storedAt: Date.now() });
    while (this.cache.size > CURRENT_VALUE_CACHE_MAX_ENTRIES) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) {
        break;
      }
      this.cache.delete(oldestKey);
    }
  }
}

export function useValueRuntime(
  consumers: readonly ValueRuntimeConsumer[],
  loader: LoadCurrentValues,
  refreshKey?: string,
  intervalMs: number = VALUE_REFRESH_INTERVAL_MS,
): Map<string, ValueRuntimeState> {
  const [states, setStates] = useState<Map<string, ValueRuntimeState>>(new Map());
  const runtimeRef = useRef<ValueRuntime>();
  if (!runtimeRef.current) {
    // Current Values are the first paint of a converted display. Start them
    // immediately; the loader still batches requests and controls concurrency.
    runtimeRef.current = new ValueRuntime(loader, setStates, intervalMs, 0);
  }

  const runtime = runtimeRef.current;
  runtime.updateLoader(loader);
  const effectiveConsumers = refreshKey === '' ? [] : consumers;
  const consumerSignature = effectiveConsumers
    .map(({ elementId, binding }) => `${elementId}:${getBindingKey(binding)}`)
    .join('|');
  // DisplaySurface creates its consumer array while rendering. Keep the exact
  // array used by the effect stable across value-state re-renders; only a real
  // consumer/binding change may reconfigure the scheduler.
  const stableConsumersRef = useRef<{
    signature: string;
    consumers: readonly ValueRuntimeConsumer[];
  }>();
  if (!stableConsumersRef.current || stableConsumersRef.current.signature !== consumerSignature) {
    stableConsumersRef.current = { signature: consumerSignature, consumers: effectiveConsumers };
  }
  const stableConsumers = stableConsumersRef.current.consumers;

  useEffect(() => {
    runtime.setConsumers(stableConsumers);
  }, [runtime, stableConsumers]);

  const lastRefreshKeyRef = useRef<string | undefined>(refreshKey);
  useEffect(() => {
    if (refreshKey === undefined || refreshKey === '') {
      lastRefreshKeyRef.current = refreshKey;
      return;
    }
    if (lastRefreshKeyRef.current !== undefined && lastRefreshKeyRef.current !== '' && lastRefreshKeyRef.current !== refreshKey) {
      runtime.refreshNow();
    }
    lastRefreshKeyRef.current = refreshKey;
  }, [runtime, refreshKey]);

  useEffect(() => () => runtime.stop(), [runtime]);

  return states;
}

export function getBindingKey(binding: PiPointBinding): string {
  return piBindingResultKey(binding);
}

function uniqueBindings(bindings: readonly PiPointBinding[]): PiPointBinding[] {
  const unique = new Map<string, PiPointBinding>();
  for (const binding of bindings) {
    unique.set(getBindingKey(binding), binding);
  }
  return [...unique.values()];
}

function chunkBindings(bindings: readonly PiPointBinding[], maxTargets: number): PiPointBinding[][] {
  const chunks: PiPointBinding[][] = [];
  for (let index = 0; index < bindings.length; index += maxTargets) {
    chunks.push(bindings.slice(index, index + maxTargets));
  }
  return chunks;
}

async function runBatchLoads(
  batches: readonly PiPointBinding[][],
  loadBatch: (batch: readonly PiPointBinding[]) => Promise<boolean>,
): Promise<boolean[]> {
  const results = new Array<boolean>(batches.length);
  let nextIndex = 0;
  const workerCount = Math.min(DATA_QUERY_CURRENT_MAX_CONCURRENT_BATCHES, batches.length);

  const worker = async (): Promise<void> => {
    while (nextIndex < batches.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await loadBatch(batches[index]);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function findStateForBinding(
  consumers: Map<string, ValueRuntimeConsumer>,
  states: Map<string, ValueRuntimeState>,
  bindingKey: string,
): ValueRuntimeState | undefined {
  for (const [elementId, consumer] of consumers) {
    if (getBindingKey(consumer.binding) === bindingKey) {
      return states.get(elementId);
    }
  }
  return undefined;
}

function hasBindingConsumer(
  consumers: Map<string, ValueRuntimeConsumer>,
  bindingKey: string,
): boolean {
  return [...consumers.values()].some(({ binding }) => getBindingKey(binding) === bindingKey);
}

function stateWithValue(previous: ValueRuntimeState | undefined, value: PiPointValue): ValueRuntimeState {
  if (previous?.status === 'success' && samePiPointValue(previous.result, value)) {
    return previous;
  }
  return { status: 'success', result: value };
}

function stateWithError(previous: ValueRuntimeState | undefined): ValueRuntimeState {
  const result = previous?.status === 'success' ? previous.result : previous?.result;
  if (!result) {
    return { status: 'error' };
  }
  if (previous?.status === 'error' && previous.result === result) {
    return previous;
  }
  return result ? { status: 'error', result } : { status: 'error' };
}

function samePiPointValue(left: PiPointValue, right: PiPointValue): boolean {
  return left.value === right.value
    && left.timestamp === right.timestamp
    && sameQuality(left.quality, right.quality);
}

function sameQuality(
  left: Record<string, unknown> | undefined,
  right: Record<string, unknown> | undefined,
): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every((key) => left[key] === right[key]);
}

function sameStateMap(left: Map<string, ValueRuntimeState>, right: Map<string, ValueRuntimeState>): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const [elementId, state] of right) {
    if (left.get(elementId) !== state) {
      return false;
    }
  }
  return true;
}
