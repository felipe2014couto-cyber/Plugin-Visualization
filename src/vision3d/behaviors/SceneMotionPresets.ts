import type { SceneAnimationDefinition } from './SceneAnimations';

export type SceneMotionPreset = 'steel-plates' | 'steel-coils' | 'pipe-flow';

/** Reusable simulated examples. A property reference remains a normal editor binding and never creates a PI reader. */
export function createSceneMotionPreset(preset: SceneMotionPreset, id: string, options: { routeId?: string; speedPropertyId?: string } = {}): SceneAnimationDefinition {
  const flow = preset === 'pipe-flow';
  return {
    id, name: preset === 'steel-plates' ? 'Esteira de placas · simulação' : preset === 'steel-coils' ? 'Esteira de bobinas · simulação' : 'Fluxo em tubulação · simulação',
    enabled: true, type: flow ? 'flow' : 'transport', target: 'equipment', axis: 'y',
    source: options.speedPropertyId ? 'property' : 'fixed', ...(options.speedPropertyId ? { sourcePropertyId: options.speedPropertyId } : {}), fixedValue: 2,
    unit: 'number', inputMinimum: 0, inputMaximum: 10, outputMinimum: 0, outputMaximum: 10,
    direction: 1, frequencyHz: 0, smoothingSeconds: 0, accelerationSeconds: 0.5, decelerationSeconds: 0.5,
    priority: 10, qualityPolicy: 'suspend', repeat: true, quantity: flow ? 8 : 5,
    spacing: preset === 'steel-coils' ? 1.5 : flow ? 0.55 : 1, visualSize: flow ? 0.2 : preset === 'steel-coils' ? 0.48 : 0.34,
    productKind: flow ? 'arrow' : preset === 'steel-coils' ? 'coil' : 'plate', motionColor: flow ? '#39c5cf' : '#b7c6ce', motionOpacity: 1,
    ...(flow && options.routeId ? { routeId: options.routeId } : {}),
  };
}
