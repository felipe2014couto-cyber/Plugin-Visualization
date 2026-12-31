import React, { useEffect, useMemo, useRef, useState } from 'react';
import { css, cx } from '@emotion/css';
import { visualizationThemeDark, visualizationThemeLight } from '../../display/visualizationTheme';
import { PLUGIN_BASE_URL } from '../../constants';
import { createMockSceneSamples } from '../data/MockDataProvider';
import { DataSubscriptionManager } from '../data/DataSubscriptionManager';
import type { EngineMetrics, SceneEngine } from '../engine/SceneEngine';
import { deserializeSceneProject, validateSceneProject, type SceneProjectDocument } from '../scene/SceneProject';
import type { DataSample, SceneCameraView } from '../scene/SceneDocument';
import { getOperationalPropertyReadRequests, operationalPropertyRuntimeKey, operationalPropertyStatusLabel, updateOperationalPropertyRuntime, type OperationalPropertyRuntimeState } from '../data/OperationalPropertyRuntime';
import { behaviorOutputToRuntimePatch, evaluateBehaviorRules } from '../behaviors/BehaviorRules';

const styles = {
  root: css({ boxSizing: 'border-box', position: 'relative', display: 'flex', flexDirection: 'column', width: '100%', height: '100%', minWidth: 0, minHeight: 0, overflow: 'hidden', color: 'var(--text-primary)', background: 'var(--app-bg)', '&:fullscreen': { width: '100vw', height: '100vh' } }),
  toolbar: css({ boxSizing: 'border-box', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 7, padding: '5px 9px', minHeight: 38, background: 'var(--panel-header-bg)', '& button, & select': { boxSizing: 'border-box', minHeight: 28, maxWidth: '100%', lineHeight: '20px', color: 'inherit', background: 'var(--button-bg)', border: '1px solid var(--border-color)', borderRadius: 5, padding: '3px 8px' } }),
  canvas: css({ position: 'relative', flex: '1 1 auto', minWidth: 0, minHeight: 0, overflow: 'hidden' }),
  info: css({ position: 'absolute', right: 10, bottom: 10, maxWidth: 'min(340px, calc(100% - 20px))', padding: '8px 10px', border: '1px solid var(--border-color)', borderRadius: 5, color: 'var(--text-primary)', background: 'var(--panel-header-bg)', boxShadow: '0 2px 10px rgba(0,0,0,.2)', fontSize: 12, pointerEvents: 'none' }),
  status: css({ position: 'absolute', left: 10, bottom: 10, maxWidth: 'min(420px, calc(100% - 20px))', padding: '7px 9px', border: '1px solid var(--border-color)', borderRadius: 5, color: 'var(--text-primary)', background: 'var(--panel-header-bg)', fontSize: 11, pointerEvents: 'none' }),
  alert: css({ display: 'grid', placeItems: 'center', width: '100%', height: '100%', minHeight: 120, padding: 20, boxSizing: 'border-box', color: 'var(--text-primary)', background: 'var(--app-bg)', textAlign: 'center' }),
};

const noTransform = () => undefined;

export interface OperationalSceneViewerProps {
  project: SceneProjectDocument;
  dashboardUid: string;
  dark?: boolean;
  historicalAt?: number;
  historicalFrom?: number;
  kiosk?: boolean;
}

export function OperationalSceneViewer({ project: untrustedProject, dashboardUid, dark = true, historicalAt, historicalFrom, kiosk = false }: OperationalSceneViewerProps) {
  const project = useMemo(() => {
    try {
      const json = JSON.stringify(untrustedProject);
      return json.length <= 5_000_000 ? deserializeSceneProject(json) : undefined;
    } catch {return undefined;}
  }, [untrustedProject]);
  const initialScene = project?.scenes.find((item) => item.id === project.activeSceneId);
  const [sceneId, setSceneId] = useState(initialScene?.id ?? '');
  const scene = project?.scenes.find((item) => item.id === sceneId);
  const hostRef = useRef<HTMLDivElement>(null);
  const currentSceneRef = useRef(scene);
  currentSceneRef.current = scene;
  const engineRef = useRef<SceneEngine>();
  const engineSceneIdRef = useRef<string>();
  const subscriptionsRef = useRef(new DataSubscriptionManager());
  const samplesRef = useRef<Record<string, DataSample>>({});
  const [selectedObjectId, setSelectedObjectId] = useState<string>();
  const [selectedCameraViewId, setSelectedCameraViewId] = useState(initialScene?.cameraViews?.[0]?.id ?? '');
  const [samples, setSamples] = useState<Record<string, DataSample>>({});
  const [operationalRuntime, setOperationalRuntime] = useState<OperationalPropertyRuntimeState>({});
  const [dataError, setDataError] = useState('');
  const [engineError, setEngineError] = useState('');
  const [fullscreen, setFullscreen] = useState(false);
  const selected = scene?.objects.find((object) => object.id === selectedObjectId);
  const dataMode = scene?.dataMode ?? 'simulation';
  const behaviorState = useMemo(() => evaluateBehaviorRules(scene?.objects ?? [], operationalRuntime), [scene?.objects, operationalRuntime]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !scene) {return undefined;}
    let disposed = false;
    const start = async () => {
      try {
        const { SceneEngine: Engine } = await import('../engine/SceneEngine');
        if (disposed || !hostRef.current) {return;}
        const latestScene = currentSceneRef.current;
        if (!latestScene) {return;}
        const engine = Engine.create(host, latestScene, {
          onSelect: (id) => setSelectedObjectId(id),
          onTransform: noTransform,
          onMetrics: (_metrics: EngineMetrics) => undefined,
          onCamera: noTransform,
        });
        engine.setEditMode(false);
        engine.setOperationalSelectionEnabled(true);
        engine.setSimulation(1, 840, dataMode === 'online', createMockSceneSamples(latestScene.objects, { timeSeconds: 0, lineSpeed: 42, temperature: 840, failed: false }));
        engineRef.current = engine;
        engine.setOperationalRuntime?.(operationalRuntime);
        engineSceneIdRef.current = latestScene.id;
      } catch {
        if (!disposed) {setEngineError('Não foi possível iniciar o WebGL. Verifique o suporte do navegador e a aceleração gráfica.');}
      }
    };
    void start();
    const onFullscreen = () => setFullscreen(window.document.fullscreenElement === host.closest('[data-testid="operational-3d-root"]'));
    window.document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      disposed = true;
      window.document.removeEventListener('fullscreenchange', onFullscreen);
      engineRef.current?.dispose();
      engineRef.current = undefined;
      engineSceneIdRef.current = undefined;
    };
    // The first validated scene creates the renderer; scene changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!scene || !engineRef.current || engineSceneIdRef.current === scene.id) {return;}
    engineRef.current.setScene(scene);
    engineRef.current.setEditMode(false);
    engineRef.current.setOperationalSelectionEnabled(true);
    engineSceneIdRef.current = scene.id;
    setSelectedObjectId(undefined);
    setSelectedCameraViewId(scene.cameraViews?.[0]?.id ?? '');
  }, [scene]);

  useEffect(() => {
    subscriptionsRef.current.stop();
    setDataError('');
    samplesRef.current = {};
    setSamples({});
    setOperationalRuntime({});
    if (!scene || dataMode === 'simulation') {return undefined;}
    const bindings = [...scene.objects.flatMap((object) => object.bindings), ...getOperationalPropertyReadRequests(scene.objects)];
    if (!bindings.some((binding) => binding.source)) {
      setDataError('Não há vínculos de dados configurados nesta cena. Nenhum dado real foi inventado.');
      return undefined;
    }
    const from = Number.isFinite(historicalFrom) ? Number(historicalFrom) : Date.now() - 10 * 60_000;
    const to = Number.isFinite(historicalAt) ? Number(historicalAt) : Date.now();
    const at = from + Math.max(0, to - from) / 2;
    return subscriptionsRef.current.subscribe(bindings, dataMode, scene.pollingIntervalMs ?? 10_000,
      (next) => {const merged = { ...samplesRef.current, ...next }; samplesRef.current = merged; setSamples(merged); setOperationalRuntime((runtime) => updateOperationalPropertyRuntime(scene.objects, dataMode, merged, runtime)); setDataError('');},
      (error) => {const queriedAt = new Date().toISOString(); const failed = Object.fromEntries(bindings.filter((binding) => binding.source).map((binding) => [binding.field, { id: binding.field, value: null, valueType: 'null' as const, timestamp: null, queriedAt, quality: 'unknown' as const, updateState: 'error' as const, source: 'pi' as const, error: error.message }])); const merged = { ...samplesRef.current, ...failed }; samplesRef.current = merged; setSamples(merged); setOperationalRuntime((runtime) => updateOperationalPropertyRuntime(scene.objects, dataMode, merged, runtime)); setDataError(`Falha de leitura do Data Source: ${error.message}`);},
      dataMode === 'historical' ? { at, windowMs: Math.max(60_000, to - from) } : undefined);
  }, [dataMode, historicalAt, historicalFrom, scene]);

  useEffect(() => {
    if (!scene) {return;}
    setOperationalRuntime((current) => updateOperationalPropertyRuntime(scene.objects, dataMode, samples, current));
    const activeSamples = dataMode === 'simulation'
      ? createMockSceneSamples(scene.objects, { timeSeconds: Date.now() / 1000, lineSpeed: 42, temperature: 840, failed: false })
      : samples;
    engineRef.current?.setSimulation(dataMode === 'simulation' ? 1 : 0, dataMode === 'simulation' ? 840 : undefined,
      dataMode === 'online', activeSamples);
  }, [dataMode, samples, scene]);

  useEffect(() => {
    const patches = Object.fromEntries(Object.entries(behaviorState.byObject).map(([id, state]) => [id, behaviorOutputToRuntimePatch(state)]));
    const targetPatches = Object.fromEntries(Object.entries(behaviorState.byTarget).map(([id, targets]) => [id, Object.fromEntries(Object.entries(targets).map(([nodeId, state]) => [nodeId, behaviorOutputToRuntimePatch(state)]))]));
    engineRef.current?.setOperationalRuntime?.(operationalRuntime);
    engineRef.current?.setBehaviorOverrides(patches);
    engineRef.current?.setBehaviorTargetOverrides(targetPatches);
  }, [behaviorState, operationalRuntime]);

  if (!untrustedProject) {
    return <div className={styles.alert} role="alert">Projeto 3D indisponível neste dashboard.</div>;
  }
  if (!project || !validateSceneProject(project)) {
    return <div className={styles.alert} role="alert">Projeto 3D inválido ou incompatível. Abra o dashboard no Aperam Visualization para revisar o documento.</div>;
  }
  if (!scene) {
    return <div className={styles.alert} role="alert">A cena ativa não existe no projeto salvo.</div>;
  }

  const currentView = scene.cameraViews?.find((view) => view.id === selectedCameraViewId) ?? scene.cameraViews?.[0];
  const setView = (id: string) => {
    const view = scene.cameraViews?.find((item) => item.id === id);
    if (view) {setSelectedCameraViewId(id); engineRef.current?.restoreCameraView(view);}
  };
  const toggleFullscreen = async () => {
    const root = hostRef.current?.closest<HTMLElement>('[data-testid="operational-3d-root"]');
    if (!root) {return;}
    try {
      if (window.document.fullscreenElement === root) {await window.document.exitFullscreen();}
      else {await root.requestFullscreen();}
    } catch {setEngineError('O navegador não permitiu abrir a tela cheia.');}
  };
  const appUrl = new URLSearchParams({ dashboardUid, module: 'vision3d' });

  return <section data-testid="operational-3d-root" data-readonly="true" className={cx(styles.root, dark ? visualizationThemeDark : visualizationThemeLight)}>
    <div className={styles.toolbar} role="toolbar" aria-label="Controles de visualização 3D">
      {project.scenes.length > 1 && <label>Cena{' '}
        <select aria-label="Cena do projeto" value={scene.id} onChange={(event) => setSceneId(event.currentTarget.value)}>
          {project.scenes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      <button type="button" onClick={() => engineRef.current?.frameScene()}>Enquadrar</button>
      {scene.cameraViews?.length ? <label>Ponto de vista{' '}
        <select aria-label="Ponto de vista salvo" value={currentView?.id ?? ''} onChange={(event) => setView(event.currentTarget.value)}>
          {scene.cameraViews.map((view: SceneCameraView) => <option key={view.id} value={view.id}>{view.name}</option>)}
        </select>
      </label> : null}
      <button type="button" aria-pressed={fullscreen} onClick={() => void toggleFullscreen()}>Tela cheia</button>
      {!kiosk && <a href={`${PLUGIN_BASE_URL}?${appUrl.toString()}`}>Abrir no Aperam Visualization</a>}
    </div>
    <div ref={hostRef} className={styles.canvas} data-testid="operational-3d-canvas" />
    {scene.objects.length === 0 && !(scene.pipes?.length) && <div className={styles.status} role="status">Projeto válido, sem equipamentos nesta cena.</div>}
    {(engineError || dataError) && <div className={styles.status} role="status">{engineError || dataError}</div>}
    {selected && <div className={styles.info} role="status" aria-label="Informações do equipamento"><strong>{selected.name}</strong><div>{selected.type}</div>
      {selected.bindings.slice(0, 4).map((binding) => <div key={`${binding.field}-${binding.property}`}>{binding.property}: {samples[binding.field]?.value === undefined ? 'Sem amostra' : String(samples[binding.field]?.value)} · qualidade {samples[binding.field]?.quality ?? 'desconhecida'}</div>)}
      {selected.operationalProperties?.map((property) => {const runtime = operationalRuntime[operationalPropertyRuntimeKey(selected.id, property.id)]; const value = runtime?.value ?? property.initialValue; const display = typeof value === 'object' ? `X ${value.x}, Y ${value.y}, Z ${value.z}` : String(value); return <div key={property.id}>{property.name}: {display}{runtime?.unit || property.unit ? ` ${runtime?.unit ?? property.unit}` : ''} · {runtime ? operationalPropertyStatusLabel(runtime.status) : property.origin === 'simulation' || dataMode === 'simulation' ? 'Simulado' : 'Aguardando dados'} · qualidade {runtime?.quality ?? 'desconhecida'} · {runtime?.timestamp ?? 'sem timestamp'}</div>;})}
    </div>}
  </section>;
}
