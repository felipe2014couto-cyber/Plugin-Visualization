import type { DataSample } from '../scene/SceneDocument';

export interface SimulationState {
  timeSeconds: number;
  lineSpeed: number;
  temperature: number;
  failed: boolean;
}

export function createMockSamples(state: SimulationState, now = Date.now()): Record<string, DataSample> {
  const sample = (id: string, value: number | boolean, unit?: string): DataSample => ({
    id,
    value,
    valueType: typeof value === 'number' ? 'number' : 'boolean',
    ...(unit ? { unit } : {}),
    timestamp: new Date(now).toISOString(),
    quality: 'unknown',
    updateState: 'current',
    source: 'mock',
  });
  return {
    lineSpeed: sample('lineSpeed', state.lineSpeed, 'm/min'),
    temperature: sample('temperature', state.temperature, '°C'),
    alarm: sample('alarm', state.failed),
  };
}
