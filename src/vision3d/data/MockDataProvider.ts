import type { DataSample, SceneObjectDocument } from '../scene/SceneDocument';

export interface SimulationState {
  timeSeconds: number;
  lineSpeed: number;
  temperature: number;
  failed: boolean;
  level?: number;
  flowRate?: number;
  valveOpening?: number;
  pistonExtension?: number;
  fanSpeed?: number;
  pressure?: number;
  bridgePosition?: number;
  trolleyPosition?: number;
  hookHeight?: number;
  loadWeight?: number;
  signalState?: string;
  badQuality?: boolean;
  disconnected?: boolean;
}

export function createMockSamples(state: SimulationState, now = Date.now()): Record<string, DataSample> {
  const sample = (id: string, value: number | boolean | string, unit?: string): DataSample => ({
    id,
    value,
    valueType: typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string',
    ...(unit ? { unit } : {}),
    timestamp: new Date(now).toISOString(),
    quality: state.badQuality ? 'bad' : 'unknown',
    updateState: state.disconnected ? 'error' : 'current',
    source: 'mock',
    ...(state.disconnected ? { error: 'Falha de comunicação simulada.' } : {}),
  });
  return {
    lineSpeed: sample('lineSpeed', state.lineSpeed, 'm/min'),
    temperature: sample('temperature', state.temperature, '°C'),
    alarm: sample('alarm', state.failed),
    liquidLevel: sample('liquidLevel', state.level ?? 50, '%'),
    materialLevel: sample('materialLevel', state.level ?? 50, '%'),
    flowRate: sample('flowRate', state.flowRate ?? 20, 'm³/h'),
    flowDirection: sample('flowDirection', 1),
    flowSpeed: sample('flowSpeed', 1),
    flowVisible: sample('flowVisible', true),
    valveOpening: sample('valveOpening', state.valveOpening ?? 40, '%'),
    pistonExtension: sample('pistonExtension', state.pistonExtension ?? 0.45, 'm'),
    fanSpeed: sample('fanSpeed', state.fanSpeed ?? 0.8, 'rpm normalized'),
    pressure: sample('pressure', state.pressure ?? 6, 'bar fictício'),
    bridgePosition: sample('bridgePosition', state.bridgePosition ?? 0, 'm'),
    trolleyPosition: sample('trolleyPosition', state.trolleyPosition ?? 0, 'm'),
    hookHeight: sample('hookHeight', state.hookHeight ?? 0.5, 'm'),
    signalState: sample('signalState', state.signalState ?? 'green'),
    vibration: sample('vibration', 0.2),
    current: sample('current', 12, 'A fictício'),
    loadWeight: sample('loadWeight', state.loadWeight ?? 0, 'kg fictício'),
    materialTemperature: sample('materialTemperature', state.temperature, '°C'),
  };
}

export function createMockSceneSamples(objects: SceneObjectDocument[], state: SimulationState, now = Date.now()): Record<string, DataSample> {
  const samples = createMockSamples(state, now);
  objects.forEach((object) => object.bindings.forEach((binding) => {
    const fallbackField = binding.property === 'rotationSpeed' || binding.property === 'lineSpeed' ? 'lineSpeed'
      : binding.property === 'temperature' || binding.property === 'materialTemperature' ? 'temperature'
        : binding.property === 'alarm' ? 'alarm' : binding.property;
    const value = samples[binding.field] ?? samples[fallbackField];
    if (value) {samples[binding.field] = { ...value, id: binding.field };}
  }));
  return samples;
}
