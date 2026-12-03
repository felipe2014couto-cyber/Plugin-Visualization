import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EngineMetrics, SceneEngine, TransformMode } from '../engine/SceneEngine';
import type { GraphicsQualityProfile } from '../engine/GraphicsQuality';
import { SceneHistory } from '../scene/SceneHistory';
import { descendantObjectIds, duplicateSceneObjects, groupObjects, isObjectLocked, moveObjectsToLayer, normalizeSceneStructure, setGroupState, setLayerState, toggleObjectSelection, ungroupScene } from '../scene/SceneStructure';
import { createDefaultScene, createEmptyScene, createSceneObject, type EquipmentType, type SceneBinding, type SceneBindingProperty, type SceneConnection, type SceneDocument, type SceneObjectDocument } from '../scene/SceneDocument';
import { deserializeScene, serializeScene, validateSceneDocument } from '../scene/SceneSerializer';
import { createMockSceneSamples } from '../data/MockDataProvider';
import { PiPointSearch } from '../../pi/PiPointSearch';
import { createPiPointBinding } from '../../pi/piPointBinding';
import type { PiPointSearchResult } from '../../pi/piDataSource';
import { DataSubscriptionManager } from '../data/DataSubscriptionManager';
import { valueToDisplayText } from '../data/DataNormalizer';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_REGISTRY, filterEquipmentDefinitions, type EquipmentCategory } from '../equipment/EquipmentRegistry';
import { createSceneExample, SCENE_EXAMPLES, type SceneExampleId } from '../scene/SceneExamples';
import { evaluatePortCompatibility } from '../equipment/ConnectionRules';
import { EQUIPMENT_MATERIALS } from '../equipment/MaterialLibrary';
import { calculatePortAlignment, type PortAlignmentResult } from '../equipment/PortAlignment';

const STORAGE_KEY = 'pims-vision-3d-scene-v1';
const QUALITY_STORAGE_KEY = 'pims-vision-3d-quality-v1';
const initialQuality = (): GraphicsQualityProfile => {
  try {
    const saved = globalThis.localStorage?.getItem(QUALITY_STORAGE_KEY);
    return saved === 'economy' || saved === 'balanced' || saved === 'high' ? saved : 'automatic';
  } catch {return 'automatic';}
};
const definitionFor = (type: EquipmentType) => EQUIPMENT_REGISTRY.get(type)!;

function parseBindingRules(mapText: string, operator: 'none' | NonNullable<SceneBinding['compare']>['operator'], value: string, upper: string): Pick<SceneBinding, 'stateMap' | 'compare'> {
  const parsed: unknown = JSON.parse(mapText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length > 100) {throw new Error('Mapa de estados inválido.');}
  if (!Object.values(parsed).every((item) => ['string','number','boolean'].includes(typeof item) && (typeof item !== 'number' || Number.isFinite(item)))) {throw new Error('Mapa de estados aceita apenas textos, números finitos e booleanos.');}
  if (operator === 'none') {return { stateMap: parsed as SceneBinding['stateMap'] };}
  const numericValue = Number(value);
  const numericUpper = Number(upper);
  if (!Number.isFinite(numericValue) || (operator === 'between' && (!Number.isFinite(numericUpper) || numericUpper < numericValue))) {throw new Error('Valores de comparação inválidos.');}
  return { stateMap: parsed as SceneBinding['stateMap'], compare: { operator, value: numericValue, ...(operator === 'between' ? { upper: numericUpper } : {}) } };
}

function EquipmentThumbnail({ type, color }: { type: EquipmentType; color: string }) {
  const stroke = '#d4e0e6';
  const outline = { fill: color, stroke, strokeWidth: 1.6 };
  const shape = (() => {
    if (['pump'].includes(definitionFor(type).geometry)) {return <><circle cx="24" cy="22" r="11" {...outline} /><rect x="10" y="35" width="28" height="4" rx="1" {...outline} /><path d="M24 10V3h14v10M33 22h9" fill="none" stroke={stroke} strokeWidth="3" /></>;}
    if (definitionFor(type).geometry === 'valve') {return <><path d="M4 24h13m14 0h13" stroke={stroke} strokeWidth="4" /><circle cx="24" cy="24" r="9" {...outline} /><path d="M24 14V5m-6 0h12" stroke={stroke} strokeWidth="2" /></>;}
    if (definitionFor(type).geometry === 'pipe') {return <><path d={type === 'elbow90' ? 'M11 39V21a10 10 0 0 1 10-10h12' : type === 'tee' ? 'M24 42V7M7 24h34' : 'M5 24h38'} fill="none" stroke={color} strokeWidth="11" /><path d={type === 'elbow90' ? 'M11 39V21a10 10 0 0 1 10-10h12' : type === 'tee' ? 'M24 42V7M7 24h34' : 'M5 24h38'} fill="none" stroke={stroke} strokeWidth="1.5" /></>;}
    if (definitionFor(type).geometry === 'tank') {return <><path d="M13 10q11-9 22 0v28q-11 9-22 0z" {...outline} /><path d="M14 29h20v9q-10 7-20 0z" fill="#3c9fbe" opacity=".8" /><path d="M10 41h28" stroke={stroke} strokeWidth="3" /></>;}
    if (definitionFor(type).geometry === 'fan') {return <><circle cx="24" cy="24" r="17" fill="none" stroke={stroke} strokeWidth="2" /><circle cx="24" cy="24" r="4" {...outline} /><path d="M24 20q-1-12 5-11 5 2-2 12M28 24q12-1 11 5-2 5-12-2M24 28q1 12-5 11-5-2 2-12M20 24q-12 1-11-5 2-5 12 2" {...outline} /></>;}
    if (definitionFor(type).geometry === 'crane') {return <><path d="M5 12h38M10 12v28m28-28v28" stroke={color} strokeWidth="6" /><path d="M24 13v18l5 4" fill="none" stroke={stroke} strokeWidth="2" /></>;}
    if (definitionFor(type).geometry === 'signal-tower') {return <><rect x="19" y="5" width="10" height="37" rx="4" fill="#34434d" stroke={stroke} /><circle cx="24" cy="13" r="4" fill="#42b976" /><circle cx="24" cy="23" r="4" fill="#e4bd42" /><circle cx="24" cy="33" r="4" fill="#dd5147" /></>;}
    if (['coil'].includes(definitionFor(type).geometry)) {return <><circle cx="24" cy="24" r="17" fill="none" stroke={stroke} strokeWidth="8" /><circle cx="24" cy="24" r="8" fill="#25333b" stroke={color} strokeWidth="4" /></>;}
    if (definitionFor(type).geometry === 'heat-exchanger') {return <><rect x="6" y="14" width="36" height="20" rx="10" {...outline} /><path d="M14 16v16m7-16v16m7-16v16m7-16v16" stroke={stroke} strokeWidth="2" /></>;}
    if (definitionFor(type).geometry === 'cylinder') {return <><rect x="6" y="16" width="27" height="16" rx="7" {...outline} /><path d="M33 24h13m-2-4 4 4-4 4" stroke={stroke} strokeWidth="3" fill="none" /></>;}
    if (definitionFor(type).geometry === 'conveyor') {return <><path d="M5 15h38v8H5zM9 23v15m30-15v15M9 38h30" {...outline} /><path d="M11 13v-2m8 2v-2m8 2v-2m8 2v-2" stroke={stroke} strokeWidth="3" /></>;}
    return <><rect x="8" y="14" width="32" height="22" rx="3" {...outline} /><path d="M13 31h22m-18-4 6-9 5 8 4-5" fill="none" stroke={stroke} strokeWidth="2" /></>;
  })();
  return <svg aria-label={`Miniatura ${definitionFor(type).label}`} role="img" viewBox="0 0 48 48" width="40" height="40" style={{ flex: '0 0 40px', borderRadius: 4, background: '#243541' }}>{shape}</svg>;
}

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
  const sceneRef = useRef(scene);
  const historyRef = useRef<SceneHistory>();
  const idSequenceRef = useRef(0);
  if (!historyRef.current) {historyRef.current = new SceneHistory(normalizeSceneStructure(scene));}
  const [qualityProfile, setQualityProfile] = useState<GraphicsQualityProfile>(initialQuality);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [copyBindingsOnDuplicate, setCopyBindingsOnDuplicate] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const [metrics, setMetrics] = useState<EngineMetrics>({ fps: 0, frameTimeMs: 0, objectCount: 0, drawCalls: 0, triangles: 0, geometries: 0, materials: 0 });
  const [simulation, setSimulation] = useState({ playing: true, speed: 1, temperature: 840, failed: false, level: 50, flowRate: 20, valveOpening: 40, pistonExtension: 0.45, fanSpeed: 0.8, pressure: 6, bridgePosition: 0, trolleyPosition: 0, hookHeight: 0.5, loadWeight: 0, signalState: 'green', badQuality: false, disconnected: false });
  const dataMode = scene.dataMode ?? 'simulation';
  const [onlineSamples, setOnlineSamples] = useState<Record<string, ReturnType<typeof createMockSceneSamples>[string]>>({});
  const [dataError, setDataError] = useState('');
  const [bindingProperty, setBindingProperty] = useState<SceneBindingProperty>('rotationSpeed');
  const [bindingOperation, setBindingOperation] = useState<NonNullable<SceneBinding['operation']>>('linear');
  const [bindingFactor, setBindingFactor] = useState(1);
  const [bindingOffset, setBindingOffset] = useState(0);
  const [bindingMinimum, setBindingMinimum] = useState('');
  const [bindingMaximum, setBindingMaximum] = useState('');
  const [bindingOnInvalid, setBindingOnInvalid] = useState<SceneBinding['onInvalid']>('hold');
  const [bindingStateMapText, setBindingStateMapText] = useState('{}');
  const [bindingCompareOperator, setBindingCompareOperator] = useState<'none' | NonNullable<SceneBinding['compare']>['operator']>('none');
  const [bindingCompareValue, setBindingCompareValue] = useState('0');
  const [bindingCompareUpper, setBindingCompareUpper] = useState('100');
  const [historicalAt, setHistoricalAt] = useState(() => new Date(scene.historicalAt ?? Date.now()).toISOString().slice(0, 16));
  const subscriptionRef = useRef(new DataSubscriptionManager());
  const [bindingField, setBindingField] = useState('lineSpeed');
  const [equipmentSearch, setEquipmentSearch] = useState('');
  const [equipmentCategory, setEquipmentCategory] = useState<EquipmentCategory | 'all'>('all');
  const [connectionFrom, setConnectionFrom] = useState('');
  const [connectionTo, setConnectionTo] = useState('');
  const [alignmentPreview, setAlignmentPreview] = useState<{ from: [string, string]; to: [string, string]; result: PortAlignmentResult }>();
  const [editingConnectionId, setEditingConnectionId] = useState<string>();
  const [favorites, setFavorites] = useState<EquipmentType[]>(() => { try { return JSON.parse(localStorage.getItem('pims-vision-3d-favorites') ?? '[]') as EquipmentType[]; } catch { return []; } });
  const [showFavorites, setShowFavorites] = useState(false);
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<TransformMode>('translate');
  const [editMode, setEditMode] = useState(true);
  const [compact, setCompact] = useState(() => window.innerWidth < 900);
  const [showLibraryPanel, setShowLibraryPanel] = useState(false);
  const [showInspectorPanel, setShowInspectorPanel] = useState(false);
  const [leftPanelWidth, setLeftPanelWidth] = useState(230);
  const [rightPanelWidth, setRightPanelWidth] = useState(300);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const selected = scene.objects.find((object) => object.id === selectedId);
  const canUndo = historyRef.current?.canUndo ?? false;
  const canRedo = historyRef.current?.canRedo ?? false;
  const samples = useMemo(() => createMockSceneSamples(scene.objects, { ...simulation, timeSeconds: Date.now() / 1000, lineSpeed: simulation.speed * 42 }), [simulation, scene.objects]);
  const sceneBindings = useMemo(() => scene.objects.flatMap((object) => object.bindings), [scene.objects]);
  const bindingSignature = useMemo(() => JSON.stringify(sceneBindings), [sceneBindings]);
  const objectSignature = useMemo(() => scene.objects.map((object) => object.id).join('|'), [scene.objects]);
  const connectionSignature = JSON.stringify(scene.connections ?? []);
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
    let frameId = 0;
    let lastUpdate = 0;
    const updateOverlayPositions = (time: number) => {
      if (time - lastUpdate >= 100) {
        const root = shellRef.current;
        const viewport = canvasRef.current;
        if (root && viewport) {
          const placed: Array<{ left: number; top: number; right: number; bottom: number }> = [];
          if (scene.showLabels !== false) {root.querySelectorAll<HTMLElement>('[data-vision3d-label]').forEach((label) => {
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
          });}
          root.querySelectorAll<SVGLineElement>('[data-vision3d-connection]').forEach((line) => {
            const connection = (scene.connections ?? []).find((item) => item.id === line.dataset.vision3dConnection);
            const from = connection && engineRef.current?.getPortOverlayPosition(connection.from.objectId, connection.from.portId);
            const to = connection && engineRef.current?.getPortOverlayPosition(connection.to.objectId, connection.to.portId);
            if (!from?.visible || !to?.visible) {line.style.display = 'none'; return;}
            line.style.display = 'block';
            line.setAttribute('x1', String(from.x)); line.setAttribute('y1', String(from.y));
            line.setAttribute('x2', String(to.x)); line.setAttribute('y2', String(to.y));
          });
          const previewLine = root.querySelector<SVGLineElement>('[data-vision3d-alignment-preview]');
          if (previewLine && alignmentPreview) {
            const from = engineRef.current?.getPortOverlayPosition(...alignmentPreview.from);
            const to = engineRef.current?.getPortOverlayPosition(...alignmentPreview.to);
            if (from?.visible && to?.visible) {
              previewLine.style.display = 'block';
              previewLine.setAttribute('x1', String(from.x)); previewLine.setAttribute('y1', String(from.y));
              previewLine.setAttribute('x2', String(to.x)); previewLine.setAttribute('y2', String(to.y));
            } else {
              previewLine.style.display = 'none';
            }
          }
        }
        lastUpdate = time;
      }
      frameId = requestAnimationFrame(updateOverlayPositions);
    };
    frameId = requestAnimationFrame(updateOverlayPositions);
    return () => cancelAnimationFrame(frameId);
  }, [objectSignature, connectionSignature, scene.connections, scene.showLabels, alignmentPreview]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) {return undefined;}
    const observer = new ResizeObserver(() => setCompact(shell.clientWidth < 900));
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const commitDocument = useCallback((next: SceneDocument, recordHistory = true) => {
    const normalized = normalizeSceneStructure(next);
    sceneRef.current = normalized;
    if (recordHistory) {historyRef.current?.push(normalized);}
    setScene(normalized);
    return normalized;
  }, []);

  useEffect(() => { sceneRef.current = scene; }, [scene]);

  const patchSceneObject = useCallback((id: string, patch: Partial<SceneObjectDocument>, recordHistory = true) => {
    const current = sceneRef.current;
    const target = current.objects.find((object) => object.id === id);
    const unlockSelf = target?.locked === true && patch.locked === false && !isObjectLocked(current, { ...target, locked: false });
    if (!target || (isObjectLocked(current, target) && !unlockSelf)) {setMessage('O objeto está bloqueado e não pode ser alterado.'); return;}
    const updated = { ...target, ...patch };
    const next = { ...current, objects: current.objects.map((object) => object.id === id ? updated : object) };
    commitDocument(next, recordHistory);
    engineRef.current?.update(updated);
  }, [commitDocument]);

  const undo = useCallback(() => {
    const snapshot = historyRef.current?.undo();
    if (!snapshot) {return;}
    const next = { ...snapshot, camera: sceneRef.current.camera };
    commitDocument(next, false);
    engineRef.current?.setScene(next);
    setSelectedId(undefined); setSelectedIds([]);
  }, [commitDocument]);

  const redo = useCallback(() => {
    const snapshot = historyRef.current?.redo();
    if (!snapshot) {return;}
    const next = { ...snapshot, camera: sceneRef.current.camera };
    commitDocument(next, false);
    engineRef.current?.setScene(next);
    setSelectedId(undefined); setSelectedIds([]);
  }, [commitDocument]);

  const commitStructure = useCallback((next: SceneDocument) => {
    if (next === sceneRef.current) {return;}
    const committed = commitDocument(next);
    engineRef.current?.setSceneStructure(committed.groups, committed.layers, committed.objects);
  }, [commitDocument]);

  const setSelection = useCallback((ids: string[], primaryId?: string) => {
    const valid = ids.filter((id) => sceneRef.current.objects.some((object) => object.id === id));
    setSelectedIds(valid);
    const primary = primaryId && valid.includes(primaryId) ? primaryId : valid[0];
    setSelectedId(primary);
    engineRef.current?.selectMany(valid, primary);
  }, []);

  const replaceScene = useCallback((next: SceneDocument) => {
    const normalized = normalizeSceneStructure(next);
    sceneRef.current = normalized;
    historyRef.current = new SceneHistory(normalized);
    setScene(normalized);
    setSelection([], undefined);
    engineRef.current?.setScene(normalized);
  }, [setSelection]);


  const deleteObjects = useCallback((ids: string[]) => {
    const current = sceneRef.current;
    const deletable = new Set(current.objects.filter((object) => ids.includes(object.id) && !isObjectLocked(current, object)).map((object) => object.id));
    if (!deletable.size) {return;}
    const next = {
      ...current,
      objects: current.objects.filter((object) => !deletable.has(object.id)),
      connections: (current.connections ?? []).filter((connection) => !deletable.has(connection.from.objectId) && !deletable.has(connection.to.objectId)),
    };
    deletable.forEach((id) => engineRef.current?.remove(id));
    commitDocument(next);
    setSelection(selectedIds.filter((id) => !deletable.has(id)));
  }, [commitDocument, selectedIds, setSelection]);

  const duplicateSelection = useCallback((ids = selectedIds) => {
    const current = sceneRef.current;
    const result = duplicateSceneObjects(current, ids, copyBindingsOnDuplicate, (base) => `${base}-copy-${Date.now().toString(36)}-${idSequenceRef.current++}`);
    if (!result.duplicatedIds.length) {return;}
    commitDocument(result.scene);
    result.scene.objects.filter((object) => result.duplicatedIds.includes(object.id)).forEach((object) => engineRef.current?.add(object));
    setSelection(result.duplicatedIds, result.duplicatedIds[0]);
  }, [commitDocument, copyBindingsOnDuplicate, selectedIds, setSelection]);

  const groupSelection = useCallback(() => {
    const current = sceneRef.current;
    const next = groupObjects(current, selectedIds, `group-${Date.now().toString(36)}-${idSequenceRef.current++}`, `Grupo ${current.groups.length + 1}`);
    if (next === current) {return;}
    commitStructure(next);
  }, [commitStructure, selectedIds]);

  const ungroupSelection = useCallback(() => {
    const current = sceneRef.current;
    const groupIds = new Set(current.objects.filter((object) => selectedIds.includes(object.id) && object.groupId).map((object) => object.groupId!));
    let next = current;
    groupIds.forEach((id) => {next = ungroupScene(next, id);});
    if (next !== current) {commitStructure(next);}
  }, [commitStructure, selectedIds]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')) {return;}
      const command = event.ctrlKey || event.metaKey;
      if (command && event.key.toLowerCase() === 'z') {event.preventDefault(); event.shiftKey ? redo() : undo();}
      else if (command && event.key.toLowerCase() === 'y') {event.preventDefault(); redo();}
      else if (command && event.key.toLowerCase() === 'd') {event.preventDefault(); duplicateSelection();}
      else if (command && event.key.toLowerCase() === 'g') {event.preventDefault(); event.shiftKey ? ungroupSelection() : groupSelection();}
      else if (event.key === 'Delete' || event.key === 'Backspace') {deleteObjects(selectedIds);}
      else if (event.key === 'Escape') {setSelection([]);}
      else if (event.key.toLowerCase() === 'w') {setMode('translate');}
      else if (event.key.toLowerCase() === 'e') {setMode('rotate');}
      else if (event.key.toLowerCase() === 'r') {setMode('scale');}
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteObjects, duplicateSelection, groupSelection, redo, selectedIds, setSelection, ungroupSelection, undo]);


  useEffect(() => {
    let disposed = false;
    const container = canvasRef.current;
    if (!container) {return undefined;}
    void import('../engine/SceneEngine').then(({ SceneEngine: Engine }) => {
      if (disposed || !canvasRef.current) {return;}
      try {
        const engine = Engine.create(canvasRef.current, scene, {
          onSelect: (id) => {setSelectedId(id); setSelectedIds(id ? [id] : []);},
          onSelectionChange: (ids, primaryId) => {setSelectedIds(ids); setSelectedId(primaryId);},
          onTransform: (id, position, rotation, scale) => {
            const next = {
              ...sceneRef.current,
              objects: sceneRef.current.objects.map((object) => object.id === id ? { ...object, position, rotation, scale } : object),
            };
            sceneRef.current = next;
            setScene(next);
          },
          onTransformBatch: (transforms) => {
            const updates = new Map(transforms.map((item) => [item.id, item]));
            const next = { ...sceneRef.current, objects: sceneRef.current.objects.map((object) => {
              const transform = updates.get(object.id);
              return transform ? { ...object, position: transform.position, rotation: transform.rotation, scale: transform.scale } : object;
            }) };
            sceneRef.current = next;
            setScene(next);
          },
          onTransformEnd: () => {historyRef.current?.push(sceneRef.current);},
          onMetrics: setMetrics,
          onCamera: (position, target) => setScene((current) => ({ ...current, camera: { ...current.camera, position, target } })),
        });
        engineRef.current = engine;
        engine.setQualityProfile(initialQuality());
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

  useEffect(() => {
    engineRef.current?.setQualityProfile(qualityProfile);
    try {globalThis.localStorage?.setItem(QUALITY_STORAGE_KEY, qualityProfile);} catch { /* Local preference is optional. */ }
  }, [qualityProfile]);

  const copyDiagnostics = useCallback(async () => {
    const latestMetrics = engineRef.current?.getDiagnostics() ?? metrics;
    const report = {
      generatedAt: new Date().toISOString(),
      metrics: { ...latestMetrics },
      profile: qualityProfile,
      note: 'Relatório sanitizado: sem cena, nomes de equipamentos, bindings, tags, endpoints ou credenciais.',
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setMessage('Diagnóstico sanitizado copiado.');
    } catch {setMessage('Cópia indisponível; selecione e copie o relatório exibido.');}
  }, [metrics, qualityProfile]);

  useEffect(() => { engineRef.current?.setTransformMode(mode); }, [mode]);
  useEffect(() => { engineRef.current?.setEditMode(editMode); }, [editMode]);
  useEffect(() => { engineRef.current?.setSimulation(dataMode === 'simulation' ? simulation.speed : 0, dataMode === 'simulation' ? simulation.temperature : undefined, dataMode === 'historical' ? false : dataMode === 'online' || simulation.playing, dataMode === 'simulation' ? samples : onlineSamples); }, [simulation, samples, dataMode, onlineSamples]);

  const addEquipment = (type: EquipmentType) => {
    const current = sceneRef.current;
    const nextObject = createSceneObject(type, current.objects.filter((object) => object.type === type).length + 1);
    const nextScene = { ...current, objects: [...current.objects, nextObject] };
    commitDocument(nextScene);
    engineRef.current?.add(nextObject);
    setSelectedId(nextObject.id);
    engineRef.current?.select(nextObject.id);
  };

  const updateSelected = (patch: Partial<SceneObjectDocument>) => {
    if (selected) {patchSceneObject(selected.id, patch);}
  };

  const duplicateSelected = () => duplicateSelection(selectedIds.length ? selectedIds : selected ? [selected.id] : []);

  const deleteSelected = () => {
    if (selected) {deleteObjects(selectedIds.length ? selectedIds : [selected.id]);}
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
      replaceScene(imported);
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
  const resetSimulation = () => setSimulation({ playing: true, speed: 1, temperature: 840, failed: false, level: 50, flowRate: 20, valveOpening: 40, pistonExtension: 0.45, fanSpeed: 0.8, pressure: 6, bridgePosition: 0, trolleyPosition: 0, hookHeight: 0.5, loadWeight: 0, signalState: 'green', badQuality: false, disconnected: false });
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
    const property = definitionFor(selected.type).bindings.includes(bindingProperty) ? bindingProperty : definitionFor(selected.type).bindings[0];
    let rules: Pick<SceneBinding, 'stateMap' | 'compare'>;
    try {rules = parseBindingRules(bindingStateMapText,bindingCompareOperator,bindingCompareValue,bindingCompareUpper);} catch (error) {setMessage(error instanceof Error ? error.message : 'Regras inválidas.');return;}
    const binding: SceneBinding = { property, field: bindingField, factor: property === 'rotationSpeed' ? 0.04 : 1, offset: 0, onInvalid: bindingOnInvalid, operation: bindingOperation, ...rules };
    updateSelected({ bindings: [...selected.bindings.filter((item) => item.property !== binding.property), binding] });
  };

  const bindPiPoint = (point: PiPointSearchResult) => {
    if (!selected) {return;}
    const targetProperty = definitionFor(selected.type).bindings.includes(bindingProperty) ? bindingProperty : definitionFor(selected.type).bindings[0];
    const identity = createPiPointBinding({ dataSourceUid: point.dataSourceUid, name: point.name, path: point.path, webId: point.webId, pointType: point.pointType });
    if (!identity) { setMessage('A tag selecionada não possui identidade PI válida para consulta.'); return; }
    const pointIdentity = `${identity.dataSourceUid}\u0000${identity.serverPath}\u0000${identity.pointName}`;
    const field = `pi-${Array.from(pointIdentity).reduce((hash, character) => Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0, 2166136261).toString(36)}`;
    let rules: Pick<SceneBinding, 'stateMap' | 'compare'>;
    try {rules = parseBindingRules(bindingStateMapText,bindingCompareOperator,bindingCompareValue,bindingCompareUpper);} catch (error) {setMessage(error instanceof Error ? error.message : 'Regras inválidas.');return;}
    const binding: SceneBinding = {
      property: targetProperty, field, factor: bindingFactor, offset: bindingOffset, onInvalid: bindingOnInvalid, operation: bindingOperation, staleAfterMs: 60_000,
      ...rules,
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

  const connectionPortOptions = scene.objects.flatMap((object) => (definitionFor(object.type).ports ?? []).map((port) => ({
    value: JSON.stringify([object.id, port.id]), label: `${object.name} · ${port.label}`,
  })));
  const saveConnection = () => {
    let fromParts: [string, string]; let toParts: [string, string];
    try {fromParts = JSON.parse(connectionFrom) as [string, string]; toParts = JSON.parse(connectionTo) as [string, string];}
    catch {setMessage('Selecione duas portas de conexão.'); return;}
    if (fromParts.length !== 2 || toParts.length !== 2 || fromParts[0] === toParts[0]) {setMessage('Uma conexão deve ligar portas de dois equipamentos diferentes.'); return;}
    const fromObject = scene.objects.find((object) => object.id === fromParts[0]);
    const toObject = scene.objects.find((object) => object.id === toParts[0]);
    const fromPort = fromObject && definitionFor(fromObject.type).ports?.find((port) => port.id === fromParts[1]);
    const toPort = toObject && definitionFor(toObject.type).ports?.find((port) => port.id === toParts[1]);
    if (!fromObject || !toObject || !fromPort || !toPort) {setMessage('Uma das portas selecionadas não existe mais.'); return;}
    const compatibility = evaluatePortCompatibility(fromPort, toPort);
    if (compatibility.status === 'incompatible') {setMessage(`Conexão incompatível: ${compatibility.reason}.`); return;}
    const connection: SceneConnection = {
      id: editingConnectionId ?? `connection-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      from: { objectId: fromParts[0], portId: fromParts[1] }, to: { objectId: toParts[0], portId: toParts[1] },
    };
    const nextConnections = [...(scene.connections ?? []).filter((item) => item.id !== editingConnectionId), connection];
    if (!validateSceneDocument({ ...scene, connections: nextConnections })) {setMessage('Conexão duplicada ou referência inválida.'); return;}
    commitDocument({ ...sceneRef.current, connections: nextConnections });
    setEditingConnectionId(undefined); setConnectionFrom(''); setConnectionTo('');
    setMessage(compatibility.status === 'adapter-required' ? 'Conexão salva; os diâmetros exigem adaptador. Nenhum valor físico é propagado.' : 'Conexão salva. Nenhum valor físico é propagado.');
  };
  const previewPortAlignment = () => {
    let from: [string, string]; let to: [string, string];
    try { from = JSON.parse(connectionFrom) as [string, string]; to = JSON.parse(connectionTo) as [string, string]; }
    catch { setMessage('Selecione uma porta de origem e uma de destino.'); return; }
    const source = scene.objects.find((object) => object.id === from[0]);
    const destination = scene.objects.find((object) => object.id === to[0]);
    const sourcePort = source && definitionFor(source.type).ports?.find((port) => port.id === from[1]);
    const destinationPort = destination && definitionFor(destination.type).ports?.find((port) => port.id === to[1]);
    if (!source || !destination || !sourcePort || !destinationPort) { setMessage('Uma das portas selecionadas não existe mais.'); return; }
    const compatibility = evaluatePortCompatibility(sourcePort, destinationPort);
    if (compatibility.status === 'incompatible') { setMessage(`Alinhamento incompatível: ${compatibility.reason}.`); return; }
    try {
      const result = calculatePortAlignment(source, sourcePort, destination, destinationPort);
      setAlignmentPreview({ from, to, result });
      const fmt = (value: number) => value.toFixed(3);
      setMessage(`Prévia de ${destination.name} — posição XYZ ${fmt(result.position.x)}, ${fmt(result.position.y)}, ${fmt(result.position.z)}; rotação XYZ ${fmt(result.rotation.x)}, ${fmt(result.rotation.y)}, ${fmt(result.rotation.z)} rad. ${compatibility.status === 'adapter-required' ? 'Os diâmetros exigem adaptador.' : ''}`);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível calcular o alinhamento.'); }
  };
  const confirmPortAlignment = () => {
    if (!alignmentPreview) {
      return;
    }
    patchSceneObject(alignmentPreview.to[0], alignmentPreview.result);
    setAlignmentPreview(undefined);
    setMessage('Alinhamento aplicado somente ao equipamento de destino. Revise e salve a conexão visual quando desejar.');
  };
  const editConnection = (connection: SceneConnection) => {
    setEditingConnectionId(connection.id);
    setConnectionFrom(JSON.stringify([connection.from.objectId, connection.from.portId]));
    setConnectionTo(JSON.stringify([connection.to.objectId, connection.to.portId]));
  };
  const removeConnection = (id: string) => {
    commitDocument({ ...sceneRef.current, connections: (sceneRef.current.connections ?? []).filter((connection) => connection.id !== id) });
    if (editingConnectionId === id) {setEditingConnectionId(undefined); setConnectionFrom(''); setConnectionTo('');}
  };

  const setDataMode = (nextMode: 'simulation' | 'online' | 'historical') => {
    setScene((current) => ({ ...current, dataMode: nextMode }));
    if (nextMode === 'simulation') {setDataError('');}
  };

  const toggleFavorite = (type: EquipmentType) => {
    setFavorites((current) => {
      const next = current.includes(type) ? current.filter((item) => item !== type) : [...current, type];
      try {localStorage.setItem('pims-vision-3d-favorites', JSON.stringify(next));} catch { /* A preferência continua na memória até o próximo reload. */ }
      return next;
    });
  };
  const filteredEquipment = filterEquipmentDefinitions(equipmentSearch, equipmentCategory, showFavorites ? favorites : undefined);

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
    body: { position: 'relative' as const, display: 'grid', gridTemplateColumns: compact ? 'minmax(0, 1fr)' : editMode ? `${leftCollapsed ? 0 : leftPanelWidth}px minmax(0, 1fr) ${rightCollapsed ? 0 : rightPanelWidth}px` : '0 minmax(0, 1fr) 0', flex: 1, minHeight: 0 },
    panel: { minWidth: 0, overflow: 'auto' as const, padding: 12, borderRight: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#17232c' : '#fff' },
    rightPanel: { minWidth: 0, overflow: 'auto' as const, padding: 12, borderLeft: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#17232c' : '#fff' },
    canvas: { position: 'relative' as const, minWidth: 0, minHeight: 0, overflow: 'hidden', background: '#101a23' },
    title: { margin: '2px 0 10px', color: dark ? '#e6edf2' : '#243541', fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' as const },
    rowButton: { display: 'flex', alignItems: 'center', width: '100%', gap: 7, margin: '3px 0', padding: '7px 8px', border: '1px solid transparent', borderRadius: 5, color: 'inherit', background: 'transparent', textAlign: 'left' as const, cursor: 'pointer' },
    input: { width: '100%', minWidth: 0, boxSizing: 'border-box' as const, padding: '6px 7px', border: `1px solid ${dark ? '#405462' : '#bdcbd4'}`, borderRadius: 4, color: 'inherit', background: dark ? '#101a22' : '#fff' },
    field: { display: 'grid', gap: 5, marginBottom: 10, color: dark ? '#9cadb9' : '#5e707c', fontSize: 11 },
    status: { minHeight: 30, padding: '7px 12px', borderTop: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, color: dark ? '#95a7b5' : '#61737f', background: dark ? '#17232c' : '#fff' },
  };
  const selectedExampleId: SceneExampleId = scene.id === 'steel-line-demo' ? 'steel' : SCENE_EXAMPLES.find((example) => scene.id === `vision3d-demo-${example.id}`)?.id ?? 'steel';

  return (
      <div ref={shellRef} style={ui.shell} data-testid="vision3d-editor">
      <div style={ui.toolbar}>
        <strong style={{ marginRight: 8, color: dark ? '#e4edf3' : '#293c48', fontSize: 14 }}>Visão 3D</strong>
        {!compact && leftCollapsed && <button type="button" style={ui.button} aria-label="Expandir painel esquerdo" onClick={() => setLeftCollapsed(false)}>› Biblioteca</button>}
        {!compact && rightCollapsed && <button type="button" style={ui.button} aria-label="Expandir painel direito" onClick={() => setRightCollapsed(false)}>‹ Inspetor</button>}
        <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>Cenário demonstrativo<select aria-label="Cenário demonstrativo" style={{ ...ui.input, width: 180 }} value={selectedExampleId} onChange={(event) => {const next = createSceneExample(event.currentTarget.value as SceneExampleId); replaceScene(next);}}>{SCENE_EXAMPLES.map((example) => <option key={example.id} value={example.id}>{example.label}</option>)}</select></label>
        <input aria-label="Nome da cena" style={{ ...ui.input, width: 190 }} maxLength={120} value={scene.name} onChange={(event) => setScene((current) => ({ ...current, name: event.currentTarget.value }))} />
        <button type="button" style={{ ...ui.button, color: editMode ? '#cde6f5' : '#a4e2bc' }} aria-pressed={!editMode} onClick={() => setEditMode((current) => !current)}>{editMode ? 'Modo edição' : 'Modo visualização'}</button>
        {(['simulation', 'online', 'historical'] as const).map((nextMode) => <button key={nextMode} type="button" style={{ ...ui.button, borderColor: dataMode === nextMode ? '#67a8ca' : undefined }} aria-pressed={dataMode === nextMode} onClick={() => setDataMode(nextMode)}>{nextMode === 'simulation' ? 'Simulação' : nextMode === 'online' ? 'Online' : 'Histórico'}</button>)}
        {dataMode === 'online' && <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>Atualização <select aria-label="Frequência de atualização" style={ui.input} value={scene.pollingIntervalMs ?? 10_000} onChange={(event) => setScene((current) => ({ ...current, pollingIntervalMs: Number(event.currentTarget.value) }))}><option value={5000}>5 s</option><option value={10000}>10 s</option><option value={30000}>30 s</option><option value={60000}>60 s</option></select></label>}
        {dataMode === 'historical' && <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>Instante <input aria-label="Instante histórico" type="datetime-local" style={ui.input} value={historicalAt} onChange={(event) => { setHistoricalAt(event.currentTarget.value); setScene((current) => ({ ...current, historicalAt: Date.parse(event.currentTarget.value) })); }} /></label>}
        <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>Gráficos<select aria-label="Perfil gráfico" style={{ ...ui.input, width: 130 }} value={qualityProfile} onChange={(event) => setQualityProfile(event.currentTarget.value as GraphicsQualityProfile)}><option value="automatic">Automático</option><option value="economy">Econômico</option><option value="balanced">Balanceado</option><option value="high">Alta qualidade</option></select></label>
        <button type="button" style={ui.button} aria-expanded={showDiagnostics} onClick={() => setShowDiagnostics((current) => !current)}>Diagnóstico</button>
        {compact && editMode && <><button type="button" style={ui.button} aria-expanded={showLibraryPanel} onClick={() => setShowLibraryPanel((current) => !current)}>Biblioteca</button><button type="button" style={ui.button} aria-expanded={showInspectorPanel} onClick={() => setShowInspectorPanel((current) => !current)}>Inspeção</button></>}
        <button type="button" style={ui.button} onClick={() => { replaceScene(createEmptyScene()); }}>Nova cena</button>
        <button type="button" style={ui.button} onClick={() => importRef.current?.click()}>Importar JSON</button>
        <button type="button" style={ui.button} onClick={exportScene}>Exportar JSON</button>
        <button type="button" style={ui.button} onClick={saveScene}>Salvar local</button>
        <button type="button" style={{ ...ui.button, opacity: canUndo ? 1 : 0.5 }} disabled={!canUndo} onClick={undo}>Desfazer</button>
        <button type="button" style={{ ...ui.button, opacity: canRedo ? 1 : 0.5 }} disabled={!canRedo} onClick={redo}>Refazer</button>
        <button type="button" style={ui.button} onClick={() => setSelection(scene.objects.map((object) => object.id))}>Selecionar todos</button>
        <button type="button" style={ui.button} onClick={() => setSelection([])}>Limpar seleção</button>
        <button type="button" style={ui.button} disabled={selectedIds.length < 2} onClick={groupSelection}>Agrupar</button>
        <button type="button" style={ui.button} disabled={!scene.groups.some((group) => selectedIds.some((id) => scene.objects.find((object) => object.id === id)?.groupId === group.id))} onClick={ungroupSelection}>Desagrupar</button>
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
      {showDiagnostics && <section aria-label="Diagnóstico da Visão 3D" style={{ padding: 10, borderBottom: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#101a22' : '#fff' }}><div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}><strong>Renderer:</strong> {metrics.renderer ?? 'detectando'} <span>Perfil: {qualityProfile}</span><span>Objetos visíveis: {metrics.visibleObjectCount ?? 0}/{metrics.objectCount}</span><span>FPS {metrics.fps}</span><span>Frame {metrics.frameTimeMs.toFixed(1)} ms</span><span>Draw calls {metrics.drawCalls}</span><span>Triângulos {metrics.triangles}</span><span>Geometrias {metrics.geometries}</span><span>Materiais {metrics.materials}</span>{metrics.heapBytes !== undefined && <span>Heap {(metrics.heapBytes / 1048576).toFixed(1)} MiB</span>}{metrics.firstRenderMs !== undefined && <span>Primeiro frame {metrics.firstRenderMs.toFixed(0)} ms</span>}<button type="button" style={ui.button} onClick={() => void copyDiagnostics()}>Copiar relatório sanitizado</button></div><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 140, overflow: 'auto', marginBottom: 0 }}>{JSON.stringify({ metrics, profile: qualityProfile }, null, 2)}</pre></section>}
      <div style={ui.body}>
        <aside style={{ ...ui.panel, position: compact ? 'absolute' : 'relative', top: compact ? 0 : undefined, bottom: compact ? 0 : undefined, left: 0, zIndex: 3, width: compact ? 'min(220px, 75vw)' : leftPanelWidth, display: editMode && !leftCollapsed && (!compact || showLibraryPanel) ? 'block' : 'none' }} aria-label="Biblioteca e hierarquia">
          {!compact && <label style={ui.field}>Largura do painel · {leftPanelWidth}px<input aria-label="Largura do painel esquerdo" type="range" min="180" max="380" step="10" value={leftPanelWidth} onChange={(event) => setLeftPanelWidth(Number(event.currentTarget.value))} /></label>}
          <h2 style={{ ...ui.title, display: 'flex', alignItems: 'center' }}><span style={{ flex: 1 }}>Equipamentos</span>{!compact && <button type="button" style={ui.button} aria-label="Recolher painel esquerdo" onClick={() => setLeftCollapsed(true)}>‹</button>}</h2>
          <label style={ui.field}>Pesquisar equipamentos<input aria-label="Pesquisar equipamentos" value={equipmentSearch} onChange={(event) => setEquipmentSearch(event.currentTarget.value)} style={ui.input} placeholder="Nome ou descrição" /></label>
          <label style={ui.field}>Categoria<select aria-label="Categoria de equipamentos" style={ui.input} value={equipmentCategory} onChange={(event) => setEquipmentCategory(event.currentTarget.value as EquipmentCategory | 'all')}><option value="all">Todas</option>{EQUIPMENT_CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}</select></label>
          <button type="button" aria-pressed={showFavorites} style={ui.rowButton} onClick={() => setShowFavorites((current) => !current)}>★ Favoritos</button>
          {filteredEquipment.map((item) => <div key={item.type} style={{ marginBottom: 5, borderBottom: `1px solid ${dark ? '#2c3c47' : '#e1e7ea'}` }}><button type="button" style={ui.rowButton} title={item.description} onClick={() => addEquipment(item.type)}><EquipmentThumbnail type={item.type} color={item.color} /><span aria-hidden="true">＋</span><span><strong>{item.label}</strong><small style={{ display: 'block', opacity: 0.72 }}>{item.animations.join(' · ') || 'Estático'}{item.ports?.length ? ` · ${item.ports.length} portas` : ''}</small></span></button><button type="button" aria-label={`${favorites.includes(item.type) ? 'Remover dos' : 'Adicionar aos'} favoritos: ${item.label}`} style={{ ...ui.button, margin: '0 0 6px 8px', padding: '2px 6px' }} onClick={() => toggleFavorite(item.type)}>{favorites.includes(item.type) ? '★' : '☆'}</button></div>)}
          <h2 style={{ ...ui.title, marginTop: 20 }}>Hierarquia</h2>
          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}><strong style={{ flex: 1 }}>Camadas</strong><button type="button" style={ui.button} onClick={() => {const id = `layer-${Date.now().toString(36)}`; commitStructure({ ...sceneRef.current, layers: [...sceneRef.current.layers, { id, name: `Camada ${sceneRef.current.layers.length + 1}`, visible: true, locked: false }] });}}>＋</button></div>
          {scene.layers.map((layer) => <div key={layer.id} style={{ display: 'flex', gap: 4, alignItems: 'center' }}><button type="button" style={{ ...ui.rowButton, flex: 1 }} title="Clique duplo para renomear" onDoubleClick={() => {const name = window.prompt('Nome da camada', layer.name); if (name?.trim()) {commitStructure({ ...sceneRef.current, layers: sceneRef.current.layers.map((item) => item.id === layer.id ? { ...item, name: name.trim().slice(0, 80) } : item) });}}} onClick={() => setSelection(scene.objects.filter((object) => object.layerId === layer.id).map((object) => object.id))}>▤ {layer.name}</button><button type="button" aria-label={`${layer.visible ? 'Ocultar' : 'Mostrar'} camada ${layer.name}`} style={ui.button} onClick={() => commitStructure(setLayerState(sceneRef.current, layer.id, { visible: !layer.visible }))}>{layer.visible ? '◉' : '○'}</button><button type="button" aria-label={`${layer.locked ? 'Desbloquear' : 'Bloquear'} camada ${layer.name}`} style={ui.button} onClick={() => commitStructure(setLayerState(sceneRef.current, layer.id, { locked: !layer.locked }))}>{layer.locked ? '🔒' : '🔓'}</button><button type="button" aria-label={`Mover seleção para ${layer.name}`} style={ui.button} onClick={() => commitStructure(moveObjectsToLayer(sceneRef.current, selectedIds, layer.id))}>⇥</button></div>)}
          <label style={{ ...ui.rowButton, padding: 0 }}><input type="checkbox" checked={copyBindingsOnDuplicate} onChange={(event) => setCopyBindingsOnDuplicate(event.currentTarget.checked)} /> Copiar vínculos ao duplicar</label><div style={{ display: 'flex', gap: 5, alignItems: 'center', marginTop: 10 }}><strong style={{ flex: 1 }}>Grupos</strong><span>{scene.groups.length}</span></div>
          {scene.groups.map((group) => <div key={group.id} style={{ display: 'flex', gap: 4, alignItems: 'center' }}><button type="button" aria-label={`${collapsedGroups.includes(group.id) ? 'Expandir' : 'Recolher'} grupo ${group.name}`} aria-expanded={!collapsedGroups.includes(group.id)} style={ui.button} onClick={() => setCollapsedGroups((current) => current.includes(group.id) ? current.filter((id) => id !== group.id) : [...current, group.id])}>{collapsedGroups.includes(group.id) ? '▸' : '▾'}</button><button type="button" style={{ ...ui.rowButton, flex: 1 }} title="Clique duplo para renomear" onDoubleClick={() => {const name = window.prompt('Nome do grupo', group.name); if (name?.trim()) {commitStructure({ ...sceneRef.current, groups: sceneRef.current.groups.map((item) => item.id === group.id ? { ...item, name: name.trim().slice(0, 80) } : item) });}}} onClick={() => setSelection(descendantObjectIds(scene, group.id))}>▸ {group.name}</button><button type="button" aria-label={`${group.visible ? 'Ocultar' : 'Mostrar'} grupo ${group.name}`} style={ui.button} onClick={() => commitStructure(setGroupState(sceneRef.current, group.id, { visible: !group.visible }))}>{group.visible ? '◉' : '○'}</button><button type="button" aria-label={`${group.locked ? 'Desbloquear' : 'Bloquear'} grupo ${group.name}`} style={ui.button} onClick={() => commitStructure(setGroupState(sceneRef.current, group.id, { locked: !group.locked }))}>{group.locked ? '🔒' : '🔓'}</button></div>)}
          {scene.objects.filter((object) => {let id = object.groupId; while (id) {if (collapsedGroups.includes(id)) {return false;} id = scene.groups.find((group) => group.id === id)?.parentId;} return true;}).map((object) => <div key={object.id} style={{ display: 'flex', gap: 3, alignItems: 'center' }}><button type="button" style={{ ...ui.rowButton, flex: 1, paddingLeft: object.groupId ? 20 : 8, background: selectedIds.includes(object.id) ? (dark ? '#294457' : '#e7f1f7') : 'transparent', borderColor: selectedIds.includes(object.id) ? (dark ? '#47718a' : '#a7c4d5') : 'transparent' }} aria-pressed={selectedIds.includes(object.id)} onClick={(event) => {const next = toggleObjectSelection(selectedIds, object.id, event.ctrlKey || event.metaKey || event.shiftKey); setSelection(next, object.id);}}>{object.visible ? '◈' : '○'} {object.name}</button><button type="button" aria-label={`${object.locked ? 'Desbloquear' : 'Bloquear'} ${object.name}`} style={ui.button} onClick={() => patchSceneObject(object.id, { locked: !object.locked })}>{object.locked ? '🔒' : '🔓'}</button></div>)}
        </aside>
        <section style={ui.canvas} aria-label="Viewport 3D">
          <div ref={canvasRef} style={{ position: 'absolute', inset: 0 }} />
          <svg aria-label="Ligações entre portas" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }}>
            {(scene.connections ?? []).map((connection) => <line key={connection.id} data-vision3d-connection={connection.id} x1="0" y1="0" x2="0" y2="0" style={{ display: 'none' }} stroke="#54c6dd" strokeWidth="2.5" strokeDasharray="7 4"><title>Ligação visual sem propagação de valores</title></line>)}
            {alignmentPreview && <line data-vision3d-alignment-preview x1="0" y1="0" x2="0" y2="0" style={{ display: 'none' }} stroke="#f2c14e" strokeWidth="3" strokeDasharray="3 5"><title>Prévia do alinhamento; o equipamento ainda não foi movido</title></line>}
          </svg>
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
        <aside style={{ ...ui.rightPanel, position: compact ? 'absolute' : 'relative', top: compact ? 0 : undefined, bottom: compact ? 0 : undefined, right: 0, zIndex: 3, width: compact ? 'min(280px, 78vw)' : rightPanelWidth, display: (editMode || selected) && (!compact || showInspectorPanel || !editMode) ? 'block' : 'none' }} aria-label="Propriedades e simulação">
          {!compact && <label style={ui.field}>Largura do inspetor · {rightPanelWidth}px<input aria-label="Largura do painel direito" type="range" min="220" max="440" step="10" value={rightPanelWidth} onChange={(event) => setRightPanelWidth(Number(event.currentTarget.value))} /></label>}
          <h2 style={{ ...ui.title, display: 'flex', alignItems: 'center' }}><span style={{ flex: 1 }}>Inspeção</span>{!compact && <button type="button" style={ui.button} aria-label="Recolher painel direito" onClick={() => setRightCollapsed(true)}>›</button>}</h2>
          {editMode && <section aria-label="Editor de conexões" style={{ marginBottom: 14, paddingBottom: 12, borderBottom: `1px solid ${dark ? '#30414f' : '#c9d4dc'}` }}>
            <h3 style={ui.title}>Conexões ({(scene.connections ?? []).length})</h3>
            <label style={ui.field}>Porta inicial<select aria-label="Porta inicial" style={ui.input} value={connectionFrom} onChange={(event) => setConnectionFrom(event.currentTarget.value)}><option value="">Selecione equipamento e porta</option>{connectionPortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label style={ui.field}>Porta final<select aria-label="Porta final" style={ui.input} value={connectionTo} onChange={(event) => setConnectionTo(event.currentTarget.value)}><option value="">Selecione equipamento e porta</option>{connectionPortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <div style={{ display: 'flex', gap: 5, marginBottom: 8, flexWrap: 'wrap' }}><button type="button" style={ui.button} onClick={previewPortAlignment}>Pré-visualizar alinhamento</button>{alignmentPreview && <><button type="button" style={ui.button} onClick={confirmPortAlignment}>Confirmar alinhamento</button><button type="button" style={ui.button} onClick={() => { setAlignmentPreview(undefined); setMessage('Prévia cancelada; a cena não foi alterada.'); }}>Cancelar prévia</button></>}<button type="button" style={ui.button} onClick={saveConnection}>{editingConnectionId ? 'Salvar edição' : 'Conectar portas'}</button>{editingConnectionId && <button type="button" style={ui.button} onClick={() => {setEditingConnectionId(undefined); setConnectionFrom(''); setConnectionTo('');}}>Cancelar</button>}</div>
            <p style={{ margin: '5px 0 8px', color: dark ? '#91a5b2' : '#637682' }}>As ligações são visuais e ficam no JSON da cena. Não propagam vazão, pressão nem comandos.</p>
            {(scene.connections ?? []).map((connection) => {
              const from = scene.objects.find((object) => object.id === connection.from.objectId);
              const to = scene.objects.find((object) => object.id === connection.to.objectId);
              return <div key={connection.id} style={{ display: 'flex', gap: 5, alignItems: 'center', marginBottom: 5 }}><button type="button" style={{ ...ui.rowButton, flex: 1, margin: 0 }} aria-label={`Editar conexão ${from?.name ?? 'ausente'} para ${to?.name ?? 'ausente'}`} onClick={() => editConnection(connection)}>{from?.name ?? 'Equipamento ausente'}:{connection.from.portId} ↔ {to?.name ?? 'Equipamento ausente'}:{connection.to.portId}</button><button type="button" style={ui.button} aria-label="Remover conexão" onClick={() => removeConnection(connection.id)}>×</button></div>;
            })}
          </section>}
          {selected ? <>
            <label style={ui.field}>Nome<input style={ui.input} value={selected.name} maxLength={120} onChange={(event) => updateSelected({ name: event.currentTarget.value })} /></label>
            <div style={{ ...ui.field, marginBottom: 12 }}><strong>{definitionFor(selected.type).label}</strong><span>{definitionFor(selected.type).description}</span></div>
            {definitionFor(selected.type).properties.length > 0 && <fieldset style={{ margin: '10px 0', padding: 8, border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 5 }}><legend>Geometria e propriedades</legend>{definitionFor(selected.type).properties.map((property) => <label key={property.id} style={ui.field}>{property.label}{property.unit ? ` (${property.unit})` : ''}<input aria-label={property.label} type="number" min={property.min} max={property.max} step="any" style={ui.input} value={Number(selected.parameters?.[property.id] ?? ((property.min + property.max) / 2))} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= property.min && value <= property.max) {updateSelected({ parameters: { ...selected.parameters, [property.id]: value } });} }} /></label>)}</fieldset>}
            {definitionFor(selected.type).ports && <details><summary>Portas de conexão (visualização)</summary>{definitionFor(selected.type).ports!.map((port) => <div key={port.id} style={{ ...ui.field, marginTop: 5 }}>{port.label} · {port.kind} · XYZ {port.position.map((part) => part.toFixed(2)).join(', ')}{port.diameter ? ` · Ø ${port.diameter} m ilustrativo` : ''}</div>)}</details>}
            <label style={ui.field}>Biblioteca de materiais<select aria-label="Material" style={ui.input} value={selected.materialPreset ?? 'painted-steel'} onChange={(event) => updateSelected({ materialPreset: event.currentTarget.value as SceneObjectDocument['materialPreset'] })}>{EQUIPMENT_MATERIALS.map((material) => <option key={material.id} value={material.id}>{material.label}</option>)}</select></label>
            <label style={ui.field}>Cor de base<input aria-label="Cor de base" type="color" style={{ ...ui.input, height: 34, padding: 2 }} value={selected.color} onChange={(event) => updateSelected({ color: event.currentTarget.value })} /></label>
            {(['position', 'rotation', 'scale'] as const).map((property) => <fieldset key={property} style={{ margin: '10px 0', padding: '8px 7px', border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 5 }}><legend style={{ color: dark ? '#aebdca' : '#586a75' }}>{property === 'position' ? 'Posição XYZ' : property === 'rotation' ? 'Rotação XYZ' : 'Escala XYZ'}</legend><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>{(['x', 'y', 'z'] as const).map((axis) => <label key={axis} style={ui.field}>{axis.toUpperCase()}<input style={ui.input} type="number" step={property === 'rotation' ? 0.1 : 0.1} value={Number(selected[property][axis].toFixed(3))} onChange={(event) => updateSelected({ [property]: { ...selected[property], [axis]: Number(event.currentTarget.value) } } as Partial<SceneObjectDocument>)} /></label>)}</div></fieldset>)}
            <div style={{ display: 'flex', gap: 6 }}><button type="button" style={ui.button} onClick={duplicateSelected}>Duplicar</button><button type="button" style={{ ...ui.button, color: '#ff9e94' }} onClick={deleteSelected}>Excluir</button></div>
            <h3 style={{ ...ui.title, marginTop: 18 }}>Vínculos de animação</h3>
            {selected.bindings.map((binding) => <div key={`${binding.property}-${binding.field}`} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6, alignItems: 'center', marginBottom: 6, color: dark ? '#aebdca' : '#586a75' }}><span>{binding.property} ← {binding.source?.pointName ?? binding.field}{binding.source?.engineeringUnit ? ` · ${binding.source.engineeringUnit}` : ''}<small style={{ display: 'block' }}>{onlineSamples[binding.field] ? `${String(onlineSamples[binding.field].value ?? 'Sem dados')} · qualidade ${onlineSamples[binding.field].quality} · ${onlineSamples[binding.field].timestamp ?? 'sem timestamp'}` : dataMode === 'simulation' ? 'Fonte simulada local' : 'Aguardando amostra'}</small></span><button type="button" aria-label={`Remover vínculo ${binding.property}`} style={ui.button} onClick={() => removeBinding(binding)}>Remover</button></div>)}
            <h4 style={{ margin: '12px 0 6px' }}>Vinculação de dados</h4>
            <label style={ui.field}>Propriedade de destino<select aria-label="Propriedade de destino" style={ui.input} value={definitionFor(selected.type).bindings.includes(bindingProperty) ? bindingProperty : definitionFor(selected.type).bindings[0]} onChange={(event) => setBindingProperty(event.currentTarget.value as SceneBindingProperty)}>{definitionFor(selected.type).bindings.map((property) => <option key={property} value={property}>{property}</option>)}</select></label>
            <label style={ui.field}>Transformação<select aria-label="Transformação" style={ui.input} value={bindingOperation} onChange={(event) => setBindingOperation(event.currentTarget.value as NonNullable<SceneBinding['operation']>)}><option value="linear">Fator e offset</option><option value="direct">Valor direto</option><option value="multiply">Multiplicar</option><option value="divide">Dividir</option><option value="clamp">Limitar faixa</option><option value="map">Mapear valores</option></select></label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}><label style={ui.field}>Fator<input aria-label="Fator de conversão" type="number" style={ui.input} value={bindingFactor} onChange={(event) => setBindingFactor(Number(event.currentTarget.value))} /></label><label style={ui.field}>Offset<input aria-label="Offset de conversão" type="number" style={ui.input} value={bindingOffset} onChange={(event) => setBindingOffset(Number(event.currentTarget.value))} /></label><label style={ui.field}>Mínimo<input aria-label="Mínimo visual" type="number" style={ui.input} value={bindingMinimum} onChange={(event) => setBindingMinimum(event.currentTarget.value)} /></label><label style={ui.field}>Máximo<input aria-label="Máximo visual" type="number" style={ui.input} value={bindingMaximum} onChange={(event) => setBindingMaximum(event.currentTarget.value)} /></label></div>
            <label style={ui.field}>Dado inválido<select aria-label="Comportamento para dado inválido" style={ui.input} value={bindingOnInvalid} onChange={(event) => setBindingOnInvalid(event.currentTarget.value as SceneBinding['onInvalid'])}><option value="hold">Manter último valor</option><option value="stop">Parar animação</option></select></label>
            <label style={ui.field}>Mapa de estados (JSON)<textarea aria-label="Mapa de estados JSON" style={{ ...ui.input, minHeight: 56, resize: 'vertical' }} value={bindingStateMapText} onChange={(event) => setBindingStateMapText(event.currentTarget.value)} /></label>
            <label style={ui.field}>Comparação<select aria-label="Operador de comparação" style={ui.input} value={bindingCompareOperator} onChange={(event) => setBindingCompareOperator(event.currentTarget.value as typeof bindingCompareOperator)}><option value="none">Sem comparação</option><option value="lt">Menor que</option><option value="lte">Menor ou igual</option><option value="gt">Maior que</option><option value="gte">Maior ou igual</option><option value="eq">Igual</option><option value="between">Entre</option></select></label>
            {bindingCompareOperator !== 'none' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}><label style={ui.field}>Valor de comparação<input aria-label="Valor de comparação" type="number" style={ui.input} value={bindingCompareValue} onChange={(event) => setBindingCompareValue(event.currentTarget.value)} /></label>{bindingCompareOperator === 'between' && <label style={ui.field}>Limite superior<input aria-label="Limite superior da comparação" type="number" style={ui.input} value={bindingCompareUpper} onChange={(event) => setBindingCompareUpper(event.currentTarget.value)} /></label>}</div>}
            <div style={{ fontSize: 10, marginBottom: 6, color: dark ? '#9cadb9' : '#5e707c' }}>Data Source: PI padrão configurado no Grafana; consulta usa a sessão e permissões existentes.</div>
            <PiPointSearch enabled onSelect={bindPiPoint} />
            {dataMode === 'simulation' && <><label style={ui.field}>Dado simulado<select style={ui.input} value={bindingField} onChange={(event) => setBindingField(event.currentTarget.value)}>{['lineSpeed','temperature','alarm','liquidLevel','materialLevel','flowRate','flowDirection','flowSpeed','flowVisible','valveOpening','pistonExtension','fanSpeed','pressure','vibration','current','loadWeight','bridgePosition','trolleyPosition','hookHeight','signalState','materialTemperature'].map((field) => <option key={field} value={field}>{field}</option>)}</select></label><button type="button" style={ui.button} onClick={addBinding}>Adicionar vínculo simulado</button></>}
          </> : <p style={{ color: dark ? '#8fa1ae' : '#70828e' }}>Selecione um equipamento no cenário ou na hierarquia.</p>}
          {dataMode === 'simulation' && <><h2 style={{ ...ui.title, marginTop: 22 }}>Dados da demonstração</h2>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '7px 12px', marginBottom: 12 }}><span>Velocidade de linha</span><strong>{Number(samples.lineSpeed.value).toFixed(1)} m/min</strong><span>Temperatura do forno</span><strong>{Number(samples.temperature.value).toFixed(0)} °C</strong><span>Estado</span><strong style={{ color: simulation.failed ? '#ff7777' : '#75d49a' }}>{simulation.failed ? 'ALARME' : 'NORMAL'}</strong><span>Qualidade</span><strong>Desconhecida</strong></div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}><button type="button" style={ui.button} onClick={toggleSimulation}>{simulation.playing ? 'Pausar' : 'Iniciar'}</button><button type="button" style={ui.button} onClick={resetSimulation}>Reiniciar</button></div>
          <label style={ui.field}>Velocidade da linha: {simulation.speed.toFixed(1)}×<input aria-label="Velocidade da linha" type="range" min="0.2" max="2" step="0.1" value={simulation.speed} onChange={(event) => setSimulation((current) => ({ ...current, speed: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Temperatura: {simulation.temperature.toFixed(0)} °C<input aria-label="Temperatura do forno" type="range" min="650" max="1050" step="10" value={simulation.temperature} onChange={(event) => setSimulation((current) => ({ ...current, temperature: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Nível: {simulation.level.toFixed(0)} %<input aria-label="Nível simulado" type="range" min="0" max="100" value={simulation.level} onChange={(event) => setSimulation((current) => ({ ...current, level: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Vazão: {simulation.flowRate.toFixed(1)} (unidade demonstrativa)<input aria-label="Vazão simulada" type="range" min="0" max="100" value={simulation.flowRate} onChange={(event) => setSimulation((current) => ({ ...current, flowRate: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Velocidade do ventilador: {simulation.fanSpeed.toFixed(1)}×<input aria-label="Velocidade simulada do ventilador" type="range" min="0" max="2" step="0.1" value={simulation.fanSpeed} onChange={(event) => setSimulation((current) => ({ ...current, fanSpeed: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Pressão demonstrativa: {simulation.pressure.toFixed(1)} (sem unidade industrial)<input aria-label="Pressão simulada" type="range" min="0" max="10" step="0.1" value={simulation.pressure} onChange={(event) => setSimulation((current) => ({ ...current, pressure: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Abertura da válvula: {simulation.valveOpening.toFixed(0)} %<input aria-label="Abertura de válvula simulada" type="range" min="0" max="100" value={simulation.valveOpening} onChange={(event) => setSimulation((current) => ({ ...current, valveOpening: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Extensão do cilindro: {simulation.pistonExtension.toFixed(2)} m fictícios<input aria-label="Extensão simulada do cilindro" type="range" min="0" max="1.4" step="0.05" value={simulation.pistonExtension} onChange={(event) => setSimulation((current) => ({ ...current, pistonExtension: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Posição da ponte: {simulation.bridgePosition.toFixed(1)} m fictícios<input aria-label="Posição simulada da ponte" type="range" min="-3" max="3" step="0.1" value={simulation.bridgePosition} onChange={(event) => setSimulation((current) => ({ ...current, bridgePosition: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Posição do carro: {simulation.trolleyPosition.toFixed(1)} m fictícios<input aria-label="Posição simulada do carro" type="range" min="-2.5" max="2.5" step="0.1" value={simulation.trolleyPosition} onChange={(event) => setSimulation((current) => ({ ...current, trolleyPosition: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Altura do gancho: {simulation.hookHeight.toFixed(1)} m fictícios<input aria-label="Altura simulada do gancho" type="range" min="0" max="1.5" step="0.1" value={simulation.hookHeight} onChange={(event) => setSimulation((current) => ({ ...current, hookHeight: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Peso demonstrativo da carga: {simulation.loadWeight.toFixed(0)} kg fictícios<input aria-label="Peso simulado da carga" type="range" min="0" max="10000" step="100" value={simulation.loadWeight} onChange={(event) => setSimulation((current) => ({ ...current, loadWeight: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Estado da torre<select aria-label="Estado simulado da torre" style={ui.input} value={simulation.signalState} onChange={(event) => setSimulation((current) => ({ ...current, signalState: event.currentTarget.value }))}><option value="green">Normal</option><option value="attention">Atenção</option><option value="alarm">Alarme</option></select></label>
          <label style={ui.rowButton}><input type="checkbox" checked={simulation.badQuality} onChange={(event) => setSimulation((current) => ({ ...current, badQuality: event.currentTarget.checked }))} /> Simular Bad Quality</label>
          <label style={ui.rowButton}><input type="checkbox" checked={simulation.disconnected} onChange={(event) => setSimulation((current) => ({ ...current, disconnected: event.currentTarget.checked }))} /> Simular perda de comunicação</label>
          <div style={{ display: 'flex', gap: 6 }}><button type="button" style={ui.button} onClick={() => setSimulation((current) => ({ ...current, failed: true }))}>Simular falha</button><button type="button" style={ui.button} onClick={() => setSimulation((current) => ({ ...current, failed: false }))}>Normalizar</button></div></>}
        </aside>
      </div>
      <footer style={ui.status}><span>Objetos: {metrics.objectCount}</span><span style={{ marginLeft: 12 }}>Selecionados: {selectedIds.length}</span>{selected && <span style={{ marginLeft: 12 }}>XYZ: {selected.position.x.toFixed(2)}, {selected.position.y.toFixed(2)}, {selected.position.z.toFixed(2)}</span>}<span style={{ marginLeft: 12 }}>Bindings: {sceneBindings.length}</span><span style={{ marginLeft: 12 }}>Tags únicas: {new Set(sceneBindings.filter((binding) => binding.source).map((binding) => `${binding.source?.dataSourceUid}/${binding.source?.serverPath}/${binding.source?.pointName}`)).size}</span><span style={{ marginLeft: 12 }}>Válidos: {validSampleCount}</span><span style={{ marginLeft: 12 }}>Qualidade desconhecida: {unknownQualityCount}</span><span style={{ marginLeft: 12 }}>Inválidos: {invalidSampleCount}</span><span style={{ marginLeft: 12 }}>Desatualizados: {staleSampleCount}</span><span style={{ marginLeft: 12 }}>Origem: {dataMode === 'simulation' ? 'fictícia' : 'PI/Grafana'}</span><span style={{ marginLeft: 12 }}>Atualização: {lastSampleUpdate ? new Date(lastSampleUpdate).toLocaleTimeString() : '—'}</span><span style={{ marginLeft: 12 }}>FPS: {metrics.fps}</span><span style={{ marginLeft: 12 }}>Frame: {metrics.frameTimeMs.toFixed(1)} ms</span>{metrics.firstRenderMs !== undefined && <span style={{ marginLeft: 12 }}>1º frame: {metrics.firstRenderMs.toFixed(0)} ms</span>}<span style={{ marginLeft: 12 }}>Draw calls: {metrics.drawCalls}</span><span style={{ marginLeft: 12 }}>Triângulos: {metrics.triangles}</span><span style={{ marginLeft: 12 }}>Geometrias: {metrics.geometries}</span><span style={{ marginLeft: 12 }}>Materiais: {metrics.materials}</span>{metrics.heapBytes !== undefined && <span style={{ marginLeft: 12 }}>Heap JS: {(metrics.heapBytes / 1024 / 1024).toFixed(1)} MiB</span>}<span style={{ marginLeft: 12 }}>{dataError || message || 'Editor visual • Three.js/WebGL'}</span></footer>
    </div>
  );
}
