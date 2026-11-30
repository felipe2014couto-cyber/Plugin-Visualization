import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EngineMetrics, SceneEngine, TransformMode } from '../engine/SceneEngine';
import { createDefaultScene, createEmptyScene, createSceneObject, type EquipmentType, type SceneBinding, type SceneBindingProperty, type SceneDocument, type SceneObjectDocument } from '../scene/SceneDocument';
import { deserializeScene, serializeScene } from '../scene/SceneSerializer';
import { createMockSamples } from '../data/MockDataProvider';
import { PiPointSearch } from '../../pi/PiPointSearch';
import { createPiPointBinding } from '../../pi/piPointBinding';
import type { PiPointSearchResult } from '../../pi/piDataSource';
import { DataSubscriptionManager } from '../data/DataSubscriptionManager';
import { valueToDisplayText } from '../data/DataNormalizer';

const STORAGE_KEY = 'pims-vision-3d-scene-v1';
const equipmentLabels: Record<EquipmentType, string> = {
  motor: 'Motor', coil: 'Bobina', roller: 'Rolo', conveyor: 'Mesa', furnace: 'Forno', sheet: 'Chapa',
};
const bindingPropertiesByType: Record<EquipmentType, SceneBindingProperty[]> = {
  motor: ['rotationSpeed', 'temperature', 'alarm', 'operatingState', 'label', 'position.x', 'position.y', 'position.z', 'rotation.x', 'rotation.y', 'rotation.z', 'scale.x', 'scale.y', 'scale.z', 'visible', 'color', 'opacity', 'material.emissiveIntensity'],
  coil: ['rotationSpeed', 'alarm', 'operatingState', 'label', 'position.x', 'position.y', 'position.z', 'rotation.x', 'rotation.y', 'rotation.z', 'scale.x', 'scale.y', 'scale.z', 'visible', 'color', 'opacity', 'material.emissiveIntensity'],
  roller: ['rotationSpeed', 'lineSpeed', 'alarm', 'operatingState', 'label', 'position.x', 'position.y', 'position.z', 'rotation.x', 'rotation.y', 'rotation.z', 'scale.x', 'scale.y', 'scale.z', 'visible', 'color', 'opacity', 'material.emissiveIntensity'],
  conveyor: ['lineSpeed', 'alarm', 'operatingState', 'label', 'position.x', 'position.y', 'position.z', 'rotation.x', 'rotation.y', 'rotation.z', 'scale.x', 'scale.y', 'scale.z', 'visible', 'color', 'opacity', 'material.emissiveIntensity'],
  furnace: ['temperature', 'alarm', 'operatingState', 'label', 'position.x', 'position.y', 'position.z', 'rotation.x', 'rotation.y', 'rotation.z', 'scale.x', 'scale.y', 'scale.z', 'visible', 'color', 'opacity', 'material.emissiveIntensity'],
  sheet: ['lineSpeed', 'temperature', 'alarm', 'operatingState', 'label', 'position.x', 'position.y', 'position.z', 'rotation.x', 'rotation.y', 'rotation.z', 'scale.x', 'scale.y', 'scale.z', 'visible', 'color', 'opacity', 'material.emissiveIntensity'],
};

interface Props {
  theme: 'dark' | 'light';
}

const initialScene = (): SceneDocument => {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    return saved ? deserializeScene(saved) : createDefaultScene();
  } catch {
    return createDefaultScene();
  }
};

export function Vision3DEditor({ theme }: Props) {
  const dark = theme !== 'light';
  const canvasRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<SceneEngine>();
  const importRef = useRef<HTMLInputElement>(null);
  const [scene, setScene] = useState<SceneDocument>(initialScene);
  const [selectedId, setSelectedId] = useState<string>();
  const [metrics, setMetrics] = useState<EngineMetrics>({ fps: 0, objectCount: 0, drawCalls: 0 });
  const [simulation, setSimulation] = useState({ playing: true, speed: 1, temperature: 840, failed: false });
  const dataMode = scene.dataMode ?? 'simulation';
  const [onlineSamples, setOnlineSamples] = useState<Record<string, ReturnType<typeof createMockSamples>[string]>>({});
  const [dataError, setDataError] = useState('');
  const [bindingProperty, setBindingProperty] = useState<SceneBindingProperty>('rotationSpeed');
  const [bindingOperation, setBindingOperation] = useState<NonNullable<SceneBinding['operation']>>('linear');
  const [bindingFactor, setBindingFactor] = useState(1);
  const [bindingOffset, setBindingOffset] = useState(0);
  const [bindingMinimum, setBindingMinimum] = useState('');
  const [bindingMaximum, setBindingMaximum] = useState('');
  const [bindingOnInvalid, setBindingOnInvalid] = useState<SceneBinding['onInvalid']>('hold');
  const [historicalAt, setHistoricalAt] = useState(() => new Date(scene.historicalAt ?? Date.now()).toISOString().slice(0, 16));
  const subscriptionRef = useRef(new DataSubscriptionManager());
  const [bindingField, setBindingField] = useState('lineSpeed');
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<TransformMode>('translate');
  const [editMode, setEditMode] = useState(true);
  const [compact, setCompact] = useState(() => window.innerWidth < 900);
  const [showLibraryPanel, setShowLibraryPanel] = useState(false);
  const [showInspectorPanel, setShowInspectorPanel] = useState(false);
  const selected = scene.objects.find((object) => object.id === selectedId);
  const samples = useMemo(() => createMockSamples({ timeSeconds: Date.now() / 1000, lineSpeed: simulation.speed * 42, temperature: simulation.temperature, failed: simulation.failed }), [simulation]);
  const sceneBindings = useMemo(() => scene.objects.flatMap((object) => object.bindings), [scene.objects]);
  const bindingSignature = useMemo(() => JSON.stringify(sceneBindings), [sceneBindings]);
  const objectSignature = useMemo(() => scene.objects.map((object) => object.id).join('|'), [scene.objects]);
  const displayedSamples = dataMode === 'simulation' ? Object.values(samples) : Object.values(onlineSamples);
  const validSampleCount = displayedSamples.filter((sample) => sample.updateState === 'current' && sample.quality === 'good').length;
  const unknownQualityCount = displayedSamples.filter((sample) => sample.updateState === 'current' && sample.quality === 'unknown').length;
  const invalidSampleCount = displayedSamples.filter((sample) => sample.updateState === 'error' || sample.updateState === 'no-data' || sample.quality === 'bad').length;
  const staleSampleCount = displayedSamples.filter((sample) => sample.updateState === 'stale').length;
  const lastSampleUpdate = displayedSamples.map((sample) => sample.queriedAt).filter((value): value is string => Boolean(value)).sort().slice(-1)[0];

  useEffect(() => {
    subscriptionRef.current.stop();
    setDataError('');
    if (dataMode === 'simulation') {
      setOnlineSamples({});
      return undefined;
    }
    const bindings = JSON.parse(bindingSignature) as SceneBinding[];
    if (!bindings.some((binding) => binding.source)) {
      setOnlineSamples({});
      setDataError('Nenhuma tag vinculada. Pesquise e vincule uma tag no inspetor.');
      return undefined;
    }
    const historical = Date.parse(historicalAt);
    return subscriptionRef.current.subscribe(bindings, dataMode, scene.pollingIntervalMs ?? 10_000,
      (next) => { setDataError(''); setOnlineSamples((current) => ({ ...current, ...next })); },
      (error) => { setDataError(error.message || 'Falha ao consultar o Data Source.'); setOnlineSamples({}); },
      dataMode === 'historical' ? { at: Number.isFinite(historical) ? historical : Date.now() } : undefined);
  }, [bindingSignature, dataMode, historicalAt, scene.pollingIntervalMs]);

  useEffect(() => {
    if (scene.showLabels === false) {return undefined;}
    let frameId = 0;
    let lastUpdate = 0;
    const updateOverlayPositions = (time: number) => {
      if (time - lastUpdate >= 100) {
        const root = shellRef.current;
        const viewport = canvasRef.current;
        if (root && viewport) {
          const placed: Array<{ left: number; top: number; right: number; bottom: number }> = [];
          root.querySelectorAll<HTMLElement>('[data-vision3d-label]').forEach((label) => {
            const id = label.dataset.vision3dLabel;
            const projected = id ? engineRef.current?.getOverlayPosition(id) : undefined;
            if (!projected?.visible) {label.style.display = 'none'; return;}
            label.style.display = 'block';
            const width = label.offsetWidth;
            const height = label.offsetHeight;
            const shifts = [{ x: 0, y: 0 }];
            for (let ring = 1; ring <= 5; ring += 1) {
              shifts.push({ x: ring * (width + 8), y: 0 }, { x: -ring * (width + 8), y: 0 });
              shifts.push({ x: 0, y: -ring * (height + 5) }, { x: 0, y: ring * (height + 5) });
              shifts.push({ x: ring * (width / 2 + 4), y: -ring * (height + 5) }, { x: -ring * (width / 2 + 4), y: -ring * (height + 5) });
            }
            const position = shifts.map((shift) => ({ x: projected.x + shift.x, y: projected.y + shift.y }))
              .find((candidate) => {
                const rect = { left: candidate.x - width / 2, top: candidate.y - height, right: candidate.x + width / 2, bottom: candidate.y };
                return rect.left >= 2 && rect.top >= 2 && rect.right <= viewport.clientWidth - 2 && rect.bottom <= viewport.clientHeight - 2
                  && placed.every((previous) => rect.right <= previous.left || rect.left >= previous.right || rect.bottom <= previous.top || rect.top >= previous.bottom);
              });
            if (!position) {label.style.display = 'none'; return;}
            const rect = { left: position.x - width / 2, top: position.y - height, right: position.x + width / 2, bottom: position.y };
            placed.push(rect);
            label.style.left = `${position.x}px`;
            label.style.top = `${position.y}px`;
          });
        }
        lastUpdate = time;
      }
      frameId = requestAnimationFrame(updateOverlayPositions);
    };
    frameId = requestAnimationFrame(updateOverlayPositions);
    return () => cancelAnimationFrame(frameId);
  }, [objectSignature, scene.showLabels]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) {return undefined;}
    const observer = new ResizeObserver(() => setCompact(shell.clientWidth < 900));
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const patchSceneObject = useCallback((id: string, patch: Partial<SceneObjectDocument>) => {
    setScene((current) => {
      const next = { ...current, objects: current.objects.map((object) => object.id === id ? { ...object, ...patch } : object) };
      const updated = next.objects.find((object) => object.id === id);
      if (updated) {engineRef.current?.update(updated);}
      return next;
    });
  }, []);

  useEffect(() => {
    let disposed = false;
    const container = canvasRef.current;
    if (!container) {return undefined;}
    void import('../engine/SceneEngine').then(({ SceneEngine: Engine }) => {
      if (disposed || !canvasRef.current) {return;}
      try {
        const engine = Engine.create(canvasRef.current, scene, {
          onSelect: setSelectedId,
          onTransform: (id, position, rotation, scale) => {
            setScene((current) => ({
              ...current,
              objects: current.objects.map((object) => object.id === id ? { ...object, position, rotation, scale } : object),
            }));
          },
          onMetrics: setMetrics,
          onCamera: (position, target) => setScene((current) => ({ ...current, camera: { ...current.camera, position, target } })),
        });
        engineRef.current = engine;
        engine.setTransformMode(mode);
        engine.setEditMode(editMode);
        engine.setSimulation(dataMode === 'simulation' ? simulation.speed : 0, dataMode === 'simulation' ? simulation.temperature : undefined, dataMode === 'historical' ? false : dataMode === 'online' || simulation.playing, dataMode === 'simulation' ? samples : onlineSamples);
      } catch {
        setMessage('WebGL indisponível neste navegador ou dispositivo.');
      }
    }).catch(() => setMessage('Não foi possível carregar o motor 3D.'));
    return () => {
      disposed = true;
      engineRef.current?.dispose();
      engineRef.current = undefined;
    };
    // Scene is deliberately the initial document; later edits are applied through engine methods.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { engineRef.current?.setTransformMode(mode); }, [mode]);
  useEffect(() => { engineRef.current?.setEditMode(editMode); }, [editMode]);
  useEffect(() => { engineRef.current?.setSimulation(dataMode === 'simulation' ? simulation.speed : 0, dataMode === 'simulation' ? simulation.temperature : undefined, dataMode === 'historical' ? false : dataMode === 'online' || simulation.playing, dataMode === 'simulation' ? samples : onlineSamples); }, [simulation, samples, dataMode, onlineSamples]);

  const addEquipment = (type: EquipmentType) => {
    const nextObject = createSceneObject(type, scene.objects.filter((object) => object.type === type).length + 1);
    const nextScene = { ...scene, objects: [...scene.objects, nextObject] };
    setScene(nextScene);
    engineRef.current?.add(nextObject);
    setSelectedId(nextObject.id);
    engineRef.current?.select(nextObject.id);
  };

  const updateSelected = (patch: Partial<SceneObjectDocument>) => {
    if (selected) {patchSceneObject(selected.id, patch);}
  };

  const duplicateSelected = () => {
    if (!selected) {return;}
    const copy = { ...selected, id: `${selected.type}-${Date.now().toString(36)}`, name: `${selected.name} cópia`, position: { ...selected.position, x: selected.position.x + 0.7 } };
    setScene((current) => ({ ...current, objects: [...current.objects, copy] }));
    engineRef.current?.add(copy);
    engineRef.current?.select(copy.id);
  };

  const deleteSelected = () => {
    if (!selected) {return;}
    engineRef.current?.remove(selected.id);
    setScene((current) => ({ ...current, objects: current.objects.filter((object) => object.id !== selected.id) }));
    setSelectedId(undefined);
  };

  const exportScene = () => {
    const blob = new Blob([serializeScene(scene)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${scene.name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setMessage('Cena exportada em JSON.');
  };

  const importScene = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) {return;}
    try {
      if (file.size > 5_000_000) {throw new Error('O arquivo excede o limite de 5 MB.');}
      const imported = deserializeScene(await file.text());
      setScene(imported);
      setSelectedId(undefined);
      engineRef.current?.setScene(imported);
      setMessage('Cena importada e validada.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível importar a cena.');
    }
  };

  const saveScene = () => {
    try {
      localStorage.setItem(STORAGE_KEY, serializeScene(scene));
      setMessage('Cena salva neste navegador.');
    } catch {
      setMessage('Não foi possível salvar a cena no armazenamento local.');
    }
  };

  const toggleSimulation = () => setSimulation((current) => ({ ...current, playing: !current.playing }));
  const resetSimulation = () => setSimulation({ playing: true, speed: 1, temperature: 840, failed: false });
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {void document.documentElement.requestFullscreen?.();}
    else {void document.exitFullscreen?.();}
  };

  const toggleProjection = () => {
    const projection = scene.camera.projection === 'perspective' ? 'orthographic' : 'perspective';
    engineRef.current?.setProjection(projection);
    setScene((current) => ({ ...current, camera: { ...current.camera, projection } }));
  };

  const toggleSceneHelper = (helper: 'showGrid' | 'showAxes') => {
    const next = { ...scene, [helper]: !scene[helper] };
    setScene(next);
    engineRef.current?.setHelpers(next.showGrid, next.showAxes);
  };

  const addBinding = () => {
    if (!selected) {return;}
    const property: SceneBinding['property'] = bindingField === 'temperature' ? 'temperature' : bindingField === 'alarm' ? 'alarm' : (selected.type === 'sheet' || selected.type === 'conveyor' ? 'lineSpeed' : 'rotationSpeed');
    const binding: SceneBinding = { property, field: bindingField, factor: property === 'rotationSpeed' ? 0.04 : 1, offset: 0, onInvalid: 'stop' };
    updateSelected({ bindings: [...selected.bindings.filter((item) => item.property !== binding.property), binding] });
  };

  const bindPiPoint = (point: PiPointSearchResult) => {
    if (!selected) {return;}
    const targetProperty = bindingPropertiesByType[selected.type].includes(bindingProperty) ? bindingProperty : bindingPropertiesByType[selected.type][0];
    const identity = createPiPointBinding({ dataSourceUid: point.dataSourceUid, name: point.name, path: point.path, webId: point.webId, pointType: point.pointType });
    if (!identity) { setMessage('A tag selecionada não possui identidade PI válida para consulta.'); return; }
    const pointIdentity = `${identity.dataSourceUid}\u0000${identity.serverPath}\u0000${identity.pointName}`;
    const field = `pi-${Array.from(pointIdentity).reduce((hash, character) => Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0, 2166136261).toString(36)}`;
    const binding: SceneBinding = {
      property: targetProperty, field, factor: bindingFactor, offset: bindingOffset, onInvalid: bindingOnInvalid, operation: bindingOperation, staleAfterMs: 60_000,
      ...(bindingMinimum !== '' && Number.isFinite(Number(bindingMinimum)) ? { minimum: Number(bindingMinimum) } : {}),
      ...(bindingMaximum !== '' && Number.isFinite(Number(bindingMaximum)) ? { maximum: Number(bindingMaximum) } : {}),
      source: { ...identity, ...(point.engineeringUnit ? { engineeringUnit: point.engineeringUnit } : {}), ...(point.description ? { description: point.description } : {}) },
    };
    updateSelected({ bindings: [...selected.bindings.filter((item) => item.property !== binding.property), binding] });
    setDataError('');
    setMessage(`Tag ${point.name} vinculada a ${binding.property}.`);
  };

  const removeBinding = (binding: SceneBinding) => {
    if (!selected) {return;}
    updateSelected({ bindings: selected.bindings.filter((item) => item !== binding) });
  };

  const setDataMode = (nextMode: 'simulation' | 'online' | 'historical') => {
    setScene((current) => ({ ...current, dataMode: nextMode }));
    if (nextMode === 'simulation') {setDataError('');}
  };

  useEffect(() => {
    if (!simulation.playing) {return undefined;}
    const timer = window.setInterval(() => {
      setSimulation((current) => current.failed ? current : { ...current, temperature: 840 + Math.sin(Date.now() / 4500) * 18 });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [simulation.playing, simulation.failed]);

  const ui = {
    shell: { display: 'flex', flexDirection: 'column' as const, width: '100%', height: '100%', minHeight: 0, color: dark ? '#dce5ec' : '#1d2b36', background: dark ? '#111a22' : '#f2f5f7', fontFamily: 'Inter, system-ui, sans-serif', fontSize: 12 },
    toolbar: { display: 'flex', alignItems: 'center', gap: 7, minHeight: 48, padding: '0 12px', borderBottom: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#192630' : '#ffffff', flexWrap: 'wrap' as const },
    button: { border: `1px solid ${dark ? '#3b5363' : '#bdcbd4'}`, borderRadius: 5, padding: '6px 9px', background: dark ? '#223543' : '#fff', color: 'inherit', cursor: 'pointer' },
    body: { position: 'relative' as const, display: 'grid', gridTemplateColumns: compact ? 'minmax(0, 1fr)' : editMode ? '188px minmax(0, 1fr) 270px' : '0 minmax(0, 1fr) 0', flex: 1, minHeight: 0 },
    panel: { minWidth: 0, overflow: 'auto' as const, padding: 12, borderRight: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#17232c' : '#fff' },
    rightPanel: { minWidth: 0, overflow: 'auto' as const, padding: 12, borderLeft: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#17232c' : '#fff' },
    canvas: { position: 'relative' as const, minWidth: 0, minHeight: 0, overflow: 'hidden', background: '#101a23' },
    title: { margin: '2px 0 10px', color: dark ? '#e6edf2' : '#243541', fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' as const },
    rowButton: { display: 'flex', alignItems: 'center', width: '100%', gap: 7, margin: '3px 0', padding: '7px 8px', border: '1px solid transparent', borderRadius: 5, color: 'inherit', background: 'transparent', textAlign: 'left' as const, cursor: 'pointer' },
    input: { width: '100%', minWidth: 0, boxSizing: 'border-box' as const, padding: '6px 7px', border: `1px solid ${dark ? '#405462' : '#bdcbd4'}`, borderRadius: 4, color: 'inherit', background: dark ? '#101a22' : '#fff' },
    field: { display: 'grid', gap: 5, marginBottom: 10, color: dark ? '#9cadb9' : '#5e707c', fontSize: 11 },
    status: { minHeight: 30, padding: '7px 12px', borderTop: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, color: dark ? '#95a7b5' : '#61737f', background: dark ? '#17232c' : '#fff' },
  };

  return (
      <div ref={shellRef} style={ui.shell} data-testid="vision3d-editor">
      <div style={ui.toolbar}>
        <strong style={{ marginRight: 8, color: dark ? '#e4edf3' : '#293c48', fontSize: 14 }}>Visão 3D</strong>
        <input aria-label="Nome da cena" style={{ ...ui.input, width: 190 }} maxLength={120} value={scene.name} onChange={(event) => setScene((current) => ({ ...current, name: event.currentTarget.value }))} />
        <button type="button" style={{ ...ui.button, color: editMode ? '#cde6f5' : '#a4e2bc' }} aria-pressed={!editMode} onClick={() => setEditMode((current) => !current)}>{editMode ? 'Modo edição' : 'Modo visualização'}</button>
        {(['simulation', 'online', 'historical'] as const).map((nextMode) => <button key={nextMode} type="button" style={{ ...ui.button, borderColor: dataMode === nextMode ? '#67a8ca' : undefined }} aria-pressed={dataMode === nextMode} onClick={() => setDataMode(nextMode)}>{nextMode === 'simulation' ? 'Simulação' : nextMode === 'online' ? 'Online' : 'Histórico'}</button>)}
        {dataMode === 'online' && <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>Atualização <select aria-label="Frequência de atualização" style={ui.input} value={scene.pollingIntervalMs ?? 10_000} onChange={(event) => setScene((current) => ({ ...current, pollingIntervalMs: Number(event.currentTarget.value) }))}><option value={5000}>5 s</option><option value={10000}>10 s</option><option value={30000}>30 s</option><option value={60000}>60 s</option></select></label>}
        {dataMode === 'historical' && <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>Instante <input aria-label="Instante histórico" type="datetime-local" style={ui.input} value={historicalAt} onChange={(event) => { setHistoricalAt(event.currentTarget.value); setScene((current) => ({ ...current, historicalAt: Date.parse(event.currentTarget.value) })); }} /></label>}
        {compact && editMode && <><button type="button" style={ui.button} aria-expanded={showLibraryPanel} onClick={() => setShowLibraryPanel((current) => !current)}>Biblioteca</button><button type="button" style={ui.button} aria-expanded={showInspectorPanel} onClick={() => setShowInspectorPanel((current) => !current)}>Inspeção</button></>}
        <button type="button" style={ui.button} onClick={() => { const empty = createEmptyScene(); setScene(empty); setSelectedId(undefined); engineRef.current?.setScene(empty); }}>Nova cena</button>
        <button type="button" style={ui.button} onClick={() => importRef.current?.click()}>Importar JSON</button>
        <button type="button" style={ui.button} onClick={exportScene}>Exportar JSON</button>
        <button type="button" style={ui.button} onClick={saveScene}>Salvar local</button>
        <span style={{ flex: 1 }} />
        <button type="button" style={ui.button} onClick={() => engineRef.current?.centerCamera()}>Centralizar câmera</button>
        <button type="button" style={ui.button} onClick={() => engineRef.current?.resetCamera()}>Reset câmera</button>
        <button type="button" style={ui.button} onClick={toggleProjection}>{scene.camera.projection === 'perspective' ? 'Perspectiva' : 'Ortográfica'}</button>
        <button type="button" style={ui.button} aria-pressed={scene.showGrid} onClick={() => toggleSceneHelper('showGrid')}>Grade {scene.showGrid ? 'on' : 'off'}</button>
        <button type="button" style={ui.button} aria-pressed={scene.showAxes} onClick={() => toggleSceneHelper('showAxes')}>Eixos {scene.showAxes ? 'on' : 'off'}</button>
        <button type="button" style={ui.button} aria-pressed={scene.shadowsEnabled} onClick={() => { const shadowsEnabled = !scene.shadowsEnabled; setScene((current) => ({ ...current, shadowsEnabled })); engineRef.current?.setShadows(shadowsEnabled); }}>Sombras {scene.shadowsEnabled ? 'on' : 'off'}</button>
        <button type="button" style={ui.button} aria-pressed={scene.showLabels !== false} onClick={() => setScene((current) => ({ ...current, showLabels: current.showLabels === false }))}>Etiquetas {scene.showLabels === false ? 'off' : 'on'}</button>
        <button type="button" style={ui.button} onClick={toggleFullscreen}>Tela cheia</button>
        <input ref={importRef} type="file" accept="application/json,.json" onChange={importScene} hidden aria-label="Importar cena JSON" />
      </div>
      <div style={ui.body}>
        <aside style={{ ...ui.panel, position: compact ? 'absolute' : 'relative', top: compact ? 0 : undefined, bottom: compact ? 0 : undefined, left: 0, zIndex: 3, width: compact ? 'min(220px, 75vw)' : 188, display: editMode && (!compact || showLibraryPanel) ? 'block' : 'none' }} aria-label="Biblioteca e hierarquia">
          <h2 style={ui.title}>Equipamentos</h2>
          {Object.entries(equipmentLabels).map(([type, label]) => <button key={type} type="button" style={ui.rowButton} onClick={() => addEquipment(type as EquipmentType)}><span aria-hidden="true">＋</span>{label}</button>)}
          <h2 style={{ ...ui.title, marginTop: 20 }}>Hierarquia</h2>
          {scene.objects.map((object) => <button key={object.id} type="button" style={{ ...ui.rowButton, background: object.id === selectedId ? (dark ? '#294457' : '#e7f1f7') : 'transparent', borderColor: object.id === selectedId ? (dark ? '#47718a' : '#a7c4d5') : 'transparent' }} aria-pressed={object.id === selectedId} onClick={() => { setSelectedId(object.id); engineRef.current?.select(object.id); }}>{object.visible ? '◈' : '○'} {object.name}</button>)}
        </aside>
        <section style={ui.canvas} aria-label="Viewport 3D">
          <div ref={canvasRef} style={{ position: 'absolute', inset: 0 }} />
          <div aria-label="Etiquetas dos equipamentos" style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
            {scene.showLabels !== false && scene.objects.map((object) => <div key={object.id} data-vision3d-label={object.id} style={{ display: 'none', position: 'absolute', maxWidth: 190, transform: 'translate(-50%, -100%)', padding: '5px 7px', border: '1px solid rgba(125,164,190,.6)', borderRadius: 4, color: '#e6edf2', background: 'rgba(16,26,35,.88)', fontSize: 10, lineHeight: 1.35, whiteSpace: 'nowrap' }}><strong>{object.name}</strong>{object.bindings.slice(0, 3).map((binding) => { const sample = (dataMode === 'simulation' ? samples : onlineSamples)[binding.field]; return <div key={`${binding.property}-${binding.field}`} title={`Qualidade ${sample?.quality ?? 'desconhecida'} · Timestamp ${sample?.timestamp ?? 'indisponível'}`}>{binding.source?.pointName ?? binding.field}: {valueToDisplayText(sample, 1)} · Q {sample?.quality ?? 'unknown'}</div>; })}</div>)}
          </div>
          {message && <div role="status" style={{ position: 'absolute', left: 12, bottom: 42, padding: '8px 10px', borderRadius: 5, color: '#fff', background: 'rgba(17,26,34,.9)' }}>{message}</div>}
          <div style={{ position: 'absolute', top: 12, left: 12, pointerEvents: 'none', padding: '6px 9px', borderRadius: 4, border: `1px solid ${dataMode === 'simulation' ? '#cc8d3e' : dataMode === 'online' ? '#5bbf88' : '#779dcc'}`, color: '#ffe0ad', background: 'rgba(25,35,44,.88)', fontWeight: 700, letterSpacing: '.04em' }}>{dataMode === 'simulation' ? 'MODO SIMULAÇÃO — DADOS FICTÍCIOS' : dataMode === 'online' ? 'MODO ONLINE — MONITORAMENTO SOMENTE LEITURA' : `MODO HISTÓRICO — ${new Date(Date.parse(historicalAt) || Date.now()).toLocaleString()}`}</div>
          {dataError && <div role="status" style={{ position: 'absolute', left: 12, top: 52, maxWidth: 420, padding: '8px 10px', borderRadius: 5, color: '#ffd5cf', background: 'rgba(85,32,28,.92)' }}>{dataError}</div>}
          {editMode && <div style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', gap: 5, padding: 5, borderRadius: 5, background: 'rgba(15,24,32,.82)' }}>
            {(['translate', 'rotate', 'scale'] as TransformMode[]).map((transformMode) => <button key={transformMode} type="button" aria-pressed={mode === transformMode} style={{ ...ui.button, padding: '5px 8px', color: mode === transformMode ? '#fff' : '#c4d0d8', background: mode === transformMode ? '#315a73' : 'transparent' }} onClick={() => setMode(transformMode)}>{transformMode === 'translate' ? 'Mover' : transformMode === 'rotate' ? 'Rotacionar' : 'Escalar'}</button>)}
          </div>}
        </section>
        <aside style={{ ...ui.rightPanel, position: compact ? 'absolute' : 'relative', top: compact ? 0 : undefined, bottom: compact ? 0 : undefined, right: 0, zIndex: 3, width: compact ? 'min(280px, 78vw)' : 270, display: (editMode || selected) && (!compact || showInspectorPanel || !editMode) ? 'block' : 'none' }} aria-label="Propriedades e simulação">
          <h2 style={ui.title}>Inspeção</h2>
          {selected ? <>
            <label style={ui.field}>Nome<input style={ui.input} value={selected.name} maxLength={120} onChange={(event) => updateSelected({ name: event.currentTarget.value })} /></label>
            <label style={ui.field}>Material e cor<input type="color" style={{ ...ui.input, height: 34, padding: 2 }} value={selected.color} onChange={(event) => updateSelected({ color: event.currentTarget.value })} /></label>
            {(['position', 'rotation', 'scale'] as const).map((property) => <fieldset key={property} style={{ margin: '10px 0', padding: '8px 7px', border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 5 }}><legend style={{ color: dark ? '#aebdca' : '#586a75' }}>{property === 'position' ? 'Posição XYZ' : property === 'rotation' ? 'Rotação XYZ' : 'Escala XYZ'}</legend><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>{(['x', 'y', 'z'] as const).map((axis) => <label key={axis} style={ui.field}>{axis.toUpperCase()}<input style={ui.input} type="number" step={property === 'rotation' ? 0.1 : 0.1} value={Number(selected[property][axis].toFixed(3))} onChange={(event) => updateSelected({ [property]: { ...selected[property], [axis]: Number(event.currentTarget.value) } } as Partial<SceneObjectDocument>)} /></label>)}</div></fieldset>)}
            <div style={{ display: 'flex', gap: 6 }}><button type="button" style={ui.button} onClick={duplicateSelected}>Duplicar</button><button type="button" style={{ ...ui.button, color: '#ff9e94' }} onClick={deleteSelected}>Excluir</button></div>
            <h3 style={{ ...ui.title, marginTop: 18 }}>Vínculos de animação</h3>
            {selected.bindings.map((binding) => <div key={`${binding.property}-${binding.field}`} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6, alignItems: 'center', marginBottom: 6, color: dark ? '#aebdca' : '#586a75' }}><span>{binding.property} ← {binding.source?.pointName ?? binding.field}{binding.source?.engineeringUnit ? ` · ${binding.source.engineeringUnit}` : ''}<small style={{ display: 'block' }}>{onlineSamples[binding.field] ? `${String(onlineSamples[binding.field].value ?? 'Sem dados')} · qualidade ${onlineSamples[binding.field].quality} · ${onlineSamples[binding.field].timestamp ?? 'sem timestamp'}` : dataMode === 'simulation' ? 'Fonte simulada local' : 'Aguardando amostra'}</small></span><button type="button" aria-label={`Remover vínculo ${binding.property}`} style={ui.button} onClick={() => removeBinding(binding)}>Remover</button></div>)}
            <h4 style={{ margin: '12px 0 6px' }}>Vinculação de dados</h4>
            <label style={ui.field}>Propriedade de destino<select aria-label="Propriedade de destino" style={ui.input} value={bindingPropertiesByType[selected.type].includes(bindingProperty) ? bindingProperty : bindingPropertiesByType[selected.type][0]} onChange={(event) => setBindingProperty(event.currentTarget.value as SceneBindingProperty)}>{bindingPropertiesByType[selected.type].map((property) => <option key={property} value={property}>{property}</option>)}</select></label>
            <label style={ui.field}>Transformação<select aria-label="Transformação" style={ui.input} value={bindingOperation} onChange={(event) => setBindingOperation(event.currentTarget.value as NonNullable<SceneBinding['operation']>)}><option value="linear">Fator e offset</option><option value="direct">Valor direto</option><option value="multiply">Multiplicar</option><option value="divide">Dividir</option><option value="clamp">Limitar faixa</option></select></label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}><label style={ui.field}>Fator<input aria-label="Fator de conversão" type="number" style={ui.input} value={bindingFactor} onChange={(event) => setBindingFactor(Number(event.currentTarget.value))} /></label><label style={ui.field}>Offset<input aria-label="Offset de conversão" type="number" style={ui.input} value={bindingOffset} onChange={(event) => setBindingOffset(Number(event.currentTarget.value))} /></label><label style={ui.field}>Mínimo<input aria-label="Mínimo visual" type="number" style={ui.input} value={bindingMinimum} onChange={(event) => setBindingMinimum(event.currentTarget.value)} /></label><label style={ui.field}>Máximo<input aria-label="Máximo visual" type="number" style={ui.input} value={bindingMaximum} onChange={(event) => setBindingMaximum(event.currentTarget.value)} /></label></div>
            <label style={ui.field}>Dado inválido<select aria-label="Comportamento para dado inválido" style={ui.input} value={bindingOnInvalid} onChange={(event) => setBindingOnInvalid(event.currentTarget.value as SceneBinding['onInvalid'])}><option value="hold">Manter último valor</option><option value="stop">Parar animação</option></select></label>
            <div style={{ fontSize: 10, marginBottom: 6, color: dark ? '#9cadb9' : '#5e707c' }}>Data Source: PI padrão configurado no Grafana; consulta usa a sessão e permissões existentes.</div>
            <PiPointSearch enabled onSelect={bindPiPoint} />
            {dataMode === 'simulation' && <><label style={ui.field}>Dado simulado<select style={ui.input} value={bindingField} onChange={(event) => setBindingField(event.currentTarget.value)}><option value="lineSpeed">Velocidade da linha</option><option value="temperature">Temperatura</option><option value="alarm">Estado de alarme</option></select></label><button type="button" style={ui.button} onClick={addBinding}>Adicionar vínculo simulado</button></>}
          </> : <p style={{ color: dark ? '#8fa1ae' : '#70828e' }}>Selecione um equipamento no cenário ou na hierarquia.</p>}
          {dataMode === 'simulation' && <><h2 style={{ ...ui.title, marginTop: 22 }}>Dados da demonstração</h2>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '7px 12px', marginBottom: 12 }}><span>Velocidade de linha</span><strong>{Number(samples.lineSpeed.value).toFixed(1)} m/min</strong><span>Temperatura do forno</span><strong>{Number(samples.temperature.value).toFixed(0)} °C</strong><span>Estado</span><strong style={{ color: simulation.failed ? '#ff7777' : '#75d49a' }}>{simulation.failed ? 'ALARME' : 'NORMAL'}</strong><span>Qualidade</span><strong>Desconhecida</strong></div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}><button type="button" style={ui.button} onClick={toggleSimulation}>{simulation.playing ? 'Pausar' : 'Iniciar'}</button><button type="button" style={ui.button} onClick={resetSimulation}>Reiniciar</button></div>
          <label style={ui.field}>Velocidade da linha: {simulation.speed.toFixed(1)}×<input aria-label="Velocidade da linha" type="range" min="0.2" max="2" step="0.1" value={simulation.speed} onChange={(event) => setSimulation((current) => ({ ...current, speed: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Temperatura: {simulation.temperature.toFixed(0)} °C<input aria-label="Temperatura do forno" type="range" min="650" max="1050" step="10" value={simulation.temperature} onChange={(event) => setSimulation((current) => ({ ...current, temperature: Number(event.currentTarget.value) }))} /></label>
          <div style={{ display: 'flex', gap: 6 }}><button type="button" style={ui.button} onClick={() => setSimulation((current) => ({ ...current, failed: true }))}>Simular falha</button><button type="button" style={ui.button} onClick={() => setSimulation((current) => ({ ...current, failed: false }))}>Normalizar</button></div></>}
        </aside>
      </div>
      <footer style={ui.status}><span>Objetos: {metrics.objectCount}</span><span style={{ marginLeft: 12 }}>Bindings: {sceneBindings.length}</span><span style={{ marginLeft: 12 }}>Tags únicas: {new Set(sceneBindings.filter((binding) => binding.source).map((binding) => `${binding.source?.dataSourceUid}/${binding.source?.serverPath}/${binding.source?.pointName}`)).size}</span><span style={{ marginLeft: 12 }}>Válidos: {validSampleCount}</span><span style={{ marginLeft: 12 }}>Qualidade desconhecida: {unknownQualityCount}</span><span style={{ marginLeft: 12 }}>Inválidos: {invalidSampleCount}</span><span style={{ marginLeft: 12 }}>Desatualizados: {staleSampleCount}</span><span style={{ marginLeft: 12 }}>Origem: {dataMode === 'simulation' ? 'fictícia' : 'PI/Grafana'}</span><span style={{ marginLeft: 12 }}>Atualização: {lastSampleUpdate ? new Date(lastSampleUpdate).toLocaleTimeString() : '—'}</span><span style={{ marginLeft: 12 }}>FPS: {metrics.fps}</span><span style={{ marginLeft: 12 }}>Draw calls: {metrics.drawCalls}</span><span style={{ marginLeft: 12 }}>{dataError || message || 'Editor visual • Three.js/WebGL'}</span></footer>
    </div>
  );
}
