import { SceneEngine, type EngineMetrics } from '../../src/vision3d/engine/SceneEngine';
import { EQUIPMENT_DEFINITIONS } from '../../src/vision3d/equipment/EquipmentRegistry';
import { createEmptyScene, createSceneObject, type EquipmentType } from '../../src/vision3d/scene/SceneDocument';

declare global {
  interface Window {
    pimsVision3DBenchmark?: {
      run: (count: number, warmupMs: number, sampleMs: number, seed: number) => Promise<Record<string, unknown>>;
      runOpenCloseCycles: (count: number, warmupMs: number, cycles: number, seed: number) => Promise<Array<Record<string, unknown>>>;
      screenshotScene: (count: number, seed: number) => void;
    };
  }
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function sceneFor(count: number, seed: number) {
  const scene = createEmptyScene();
  const random = createRandom(seed ^ count);
  const columns = Math.ceil(Math.sqrt(count));
  const spacing = 4.2;
  scene.id = `benchmark-${count}`;
  scene.name = `Cena sintética ${count}`;
  scene.dataMode = 'simulation';
  scene.showGrid = false;
  scene.showAxes = false;
  scene.showLabels = false;
  scene.objects = Array.from({ length: count }, (_, index) => {
    const type = EQUIPMENT_DEFINITIONS[index % EQUIPMENT_DEFINITIONS.length].type as EquipmentType;
    const object = createSceneObject(type, index + 1);
    object.id = `synthetic-${count}-${index + 1}`;
    object.name = `${type}-${index + 1}`;
    object.position = {
      x: (index % columns - (columns - 1) / 2) * spacing + (random() - 0.5) * 0.12,
      y: 0,
      z: (Math.floor(index / columns) - (columns - 1) / 2) * spacing + (random() - 0.5) * 0.12,
    };
    object.rotation.y = (random() - 0.5) * 0.04;
    return object;
  });
  const extent = columns * spacing * 0.8;
  scene.camera.position = { x: extent * 0.72, y: extent * 0.7, z: extent * 0.9 };
  scene.camera.target = { x: 0, y: 0.5, z: 0 };
  return scene;
}

function percentile(values: number[], fraction: number): number | null {
  if (values.length === 0) {return null;}
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

function disposalMetrics(engine: SceneEngine): Record<string, unknown> {
  const instrumented = engine as SceneEngine & { getDisposeTimings?: () => Record<string, unknown> };
  return instrumented.getDisposeTimings?.() ?? {};
}

async function runOpenCloseCycles(count: number, warmupMs: number, cycles: number, seed: number): Promise<Array<Record<string, unknown>>> {
  const container = document.getElementById('viewport');
  if (!container) {throw new Error('Benchmark viewport is missing.');}
  const results: Array<Record<string, unknown>> = [];
  for (let cycle = 1; cycle <= cycles; cycle += 1) {
    container.replaceChildren();
    let engine: SceneEngine | undefined = SceneEngine.create(container, sceneFor(count, seed), {
      onSelect: () => undefined, onTransform: () => undefined, onCamera: () => undefined, onMetrics: () => undefined,
    });
    engine.setSimulation(0.6, 840, true, {});
    await new Promise((resolve) => window.setTimeout(resolve, warmupMs));
    const heapBeforeBytes = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
    const disposeStarted = performance.now();
    engine.dispose();
    const disposeTimings = disposalMetrics(engine);
    engine = undefined;
    const teardownMs = performance.now() - disposeStarted;
    const gcStarted = performance.now();
    (window as Window & { gc?: () => void }).gc?.();
    const gcMs = performance.now() - gcStarted;
    const waitStarted = performance.now();
    await new Promise((resolve) => window.setTimeout(resolve, 50));
    const harnessWaitMs = performance.now() - waitStarted;
    const heapAfterBytes = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
    results.push({ cycle, count, seed, openCloseCycle: true, heapBeforeBytes, heapAfterBytes, teardownMs, gcMs, harnessWaitMs, ...disposeTimings });
  }
  return results;
}

async function run(count: number, warmupMs: number, sampleMs: number, seed: number): Promise<Record<string, unknown>> {
  const container = document.getElementById('viewport');
  if (!container) {throw new Error('Benchmark viewport is missing.');}
  container.replaceChildren();
  const metrics: EngineMetrics[] = [];
  const metricsTimes: number[] = [];
  const buildStarted = performance.now();
  let engine: SceneEngine | undefined = SceneEngine.create(container, sceneFor(count, seed), {
    onSelect: () => undefined,
    onTransform: () => undefined,
    onCamera: () => undefined,
    onMetrics: (value) => {metrics.push(value); metricsTimes.push(performance.now());},
  });
  engine.setSimulation(0.6, 840, true, {});
  const buildMs = performance.now() - buildStarted;
  const gl = engine.renderer.getContext();
  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info') as { UNMASKED_RENDERER_WEBGL: number } | null;
  const renderer = debugInfo
    ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) as string
    : gl.getParameter(gl.RENDERER) as string;

  await new Promise((resolve) => window.setTimeout(resolve, warmupMs));
  const frameTimes: number[] = [];
  let previousRender: number | undefined;
  const originalRender = engine.renderer.render.bind(engine.renderer);
  engine.renderer.render = ((...args: Parameters<typeof engine.renderer.render>) => {
    const current = performance.now();
    if (previousRender !== undefined) {frameTimes.push(current - previousRender);}
    previousRender = current;
    originalRender(...args);
  }) as typeof engine.renderer.render;
  frameTimes.length = 0;
  const sampleStart = performance.now();
  await new Promise((resolve) => window.setTimeout(resolve, sampleMs));
  engine.renderer.render = originalRender;
  const elapsed = performance.now() - sampleStart;
  const frameTimesMs = [...frameTimes];
  const totalFrames = frameTimesMs.length;
  const meanFrameMs = frameTimesMs.length ? frameTimesMs.reduce((sum, value) => sum + value, 0) / frameTimesMs.length : null;
  const sampleMetrics = metrics.filter((_, index) => metricsTimes[index] >= sampleStart);
  const latest = sampleMetrics.at(-1) ?? metrics.at(-1);
  const heapBeforeDispose = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
  const disposeStarted = performance.now();
  engine.dispose();
  const disposeTimings = disposalMetrics(engine);
  engine = undefined;
  const teardownMs = performance.now() - disposeStarted;
  const gcStarted = performance.now();
  (window as Window & { gc?: () => void }).gc?.();
  const gcMs = performance.now() - gcStarted;
  const waitStarted = performance.now();
  await new Promise((resolve) => window.setTimeout(resolve, 50));
  const harnessWaitMs = performance.now() - waitStarted;
  const heapAfterDispose = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;

  return {
    count,
    seed,
    buildMs,
    renderer,
    durationMs: elapsed,
    fpsMean: meanFrameMs ? 1000 / meanFrameMs : null,
    fpsMinObserved: frameTimesMs.length ? 1000 / Math.max(...frameTimesMs) : null,
    fpsThroughput: totalFrames ? totalFrames * 1000 / elapsed : null,
    frameTimeMeanMs: meanFrameMs,
    frameTimeP50Ms: percentile(frameTimesMs, 0.50),
    frameTimeP95Ms: percentile(frameTimesMs, 0.95),
    frameTimeP99Ms: percentile(frameTimesMs, 0.99),
    drawCalls: latest?.drawCalls ?? null,
    triangles: latest?.triangles ?? null,
    geometries: latest?.geometries ?? null,
    materials: latest?.materials ?? null,
    heapBeforeDisposeBytes: heapBeforeDispose,
    heapAfterDisposeBytes: heapAfterDispose,
    firstFrameMs: latest?.firstRenderMs ?? null,
    teardownMs,
    gcMs,
    harnessWaitMs,
    ...disposeTimings,
  };
}

window.pimsVision3DBenchmark = {
  run,
  runOpenCloseCycles,
  screenshotScene: (count, seed) => {
    const container = document.getElementById('viewport');
    if (!container) {throw new Error('Benchmark viewport is missing.');}
    container.replaceChildren();
    const scene = sceneFor(count, seed);
    const engine = SceneEngine.create(container, scene, { onSelect: () => undefined, onTransform: () => undefined, onCamera: () => undefined, onMetrics: () => undefined });
    engine.setSimulation(0.6, 840, true, {});
  },
};
