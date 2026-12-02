import { SceneEngine, type EngineMetrics } from '../../src/vision3d/engine/SceneEngine';
import { EQUIPMENT_DEFINITIONS } from '../../src/vision3d/equipment/EquipmentRegistry';
import { createEmptyScene, createSceneObject, type EquipmentType } from '../../src/vision3d/scene/SceneDocument';

declare global {
  interface Window {
    pimsVision3DBenchmark?: {
      run: (count: number, warmupMs: number, sampleMs: number) => Promise<Record<string, unknown>>;
      runOpenCloseCycles: (count: number, warmupMs: number, cycles: number) => Promise<Array<Record<string, unknown>>>;
      screenshotScene: (count: number) => void;
    };
  }
}

const frameTimes: number[] = [];
const nativeRequestAnimationFrame = window.requestAnimationFrame.bind(window);
let recordFrames = false;
let previousFrame: number | undefined;
window.requestAnimationFrame = (callback: FrameRequestCallback): number => nativeRequestAnimationFrame((time) => {
  if (recordFrames && previousFrame !== undefined) {frameTimes.push(time - previousFrame);}
  previousFrame = time;
  callback(time);
});

function sceneFor(count: number) {
  const scene = createEmptyScene();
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
      x: (index % columns - (columns - 1) / 2) * spacing,
      y: 0,
      z: (Math.floor(index / columns) - (columns - 1) / 2) * spacing,
    };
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

async function runOpenCloseCycles(count: number, warmupMs: number, cycles: number): Promise<Array<Record<string, unknown>>> {
  const container = document.getElementById('viewport');
  if (!container) {throw new Error('Benchmark viewport is missing.');}
  const results: Array<Record<string, unknown>> = [];
  for (let cycle = 1; cycle <= cycles; cycle += 1) {
    container.replaceChildren();
    let engine: SceneEngine | undefined = SceneEngine.create(container, sceneFor(count), {
      onSelect: () => undefined, onTransform: () => undefined, onCamera: () => undefined, onMetrics: () => undefined,
    });
    engine.setSimulation(0.6, 840, true, {});
    await new Promise((resolve) => window.setTimeout(resolve, warmupMs));
    const heapBeforeBytes = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
    const disposeStarted = performance.now();
    engine.dispose();
    engine = undefined;
    const teardownMs = performance.now() - disposeStarted;
    (window as Window & { gc?: () => void }).gc?.();
    await new Promise((resolve) => window.setTimeout(resolve, 50));
    const heapAfterBytes = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
    results.push({ cycle, count, openCloseCycle: true, heapBeforeBytes, heapAfterBytes, teardownMs });
  }
  return results;
}

async function run(count: number, warmupMs: number, sampleMs: number): Promise<Record<string, unknown>> {
  const container = document.getElementById('viewport');
  if (!container) {throw new Error('Benchmark viewport is missing.');}
  container.replaceChildren();
  const metrics: EngineMetrics[] = [];
  const metricsTimes: number[] = [];
  const buildStarted = performance.now();
  let engine: SceneEngine | undefined = SceneEngine.create(container, sceneFor(count), {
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
  frameTimes.length = 0;
  previousFrame = undefined;
  recordFrames = true;
  const sampleStart = performance.now();
  await new Promise((resolve) => window.setTimeout(resolve, sampleMs));
  recordFrames = false;
  const elapsed = performance.now() - sampleStart;
  const frameTimesMs = [...frameTimes];
  const totalFrames = frameTimesMs.length;
  const meanFrameMs = frameTimesMs.length ? frameTimesMs.reduce((sum, value) => sum + value, 0) / frameTimesMs.length : null;
  const sampleMetrics = metrics.filter((_, index) => metricsTimes[index] >= sampleStart);
  const latest = sampleMetrics.at(-1) ?? metrics.at(-1);
  const heapBeforeDispose = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
  const disposeStarted = performance.now();
  engine.dispose();
  engine = undefined;
  const teardownMs = performance.now() - disposeStarted;
  (window as Window & { gc?: () => void }).gc?.();
  await new Promise((resolve) => window.setTimeout(resolve, 50));
  const heapAfterDispose = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;

  return {
    count,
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
  };
}

window.pimsVision3DBenchmark = {
  run,
  runOpenCloseCycles,
  screenshotScene: (count) => {
    const container = document.getElementById('viewport');
    if (!container) {throw new Error('Benchmark viewport is missing.');}
    container.replaceChildren();
    const scene = sceneFor(count);
    const engine = SceneEngine.create(container, scene, { onSelect: () => undefined, onTransform: () => undefined, onCamera: () => undefined, onMetrics: () => undefined });
    engine.setSimulation(0.6, 840, true, {});
  },
};
