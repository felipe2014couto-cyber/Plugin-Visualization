import { createSceneExample, SCENE_EXAMPLES } from '../scene/SceneExamples';
import { serializeScene } from '../scene/SceneSerializer';

describe('Vision 3D fictional scenario gallery', () => {
  it.each(SCENE_EXAMPLES.map((example) => example.id))('creates a serializable simulation scene: %s', (id) => {
    const scene = createSceneExample(id);
    expect(scene.dataMode).toBe('simulation');
    expect(scene.objects.length).toBeGreaterThanOrEqual(6);
    expect(() => serializeScene(scene)).not.toThrow();
  });

  it.each(['hydraulic', 'cooling'] as const)('includes fictional connected pipe routes in %s', (id) => {
    const scene = createSceneExample(id);
    expect(scene.pipes).toHaveLength(3);
    expect(() => serializeScene(scene)).not.toThrow();
    expect(scene.pipes?.every((route) => Boolean(route.from && route.to && ['fluido demonstrativo', 'água simulada'].includes(route.fluidType ?? '')))).toBe(true);
  });
});
