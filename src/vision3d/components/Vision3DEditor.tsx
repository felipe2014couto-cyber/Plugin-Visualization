import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EngineMetrics, SceneEngine, TransformMode } from '../engine/SceneEngine';
import type { RuntimePatch } from '../programming/ProgrammingRuntime';
import { validateCustomModel, type CustomModelDescription, type ModelAnimation, type ModelParameterDefinition, type ModelParameterProperty, type ModelPortDefinition } from '../programming/CustomModel';
import { DEFAULT_PROGRAMMING_DRAFT } from '../programming/ProgrammingDraft';
import type { GraphicsQualityProfile } from '../engine/GraphicsQuality';
import { SceneHistory } from '../scene/SceneHistory';
import { descendantObjectIds, groupObjects, isObjectLocked, moveObjectsToLayer, normalizeSceneStructure, setGroupState, setLayerState, toggleObjectSelection, ungroupScene } from '../scene/SceneStructure';
import { createDefaultScene, createEmptyScene, createSceneObject, DEFAULT_SCENE_ENVIRONMENT, type DataReadBinding, type EquipmentType, type OperationalPropertyDocument, type OperationalPropertyPiBinding, type OperationalPropertyType, type OperationalPropertyValue, type SceneBinding, type SceneBindingProperty, type SceneConnection, type SceneConnectionEndpoint, type SceneDocument, type SceneEnvironment, type SceneObjectDocument, type ScenePipeRoute, type SceneProgrammingDraft, type Vector3Value } from '../scene/SceneDocument';
import { deserializeScene, serializeScene, validateSceneDocument } from '../scene/SceneSerializer';
import { createMockSceneSamples } from '../data/MockDataProvider';
import { PiPointSearch } from '../../pi/PiPointSearch';
import { createPiPointBinding } from '../../pi/piPointBinding';
import type { PiPointSearchResult } from '../../pi/piDataSource';
import { DataSubscriptionManager } from '../data/DataSubscriptionManager';
import { valueToDisplayText } from '../data/DataNormalizer';
import { getOperationalPropertyReadRequests, operationalPropertyRuntimeKey, operationalPropertyStatusLabel, updateOperationalPropertyRuntime, type OperationalPropertyRuntimeState } from '../data/OperationalPropertyRuntime';
import { loadPiSamples } from '../data/GrafanaDataAdapter';
import { EQUIPMENT_ANIMATION_SUBPARTS, EQUIPMENT_CATEGORIES, EQUIPMENT_REGISTRY, filterEquipmentDefinitions, type EquipmentAnimationSubpart, type EquipmentCategory } from '../equipment/EquipmentRegistry';
import { createSceneExample, SCENE_EXAMPLES, type SceneExampleId } from '../scene/SceneExamples';
import { evaluatePortCompatibility } from '../equipment/ConnectionRules';
import { EQUIPMENT_MATERIALS } from '../equipment/MaterialLibrary';
import { calculatePortAlignment, type PortAlignmentResult } from '../equipment/PortAlignment';
import { alignByBounds, distributeByBounds, duplicateSceneObjectsAt, type EditAxis } from '../scene/SceneEditingTools';
import { getScenePivot, transformSceneObjects, type SceneTransformOperation } from '../scene/ScenePrecisionTools';
import { createSceneProject, deserializeSceneProject, SCENE_PROJECT_LIMITS, serializeSceneProject, validateSceneProject, type CustomComponentDefinition, type SceneProjectDocument } from '../scene/SceneProject';
import { getSceneObjectPorts } from '../scene/ScenePorts';
import { getProjectDraftKey, resolveProjectDraft, serializeProjectDraftEnvelope, type BrowserProjectDraft, type ProjectDraftStatus } from '../scene/ProjectDraftPersistence';
import { behaviorOutputToRuntimePatch, evaluateBehaviorRules, type BehaviorCondition, type BehaviorOperator, type SceneBehaviorRule } from '../behaviors/BehaviorRules';
import type { SceneAnimationDefinition } from '../behaviors/SceneAnimations';
import { createSceneMotionPreset, type SceneMotionPreset } from '../behaviors/SceneMotionPresets';

const Programming3DPanel = React.lazy(() => import('../programming/Programming3DPanel').then((module) => ({ default: module.Programming3DPanel })));

const LEGACY_STORAGE_KEY = 'pims-vision-3d-scene-v1';
const QUALITY_STORAGE_KEY = 'pims-vision-3d-quality-v1';
const EDITING_STORAGE_KEY = 'pims-vision-3d-editing-v1';
const initialQuality = (): GraphicsQualityProfile => {
  try {
    const saved = globalThis.localStorage?.getItem(QUALITY_STORAGE_KEY);
    return saved === 'economy' || saved === 'balanced' || saved === 'high' ? saved : 'automatic';
  } catch {return 'automatic';}
};
const definitionFor = (type: EquipmentType) => EQUIPMENT_REGISTRY.get(type)!;

function appendOrthogonalPoints(points: Vector3Value[], target: Vector3Value): Vector3Value[] {
  const start = points[points.length - 1];
  if (!start) {return [target];}
  const corners: Vector3Value[] = [
    { x: target.x, y: start.y, z: start.z },
    { x: target.x, y: start.y, z: target.z },
    target,
  ];
  return corners.filter((point, index) => {
    const previous = index === 0 ? start : corners[index - 1];
    return Math.hypot(point.x - previous.x, point.y - previous.y, point.z - previous.z) > 1e-4;
  });
}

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

function EquipmentThumbnail({ type, color, compact = false }: { type: EquipmentType; color: string; compact?: boolean }) {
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
  const size = compact ? 28 : 40;
  return <svg aria-label={`Miniatura ${definitionFor(type).label}`} role="img" viewBox="0 0 48 48" width={size} height={size} style={{ flex: `0 0 ${size}px`, borderRadius: 4, background: '#243541' }}>{shape}</svg>;
}

function CustomComponentThumbnail({ definition }: { definition: CustomModelDescription }) {
  const meshes = definition.nodes.filter((node) => node.kind === 'mesh' && node.geometry && node.material).slice(0, 12);
  return <svg aria-label={`Miniatura ${definition.name}`} role="img" viewBox="0 0 48 48" width={38} height={38} style={{ flex: '0 0 38px', borderRadius: 4, background: '#243541' }}>
    <path d="M4 39 24 10l20 29z" fill="none" stroke="#607987" strokeWidth="1" />
    {meshes.map((node) => {
      const geometry = node.geometry!;
      const x = Math.max(8, Math.min(40, 24 + node.position.x * 4));
      const y = Math.max(8, Math.min(40, 30 - node.position.y * 4 - node.position.z * 2));
      const radiusDiameter = geometry.radius !== undefined ? geometry.radius * 2 : 8;
      const width = Math.max(4, Math.min(22, (geometry.width ?? radiusDiameter) * node.scale.x * 5));
      const height = Math.max(4, Math.min(22, (geometry.height ?? radiusDiameter) * node.scale.y * 5));
      const color = node.material!.color;
      if (geometry.kind === 'cylinder' || geometry.kind === 'sphere' || geometry.kind === 'hemisphere' || geometry.kind === 'circle') {
        return <circle key={node.id} cx={x} cy={y} r={Math.max(2, Math.min(11, width / 2))} fill={color} stroke="#d7e3e9" strokeWidth=".7" />;
      }
      if (geometry.kind === 'cone') {return <path key={node.id} d={`M${x} ${y - height / 2} L${x + width / 2} ${y + height / 2} L${x - width / 2} ${y + height / 2} Z`} fill={color} stroke="#d7e3e9" strokeWidth=".7" />;}
      if (geometry.kind === 'torus' || geometry.kind === 'ring') {return <circle key={node.id} cx={x} cy={y} r={Math.max(2, Math.min(10, width / 2))} fill="none" stroke={color} strokeWidth="3" />;}
      return <rect key={node.id} x={x - width / 2} y={y - height / 2} width={width} height={height} rx="1" fill={color} stroke="#d7e3e9" strokeWidth=".7" />;
    })}
  </svg>;
}

interface Props {
  theme: 'dark' | 'light';
  active?: boolean;
  initialProject?: SceneProjectDocument;
  onProjectChange?: (project: SceneProjectDocument) => void;
  onDraftStatusChange?: (status: ProjectDraftStatus) => void;
  storageContextKey?: string;
  dashboardUid?: string;
  serverVersion?: number;
  projectLoadContextKey?: string;
  saving?: boolean;
}

const loadInitialProject = (serverProject: SceneProjectDocument | undefined, storageKey: string): SceneProjectDocument => {
  if (serverProject) {return deserializeSceneProject(JSON.stringify(serverProject));}
  try {
    return readBrowserProjectDraft(storageKey)?.project ?? createSceneProject(createDefaultScene());
  } catch {
    return createSceneProject(createDefaultScene());
  }
};

function readBrowserProjectDraft(storageKey: string): BrowserProjectDraft | undefined {
  let legacy = false;
  let raw = '';
  try {
    const contextual = globalThis.localStorage?.getItem(storageKey);
    const legacyRaw = contextual ? undefined : globalThis.localStorage?.getItem(LEGACY_STORAGE_KEY);
    legacy = !contextual;
    raw = contextual ?? legacyRaw ?? '';
    if (!raw) {return undefined;}
    const parsed = JSON.parse(raw) as { draftVersion?: unknown; project?: unknown; baseServerVersion?: unknown; baseServerFingerprint?: unknown };
    if (parsed?.draftVersion === 1 && parsed.project) {
      return {
        project: deserializeSceneProject(JSON.stringify(parsed.project)),
        ...(typeof parsed.baseServerVersion === 'number' ? { baseServerVersion: parsed.baseServerVersion } : {}),
        ...(typeof parsed.baseServerFingerprint === 'string' ? { baseServerFingerprint: parsed.baseServerFingerprint } : {}),
        legacy,
      };
    }
    return { project: deserializeSceneProject(raw), legacy };
  } catch {return { legacy, invalid: true, invalidRaw: raw };}
}

export function Vision3DEditor({ theme, active = true, initialProject: serverProject, onProjectChange, onDraftStatusChange, storageContextKey = 'context-unavailable', dashboardUid, serverVersion, projectLoadContextKey, saving = false }: Props) {
  const dark = theme !== 'light';
  const storageKey = getProjectDraftKey(storageContextKey, dashboardUid);
  const serverProjectRef = useRef(serverProject);
  serverProjectRef.current = serverProject;
  const canvasRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<SceneEngine>();
  const importRef = useRef<HTMLInputElement>(null);
  const projectInitial = useRef<SceneProjectDocument>();
  if (!projectInitial.current) {projectInitial.current = loadInitialProject(serverProject, storageKey);}
  const [project, setProject] = useState<SceneProjectDocument>(projectInitial.current);
  const [draftStatus, setDraftStatus] = useState<ProjectDraftStatus>('none');
  const [recoveryProject, setRecoveryProject] = useState<SceneProjectDocument>();
  const [invalidDraftRaw, setInvalidDraftRaw] = useState<string>();
  const localDraftConflictRef = useRef(false);
  const invalidDraftBaselineRef = useRef<string>();
  const skipProjectWriteRef = useRef(true);
  const lastDraftStorageKeyRef = useRef(storageKey);
  const protectedExistingDraftKeyRef = useRef<string>();
  const projectLoadKey = projectLoadContextKey ?? `${storageContextKey}:${dashboardUid ?? 'new'}`;
  const serverProjectFingerprint = serverProject ? serializeSceneProject(serverProject) : undefined;
  const loadOptionsRef = useRef({ storageKey, serverVersion, onProjectChange, onDraftStatusChange });
  loadOptionsRef.current = { storageKey, serverVersion, onProjectChange, onDraftStatusChange };
  const lastProjectLoadKeyRef = useRef('');
  const projectRef = useRef(project);
  const lastNotifiedProjectFingerprintRef = useRef<string>();
  const [activeSceneId, setActiveSceneId] = useState(project.activeSceneId);
  const startingScene = project.scenes.find((item) => item.id === project.activeSceneId) ?? createDefaultScene();
  const [scene, setScene] = useState<SceneDocument>(startingScene);
  const sceneRef = useRef(scene);
  const cameraCommitTimerRef = useRef<number>();
  const clearSceneTransientStateRef = useRef<() => void>(() => undefined);
  const historyRef = useRef<SceneHistory>();
  const sceneHistoriesRef = useRef(new Map<string, SceneHistory>());
  const projectImportRef = useRef<HTMLInputElement>(null);
  const componentImportRef = useRef<HTMLInputElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const topMenuRef = useRef<HTMLDetailsElement>();
  const idSequenceRef = useRef(0);
  if (!historyRef.current) {historyRef.current = new SceneHistory(normalizeSceneStructure(scene)); sceneHistoriesRef.current.set(scene.id, historyRef.current);}
  const [qualityProfile, setQualityProfile] = useState<GraphicsQualityProfile>(initialQuality);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [activeTool, setActiveTool] = useState<'select' | 'area' | 'translate' | 'rotate' | 'scale' | 'connect' | 'pipe' | 'frame' | 'workplane'>('select');
  const [labelMode, setLabelMode] = useState<'hidden' | 'selected' | 'compact' | 'operational' | 'complete'>(() => scene.showLabels === false ? 'hidden' : 'selected');
  const [showProgramming, setShowProgramming] = useState(false);
  const [programPreviewOffset, setProgramPreviewOffset] = useState(0);
  const [hasOpenedProgramming, setHasOpenedProgramming] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [copyBindingsOnDuplicate, setCopyBindingsOnDuplicate] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const [selectedCustomNodeId, setSelectedCustomNodeId] = useState<string>();
  const [expandedCustomNodes, setExpandedCustomNodes] = useState<string[]>([]);
  const [customNodeNameDraft, setCustomNodeNameDraft] = useState('');
  const [metrics, setMetrics] = useState<EngineMetrics>({ fps: 0, frameTimeMs: 0, objectCount: 0, drawCalls: 0, triangles: 0, geometries: 0, materials: 0 });
  const [simulation, setSimulation] = useState({ playing: true, speed: 1, temperature: 840, failed: false, level: 50, flowRate: 20, valveOpening: 40, pistonExtension: 0.45, fanSpeed: 0.8, pressure: 6, bridgePosition: 0, trolleyPosition: 0, hookHeight: 0.5, loadWeight: 0, signalState: 'green', badQuality: false, disconnected: false });
  const [animationPreviewMode, setAnimationPreviewMode] = useState<'running' | 'paused' | 'stopped'>('running');
  const dataMode = scene.dataMode ?? 'simulation';
  const [onlineSamples, setOnlineSamples] = useState<Record<string, ReturnType<typeof createMockSceneSamples>[string]>>({});
  const onlineSamplesRef = useRef<Record<string, ReturnType<typeof createMockSceneSamples>[string]>>({});
  const [operationalRuntime, setOperationalRuntime] = useState<OperationalPropertyRuntimeState>({});
  const [selectedOperationalPropertyId, setSelectedOperationalPropertyId] = useState('');
  const behaviorOverridePatchesRef = useRef<Record<string, RuntimePatch>>({});
  const behaviorTargetPatchesRef = useRef<Record<string, Record<string, RuntimePatch>>>({});
  const [operationalVectorAxis, setOperationalVectorAxis] = useState<'x' | 'y' | 'z'>('x');
  const [operationalOperation, setOperationalOperation] = useState<OperationalPropertyPiBinding['operation']>('linear');
  const [operationalFactor, setOperationalFactor] = useState(1);
  const [operationalOffset, setOperationalOffset] = useState(0);
  const [operationalInputMin, setOperationalInputMin] = useState('');
  const [operationalInputMax, setOperationalInputMax] = useState('');
  const [operationalOutputMin, setOperationalOutputMin] = useState('');
  const [operationalOutputMax, setOperationalOutputMax] = useState('');
  const [operationalDecimals, setOperationalDecimals] = useState(1);
  const [operationalRefreshMs, setOperationalRefreshMs] = useState(10000);
  const [operationalStaleMs, setOperationalStaleMs] = useState(60000);
  const [operationalFailurePolicy, setOperationalFailurePolicy] = useState<OperationalPropertyPiBinding['failurePolicy']>('hold-last');
  const [operationalFallbackDraft, setOperationalFallbackDraft] = useState('');
  const [operationalStateMapText, setOperationalStateMapText] = useState('{}');
  const [operationalTestResult, setOperationalTestResult] = useState<Record<string, { status: string; value: string; timestamp: string; quality: string }>>({});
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
  const [selectedExampleId, setSelectedExampleId] = useState<SceneExampleId>('steel');
  const [equipmentCategory, setEquipmentCategory] = useState<EquipmentCategory | 'all'>('all');
  const [libraryTab, setLibraryTab] = useState<'native' | 'custom' | 'favorites'>('native');
  const [connectionFrom, setConnectionFrom] = useState('');
  const [connectionTo, setConnectionTo] = useState('');
  const [alignmentPreview, setAlignmentPreview] = useState<{ from: [string, string]; to: [string, string]; result: PortAlignmentResult }>();
  const [editingConnectionId, setEditingConnectionId] = useState<string>();
  const [favorites, setFavorites] = useState<EquipmentType[]>(() => { try { return JSON.parse(localStorage.getItem('pims-vision-3d-favorites') ?? '[]') as EquipmentType[]; } catch { return []; } });
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<TransformMode>('translate');
  const [editMode, setEditMode] = useState(true);
  const [cameraViewName, setCameraViewName] = useState('Visão geral da planta');
  const [batchPosition, setBatchPosition] = useState({ x: 0, y: 0, z: 0 });
  const [batchRotationDegrees, setBatchRotationDegrees] = useState({ x: 0, y: 0, z: 0 });
  const [batchScale, setBatchScale] = useState({ x: 1, y: 1, z: 1 });
  const [uniformBatchScale, setUniformBatchScale] = useState(true);
  const [pivotMode, setPivotMode] = useState<'selection' | 'individual' | 'group' | 'custom'>('selection');
  const [customPivot, setCustomPivot] = useState({ x: 0, y: 0, z: 0 });
  const [batchPreviewBefore, setBatchPreviewBefore] = useState<SceneDocument>();
  const cancelBatchPreviewRef = useRef<() => void>(() => undefined);
  const [compact, setCompact] = useState(() => window.innerWidth < 900);
  const [showLibraryPanel, setShowLibraryPanel] = useState(false);
  const [showInspectorPanel, setShowInspectorPanel] = useState(false);
  const [leftPanelWidth, setLeftPanelWidth] = useState(230);
  const [rightPanelWidth, setRightPanelWidth] = useState(300);
  const [connectionToolActive, setConnectionToolActive] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [leftPanelTab, setLeftPanelTab] = useState<'library' | 'scene' | 'layers'>('library');
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const panelsBeforeProgramming = useRef<{ leftCollapsed: boolean; rightCollapsed: boolean }>();
  const [areaSelection, setAreaSelection] = useState(false);
  const [areaSelectionMode, setAreaSelectionMode] = useState<'center' | 'intersect' | 'contain'>('center');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [portSnapEnabled, setPortSnapEnabled] = useState(true);
  const [portSnapRadius, setPortSnapRadius] = useState(0.35);
  const [portSnapMessage, setPortSnapMessage] = useState('');
  const [pipeToolActive, setPipeToolActive] = useState(false);
  const [selectedPipeId, setSelectedPipeId] = useState<string>();
  const selectedPipe = scene.pipes?.find((route) => route.id === selectedPipeId);
  const cancelPipeDraftRef = useRef<() => void>(() => undefined);
  const [pipeDraftPoints, setPipeDraftPoints] = useState<Vector3Value[]>([]);
  const [pipeFrom, setPipeFrom] = useState('');
  const [pipeTo, setPipeTo] = useState('');
  const [pipeDiameter, setPipeDiameter] = useState(0.2);
  const [pipeColor, setPipeColor] = useState('#477f98');
  const [pipeOpacity, setPipeOpacity] = useState(0.9);
  const [pipeMaterial, setPipeMaterial] = useState<ScenePipeRoute['material']>('steel');
  const [pipeRouting, setPipeRouting] = useState<'manual' | 'orthogonal'>('manual');
  const [pipeName, setPipeName] = useState('Tubulação nova');
  const [positionStep, setPositionStep] = useState(0.25);
  const [rotationStep, setRotationStep] = useState(15);
  const [scaleStep, setScaleStep] = useState(0.1);
  const [transformSpace, setTransformSpace] = useState<'world' | 'local'>('world');
  const [sequenceCopies, setSequenceCopies] = useState(5);
  const [sequenceSpacing, setSequenceSpacing] = useState(1.5);
  const [sequenceAxis, setSequenceAxis] = useState<EditAxis>('x');
  const [arrangeAxis, setArrangeAxis] = useState<EditAxis>('x');
  const [placementCoordinates, setPlacementCoordinates] = useState<string>();
  const [collisionMode, setCollisionMode] = useState<'off' | 'warn' | 'block'>('warn');
  const [placementCollisionNames, setPlacementCollisionNames] = useState<string[]>([]);
  const placementCoordinatesUpdatedAt = useRef(0);
  const [transformDrafts, setTransformDrafts] = useState<Record<string, string>>({});
  const clipboardRef = useRef<{ scene: SceneDocument; ids: string[] }>();
  const selected = scene.objects.find((object) => object.id === selectedId);
  const behaviorState = useMemo(() => evaluateBehaviorRules(scene.objects, operationalRuntime), [scene.objects, operationalRuntime]);
  const selectedOperationalProperty = selected?.operationalProperties?.find((property) => property.id === selectedOperationalPropertyId);
  const selectedOperationalBinding = selectedOperationalProperty?.type === 'vector'
    ? selectedOperationalProperty.vectorBindings?.[operationalVectorAxis]
    : selectedOperationalProperty?.binding;
  useEffect(() => {
    if (!selectedOperationalProperty) {return;}
    const binding = selectedOperationalBinding;
    setOperationalOperation(binding?.operation ?? 'linear');
    setOperationalFactor(binding?.factor ?? 1);
    setOperationalOffset(binding?.offset ?? 0);
    setOperationalInputMin(binding?.inputMinimum === undefined ? '' : String(binding.inputMinimum));
    setOperationalInputMax(binding?.inputMaximum === undefined ? '' : String(binding.inputMaximum));
    setOperationalOutputMin(binding?.outputMinimum === undefined ? '' : String(binding.outputMinimum));
    setOperationalOutputMax(binding?.outputMaximum === undefined ? '' : String(binding.outputMaximum));
    setOperationalDecimals(binding?.decimals ?? 1);
    setOperationalRefreshMs(binding?.refreshIntervalMs ?? 10_000);
    setOperationalStaleMs(binding?.staleAfterMs ?? 60_000);
    setOperationalFailurePolicy(binding?.failurePolicy ?? 'hold-last');
    setOperationalFallbackDraft(String(binding?.fallback ?? (selectedOperationalProperty.type === 'vector' ? (selectedOperationalProperty.initialValue as Vector3Value)[operationalVectorAxis] : selectedOperationalProperty.initialValue)));
    setOperationalStateMapText(JSON.stringify(binding?.stateMap ?? {}, null, 2));
  }, [selectedOperationalProperty, selectedOperationalBinding, operationalVectorAxis]);
  const selectedOperationalProperties = selected?.operationalProperties;
  useEffect(() => {
    if (!selectedOperationalProperties) {return;}
    if (selectedOperationalPropertyId && selectedOperationalProperties.some((property) => property.id === selectedOperationalPropertyId)) {return;}
    const next = selectedOperationalProperties.find((property) => property.origin === 'pi')?.id ?? '';
    setSelectedOperationalPropertyId(next);
  }, [selectedOperationalProperties, selectedOperationalPropertyId]);
  const selectedCustomNode = selected?.customModel?.nodes.find((node) => node.id === selectedCustomNodeId);
  const selectedObjects = scene.objects.filter((object) => selectedIds.includes(object.id));
  const selectionHasPorts = selectedObjects.some((object) => getSceneObjectPorts(object).length > 0);
  const selectionHasPipe = (scene.pipes ?? []).some((route) => [route.from?.objectId, route.to?.objectId].some((id) => id && selectedIds.includes(id)));
  const canUndo = historyRef.current?.canUndo ?? false;
  const canRedo = historyRef.current?.canRedo ?? false;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(EDITING_STORAGE_KEY) ?? '{}') as Partial<{ snapEnabled: boolean; positionStep: number; rotationStep: number; scaleStep: number; transformSpace: 'world' | 'local'; areaSelectionMode: 'center' | 'intersect' | 'contain'; leftPanelWidth: number; rightPanelWidth: number }>;
      if (typeof saved.leftPanelWidth === 'number') {setLeftPanelWidth(Math.max(190, Math.min(420, saved.leftPanelWidth)));}
      if (typeof saved.rightPanelWidth === 'number') {setRightPanelWidth(Math.max(230, Math.min(480, saved.rightPanelWidth)));}
      if (typeof saved.snapEnabled === 'boolean') {setSnapEnabled(saved.snapEnabled);}
      if (typeof saved.positionStep === 'number' && saved.positionStep > 0) {setPositionStep(saved.positionStep);}
      if (typeof saved.rotationStep === 'number' && saved.rotationStep > 0) {setRotationStep(saved.rotationStep);}
      if (typeof saved.scaleStep === 'number' && saved.scaleStep > 0) {setScaleStep(saved.scaleStep);}
      if (saved.transformSpace === 'local' || saved.transformSpace === 'world') {setTransformSpace(saved.transformSpace);}
      if (saved.areaSelectionMode === 'center' || saved.areaSelectionMode === 'intersect' || saved.areaSelectionMode === 'contain') {setAreaSelectionMode(saved.areaSelectionMode);}
    } catch { /* preferências inválidas são ignoradas */ }
  }, []);
  useEffect(() => {
    engineRef.current?.setSnapping(snapEnabled, positionStep, rotationStep, scaleStep);
    engineRef.current?.setTransformSpace(transformSpace);
    engineRef.current?.setAreaSelectionMode(areaSelectionMode);
    engineRef.current?.setPortSnapOptions(portSnapEnabled, portSnapRadius);
    try {localStorage.setItem(EDITING_STORAGE_KEY, JSON.stringify({ snapEnabled, positionStep, rotationStep, scaleStep, transformSpace, areaSelectionMode, leftPanelWidth, rightPanelWidth }));} catch { /* armazenamento local opcional */ }
  }, [snapEnabled, positionStep, rotationStep, scaleStep, transformSpace, areaSelectionMode, portSnapEnabled, portSnapRadius, leftPanelWidth, rightPanelWidth]);
  const samples = useMemo(() => createMockSceneSamples(scene.objects, { ...simulation, timeSeconds: Date.now() / 1000, lineSpeed: simulation.speed * 42 }), [simulation, scene.objects]);
  const sceneBindings = useMemo(() => scene.objects.flatMap((object) => object.bindings), [scene.objects]);
  const operationalReadRequests = useMemo(() => getOperationalPropertyReadRequests(scene.objects), [scene.objects]);
  const readBindings = useMemo<DataReadBinding[]>(() => [...sceneBindings, ...operationalReadRequests], [sceneBindings, operationalReadRequests]);
  const bindingSignature = useMemo(() => JSON.stringify(readBindings), [readBindings]);
  const objectSignature = useMemo(() => scene.objects.map((object) => object.id).join('|'), [scene.objects]);
  const connectionSignature = JSON.stringify(scene.connections ?? []);
  const displayedSamples = dataMode === 'simulation' ? Object.values(samples) : Object.values(onlineSamples);
  const validSampleCount = displayedSamples.filter((sample) => sample.updateState === 'current' && sample.quality === 'good').length;
  const unknownQualityCount = displayedSamples.filter((sample) => sample.updateState === 'current' && sample.quality === 'unknown').length;
  const invalidSampleCount = displayedSamples.filter((sample) => sample.updateState === 'error' || sample.updateState === 'no-data' || sample.quality === 'bad').length;
  const staleSampleCount = displayedSamples.filter((sample) => sample.updateState === 'stale').length;
  const lastSampleUpdate = displayedSamples.map((sample) => sample.queriedAt).filter((value): value is string => Boolean(value)).sort().slice(-1)[0];
  const uniqueReadTags = new Set(readBindings.filter((binding) => binding.source).map((binding) => `${binding.source?.dataSourceUid}\u0000${binding.source?.serverPath}\u0000${binding.source?.pointName}`)).size;
  const uniqueOperationalTags = new Set(operationalReadRequests.map((request) => `${request.source?.dataSourceUid}\u0000${request.source?.serverPath}\u0000${request.source?.pointName}`)).size;
  const operationalStatuses = Object.values(operationalRuntime);
  const operationalBadCount = operationalStatuses.filter((item) => item.status === 'bad-quality').length;
  const operationalStaleCount = operationalStatuses.filter((item) => item.status === 'stale').length;
  const operationalConversionErrors = operationalStatuses.filter((item) => item.status === 'conversion-error').length;

  useEffect(() => {
    const liveKeys = new Set(scene.objects.flatMap((object) => (object.operationalProperties ?? []).map((property) => operationalPropertyRuntimeKey(object.id, property.id))));
    setOperationalRuntime((current) => Object.fromEntries(Object.entries(current).filter(([key]) => liveKeys.has(key))));
  }, [scene.objects]);

  useEffect(() => {
    subscriptionRef.current.stop();
    onlineSamplesRef.current = {};
    setOnlineSamples({});
    setOperationalRuntime(updateOperationalPropertyRuntime(sceneRef.current.objects, dataMode, {}));
    if (!active) {return undefined;}
    setDataError('');
    if (dataMode === 'simulation') {
      setOnlineSamples({});
      return undefined;
    }
    const bindings = JSON.parse(bindingSignature) as DataReadBinding[];
    if (!bindings.some((binding) => binding.source)) {
      setOnlineSamples({});
      setDataError('Nenhuma tag vinculada. Pesquise e vincule uma tag no inspetor.');
      return undefined;
    }
    const historical = Date.parse(historicalAt);
    return subscriptionRef.current.subscribe(bindings, dataMode, scene.pollingIntervalMs ?? 10_000,
      (next) => {
        setDataError('');
        const merged = { ...onlineSamplesRef.current, ...next };
        onlineSamplesRef.current = merged;
        setOnlineSamples(merged);
        setOperationalRuntime((current) => updateOperationalPropertyRuntime(sceneRef.current.objects, dataMode, merged, current));
      },
      (error) => {
        const failedAt = new Date().toISOString();
        const failed = Object.fromEntries(bindings.filter((binding) => binding.source).map((binding) => [binding.field, { id: binding.field, value: null, valueType: 'null' as const, timestamp: null, queriedAt: failedAt, quality: 'unknown' as const, updateState: 'error' as const, source: 'pi' as const, error: error.message }]));
        onlineSamplesRef.current = { ...onlineSamplesRef.current, ...failed };
        setOnlineSamples(onlineSamplesRef.current);
        setOperationalRuntime((current) => updateOperationalPropertyRuntime(sceneRef.current.objects, dataMode, onlineSamplesRef.current, current));
        setDataError(error.message || 'Falha ao consultar o Data Source.');
      },
      dataMode === 'historical' ? { at: Number.isFinite(historical) ? historical : Date.now() } : undefined);
  }, [active, bindingSignature, dataMode, historicalAt, scene.pollingIntervalMs]);

  useEffect(() => {
    if (!active) {return undefined;}
    let frameId = 0;
    let lastUpdate = 0;
    const updateOverlayPositions = (time: number) => {
      if (time - lastUpdate >= 100) {
        const root = shellRef.current;
        const viewport = canvasRef.current;
        if (root && viewport) {
          const placed: Array<{ left: number; top: number; right: number; bottom: number }> = [];
          if (labelMode !== 'hidden') {root.querySelectorAll<HTMLElement>('[data-vision3d-label]').forEach((label) => {
            if (labelMode === 'selected' && label.dataset.vision3dLabel !== selectedId) {label.style.display = 'none'; return;}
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
  }, [active, objectSignature, connectionSignature, scene.connections, labelMode, selectedId, alignmentPreview]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) {return undefined;}
    const observer = new ResizeObserver(() => setCompact(shell.clientWidth < 900));
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const stopRuntime = useCallback(() => {
    engineRef.current?.clearRuntimeOverrides();
    engineRef.current?.setBehaviorOverrides(behaviorOverridePatchesRef.current);
    engineRef.current?.setBehaviorTargetOverrides(behaviorTargetPatchesRef.current);
  }, []);

  useEffect(() => () => {if (cameraCommitTimerRef.current !== undefined) {window.clearTimeout(cameraCommitTimerRef.current);}}, []);

  const clearSceneTransientState = () => {
    if (cameraCommitTimerRef.current !== undefined) {window.clearTimeout(cameraCommitTimerRef.current); cameraCommitTimerRef.current = undefined;}
    cancelBatchPreviewRef.current();
    cancelPipeDraftRef.current();
    engineRef.current?.cancelPlacement();
    engineRef.current?.setCustomModelPreview?.(undefined);
    engineRef.current?.clearPipePreview();
    engineRef.current?.highlightCustomNode?.();
    engineRef.current?.setPipeToolActive(false);
    setSelection([], undefined);
    setSelectedCustomNodeId(undefined);
    setSelectedPipeId(undefined);
    setPlacementCoordinates(undefined);
    setPlacementCollisionNames([]);
    setPortSnapMessage('');
    setAlignmentPreview(undefined);
    setConnectionFrom(''); setConnectionTo(''); setEditingConnectionId(undefined);
    setPipeDraftPoints([]); setPipeToolActive(false); setConnectionToolActive(false);
    setAreaSelection(false); setActiveTool('select'); setMessage('');
  };
  clearSceneTransientStateRef.current = clearSceneTransientState;

  const applyRuntimePatch = useCallback((id: string, patch: RuntimePatch) => {
    engineRef.current?.applyRuntimeOverride(id, patch);
  }, []);

  const updateProgrammingDraft = useCallback((programming: SceneProgrammingDraft) => {
    const next = { ...sceneRef.current, programming };
    sceneRef.current = next;
    setScene(next);
  }, []);

  const previewCustomModel = useCallback((description?: CustomModelDescription) => {
    if (description && !validateCustomModel(description)) {engineRef.current?.setCustomModelPreview?.(undefined); return;}
    engineRef.current?.setCustomModelPreview?.(description);
  }, []);

  const commitDocument = useCallback((next: SceneDocument, recordHistory = true) => {
    stopRuntime();
    const normalized = normalizeSceneStructure(next);
    sceneRef.current = normalized;
    if (recordHistory) {historyRef.current?.push(normalized);}
    setScene(normalized);
    return normalized;
  }, [stopRuntime]);

  useEffect(() => {
    sceneRef.current = scene;
    const current = projectRef.current;
    const next = { ...current, activeSceneId, scenes: current.scenes.some((item) => item.id === activeSceneId)
      ? current.scenes.map((item) => item.id === activeSceneId ? scene : item)
      : [...current.scenes, scene] };
    projectRef.current = next;
    setProject(next);
  }, [scene, activeSceneId]);

  useEffect(() => {
    const patches = Object.fromEntries(Object.entries(behaviorState.byObject).map(([id, state]) => [id, behaviorOutputToRuntimePatch(state)]));
    const targetPatches = Object.fromEntries(Object.entries(behaviorState.byTarget).map(([id, targets]) => [id, Object.fromEntries(Object.entries(targets).map(([nodeId, state]) => [nodeId, behaviorOutputToRuntimePatch(state)]))]));
    behaviorOverridePatchesRef.current = patches;
    behaviorTargetPatchesRef.current = targetPatches;
    engineRef.current?.setOperationalRuntime?.(operationalRuntime);
    engineRef.current?.setBehaviorOverrides(patches);
    engineRef.current?.setBehaviorTargetOverrides(targetPatches);
  }, [behaviorState, operationalRuntime]);
  useEffect(() => {
    if (lastProjectLoadKeyRef.current === projectLoadKey) {return;}
    lastProjectLoadKeyRef.current = projectLoadKey;
    const { storageKey: currentStorageKey, serverVersion: currentServerVersion, onProjectChange: notifyProjectChange, onDraftStatusChange: notifyDraftStatus } = loadOptionsRef.current;
    clearSceneTransientStateRef.current();
    lastDraftStorageKeyRef.current = currentStorageKey;
    protectedExistingDraftKeyRef.current = undefined;
    skipProjectWriteRef.current = true;
    const server = serverProjectRef.current;
    const localDraft = readBrowserProjectDraft(currentStorageKey);
    const resolution = resolveProjectDraft(server, localDraft, currentServerVersion);
    const nextProject = resolution.project ?? projectRef.current;
    if (localDraft?.invalid) {setInvalidDraftRaw(localDraft.invalidRaw); setMessage('O rascunho armazenado está inválido e foi preservado no navegador; ele não foi aplicado à cena.');}
    setRecoveryProject(resolution.recoveryProject);
    localDraftConflictRef.current = resolution.conflict;
    invalidDraftBaselineRef.current = localDraft?.invalid ? serializeSceneProject(nextProject) : undefined;
    if (localDraft?.invalid) {localDraftConflictRef.current = true;}
    setDraftStatus(resolution.status);
    notifyDraftStatus?.(resolution.status);
    projectRef.current = nextProject; setProject(nextProject); setActiveSceneId(nextProject.activeSceneId);
    lastNotifiedProjectFingerprintRef.current = serializeSceneProject(nextProject);
    if (resolution.appliedDraft) {notifyProjectChange?.(nextProject);}
    const nextScene = nextProject.scenes.find((item) => item.id === nextProject.activeSceneId) ?? createDefaultScene();
    sceneRef.current = nextScene; setScene(nextScene);
    sceneHistoriesRef.current = new Map(nextProject.scenes.map((item) => [item.id, new SceneHistory(item)]));
    historyRef.current = sceneHistoriesRef.current.get(nextProject.activeSceneId);
    engineRef.current?.setScene(nextScene);
  }, [projectLoadKey]);
  useEffect(() => {
    projectRef.current = project;
    if (skipProjectWriteRef.current) {skipProjectWriteRef.current = false; return;}
    if (lastProjectLoadKeyRef.current !== projectLoadKey) {return;}
    const projectFingerprint = serializeSceneProject(project);
    if (lastNotifiedProjectFingerprintRef.current !== projectFingerprint) {onProjectChange?.(project); lastNotifiedProjectFingerprintRef.current = projectFingerprint;}
    if (invalidDraftBaselineRef.current && invalidDraftBaselineRef.current !== projectFingerprint) {localDraftConflictRef.current = false;}
    if (localDraftConflictRef.current && invalidDraftBaselineRef.current === projectFingerprint) {return;}
    if (localDraftConflictRef.current) {return;}
    try {
      if (lastDraftStorageKeyRef.current !== storageKey) {
        lastDraftStorageKeyRef.current = storageKey;
        protectedExistingDraftKeyRef.current = undefined;
        const existingRaw = localStorage.getItem(storageKey);
        if (existingRaw) {
          const existingDraft = readBrowserProjectDraft(storageKey);
          if (existingDraft?.invalid) {
            protectedExistingDraftKeyRef.current = storageKey;
            setInvalidDraftRaw(existingDraft.invalidRaw);
            setDraftStatus('error'); onDraftStatusChange?.('error');
            return;
          }
          const existingFingerprint = existingDraft?.project ? serializeSceneProject(existingDraft.project) : undefined;
          if (existingFingerprint && existingFingerprint !== projectFingerprint) {
            const existingWithoutId = { ...existingDraft!.project!, projectId: project.projectId };
            const differsOnlyByProjectId = serializeSceneProject(existingWithoutId) === projectFingerprint;
            protectedExistingDraftKeyRef.current = storageKey;
            if (!differsOnlyByProjectId) {
              setRecoveryProject(existingDraft!.project);
              setDraftStatus('recovery'); onDraftStatusChange?.('recovery');
              localStorage.setItem(`${storageKey}:save-as-recovery:${Date.now()}`, serializeProjectDraftEnvelope(project, serverVersion, serverProjectFingerprint));
            }
            return;
          }
        }
      }
      if (protectedExistingDraftKeyRef.current === storageKey) {return;}
      const serializedProject = projectFingerprint;
      const serverFingerprint = serverProjectFingerprint;
      const isServerSaved = Boolean(serverFingerprint && serializedProject === serverFingerprint);
      localStorage.setItem(storageKey, serializeProjectDraftEnvelope(project, serverVersion, serverFingerprint));
      const nextStatus = isServerSaved ? 'none' : 'local';
      setDraftStatus(nextStatus); onDraftStatusChange?.(nextStatus);
    } catch {
      setDraftStatus('error'); onDraftStatusChange?.('error');
      setMessage('Falha ao salvar o rascunho local. Exporte o projeto; o botão global Salvar grava no servidor Grafana.');
    }
  }, [project, projectLoadKey, storageKey, serverVersion, serverProjectFingerprint, onProjectChange, onDraftStatusChange]);
  useEffect(() => {
    const confirmedProjectId = serverProjectRef.current?.projectId;
    if (!confirmedProjectId || projectRef.current.projectId === confirmedProjectId) {return;}
    const rebased = { ...projectRef.current, projectId: confirmedProjectId };
    projectRef.current = rebased;
    setProject(rebased);
  }, [serverProject?.projectId]);

  const patchSceneObject = useCallback((id: string, patch: Partial<SceneObjectDocument>, recordHistory = true) => {
    const current = sceneRef.current;
    const target = current.objects.find((object) => object.id === id);
    const unlockSelf = target?.locked === true && patch.locked === false && !isObjectLocked(current, { ...target, locked: false });
    if (!target || (isObjectLocked(current, target) && !unlockSelf)) {setMessage('O objeto está bloqueado e não pode ser alterado.'); return;}
    const safePatch = patch.scale ? { ...patch, scale: { x: Math.max(0.05, Math.min(100, patch.scale.x)), y: Math.max(0.05, Math.min(100, patch.scale.y)), z: Math.max(0.05, Math.min(100, patch.scale.z)) } } : patch;
    const updated = { ...target, ...safePatch };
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
    setSelectedCustomNodeId(undefined);
    engineRef.current?.highlightCustomNode?.();
    engineRef.current?.selectMany(valid, primary);
  }, []);

  const applyCustomModel = useCallback((description: CustomModelDescription) => {
    const current = sceneRef.current;
    if (!validateCustomModel(description) || current.objects.length >= 500) {setMessage('O modelo não passou na validação ou excede a capacidade da cena.'); return;}
    const seed = createSceneObject('motor', current.objects.length + 1);
    const object: SceneObjectDocument = {
      ...seed,
      id: `custom-${Date.now().toString(36)}-${idSequenceRef.current++}`,
      name: description.name,
      color: description.nodes.find((node) => node.material)?.material?.color ?? '#8796a0',
      materialPreset: undefined,
      bindings: [],
      parameters: {},
      customModel: description,
    };
    const next = { ...current, objects: [...current.objects, object] };
    if (!validateSceneDocument(next)) {setMessage('O modelo não passou na validação integral da cena; nada foi aplicado.'); return;}
    commitDocument(next);
    engineRef.current?.setCustomModelPreview?.(undefined);
    engineRef.current?.add(object);
    setSelection([object.id], object.id);
    setMessage(`Modelo personalizado “${description.name}” aplicado à cena.`);
  }, [commitDocument, setSelection]);

  const activateProjectScene = (sceneId: string) => {
    const currentProject = projectRef.current;
    const target = currentProject.scenes.find((item) => item.id === sceneId);
    if (!target || sceneId === activeSceneId) {return;}
    clearSceneTransientState();
    const scenes = currentProject.scenes.map((item) => item.id === activeSceneId ? sceneRef.current : item);
    const nextProject = { ...currentProject, activeSceneId: sceneId, scenes };
    projectRef.current = nextProject; setProject(nextProject);
    if (historyRef.current) {sceneHistoriesRef.current.set(activeSceneId, historyRef.current);}
    historyRef.current = sceneHistoriesRef.current.get(sceneId) ?? new SceneHistory(target);
    sceneHistoriesRef.current.set(sceneId, historyRef.current);
    stopRuntime();
    sceneRef.current = target; setScene(target); setActiveSceneId(sceneId);
    engineRef.current?.setScene(target);
  };

  const addProjectScene = (source: SceneDocument, suffix: string) => {
    const currentProject = projectRef.current;
    if (currentProject.scenes.length >= SCENE_PROJECT_LIMITS.scenes) {setMessage(`Um projeto suporta até ${SCENE_PROJECT_LIMITS.scenes} cenas.`); return;}
    clearSceneTransientState();
    const newId = `scene-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const nextScene = normalizeSceneStructure({ ...source, id: newId, name: `${source.name}${suffix}`.slice(0, 120) });
    const scenes = currentProject.scenes.map((item) => item.id === activeSceneId ? sceneRef.current : item).concat(nextScene);
    const nextProject = { ...currentProject, scenes, activeSceneId: newId };
    try {serializeSceneProject(nextProject);} catch (error) {setMessage(error instanceof Error ? error.message : 'Não foi possível adicionar a cena ao projeto.'); return;}
    projectRef.current = nextProject; setProject(nextProject);
    if (historyRef.current) {sceneHistoriesRef.current.set(activeSceneId, historyRef.current);}
    historyRef.current = new SceneHistory(nextScene); sceneHistoriesRef.current.set(newId, historyRef.current);
    stopRuntime(); sceneRef.current = nextScene; setScene(nextScene); setActiveSceneId(newId);
    engineRef.current?.setScene(nextScene);
    setMessage(nextScene.objects.length ? `Cena “${nextScene.name}” criada com ${nextScene.objects.length} objetos copiados.` : `Cena vazia “${nextScene.name}” criada.`);
  };

  const createProjectScene = (kind: 'empty' | 'demo' | 'duplicate') => {
    if (kind === 'empty') {addProjectScene(createEmptyScene(), ''); return;}
    if (kind === 'demo') {addProjectScene(createSceneExample(selectedExampleId), ''); return;}
    try {addProjectScene(deserializeScene(serializeScene(sceneRef.current)), ' — cópia');}
    catch {setMessage('Não foi possível duplicar a cena atual.');}
  };

  const renameProjectScene = (sceneId: string) => {
    const target = projectRef.current.scenes.find((item) => item.id === sceneId);
    if (!target) {return;}
    const name = window.prompt('Novo nome da cena', target.name)?.trim();
    if (!name) {return;}
    const renamed = { ...target, name: name.slice(0, 120) };
    if (sceneId === activeSceneId) {commitDocument(renamed);}
    else {sceneHistoriesRef.current.get(sceneId)?.push(renamed);}
    const next = { ...projectRef.current, scenes: projectRef.current.scenes.map((item) => item.id === sceneId ? renamed : item) };
    projectRef.current = next; setProject(next);
    if (sceneId === activeSceneId) {sceneRef.current = renamed; setScene(renamed);}
  };

  const deleteProjectScene = (sceneId: string) => {
    const currentProject = projectRef.current;
    const target = currentProject.scenes.find((item) => item.id === sceneId);
    if (!target || !window.confirm(`Excluir a cena “${target.name}”? As alterações são salvas automaticamente neste navegador. A ação não exclui o projeto nem os componentes da biblioteca.`)) {return;}
    if (sceneId === activeSceneId) {clearSceneTransientState();}
    let scenes = currentProject.scenes.filter((item) => item.id !== sceneId);
    if (!scenes.length) {scenes = [createEmptyScene()];}
    const nextActiveId = sceneId === activeSceneId ? scenes[0].id : activeSceneId;
    const nextProject = { ...currentProject, scenes, activeSceneId: nextActiveId };
    projectRef.current = nextProject; setProject(nextProject);
    sceneHistoriesRef.current.delete(sceneId);
    if (sceneId === activeSceneId) {activateProjectSceneAfterRemoval(scenes[0], nextProject);}
    setMessage(`Cena “${target.name}” excluída. O projeto mantém ${scenes.length} cena(s).`);
  };

  const activateProjectSceneAfterRemoval = (target: SceneDocument, nextProject: SceneProjectDocument) => {
    clearSceneTransientState();
    const nextHistory = new SceneHistory(target); sceneHistoriesRef.current.set(target.id, nextHistory); historyRef.current = nextHistory;
    stopRuntime(); sceneRef.current = target; setScene(target); setActiveSceneId(nextProject.activeSceneId);
    engineRef.current?.setScene(target);
  };


  const deleteObjects = useCallback((ids: string[]) => {
    const current = sceneRef.current;
    const deletable = new Set(current.objects.filter((object) => ids.includes(object.id) && !isObjectLocked(current, object)).map((object) => object.id));
    if (!deletable.size) {return;}
    const next = {
      ...current,
      objects: current.objects.filter((object) => !deletable.has(object.id)),
      connections: (current.connections ?? []).filter((connection) => !deletable.has(connection.from.objectId) && !deletable.has(connection.to.objectId)),
      pipes: (current.pipes ?? []).map((route) => ({ ...route, ...(route.from && deletable.has(route.from.objectId) ? { from: undefined } : {}), ...(route.to && deletable.has(route.to.objectId) ? { to: undefined } : {}) })),
    };
    deletable.forEach((id) => engineRef.current?.remove(id));
    const committed = commitDocument(next);
    engineRef.current?.setPipes(committed.pipes ?? []);
    setSelection(selectedIds.filter((id) => !deletable.has(id)));
  }, [commitDocument, selectedIds, setSelection]);

  const duplicateSelection = useCallback((ids = selectedIds) => {
    const current = sceneRef.current;
    const result = duplicateSceneObjectsAt(current, ids, 1, 'x', 0.7, copyBindingsOnDuplicate, (base) => `${base}-copy-${Date.now().toString(36)}-${idSequenceRef.current++}`);
    if (!result.duplicatedIds.length) {return;}
    commitDocument(result.scene);
    engineRef.current?.setSceneStructure(result.scene.groups, result.scene.layers, result.scene.objects);
    result.scene.objects.filter((object) => result.duplicatedIds.includes(object.id)).forEach((object) => engineRef.current?.add(object));
    setSelection(result.duplicatedIds, result.duplicatedIds[0]);
  }, [commitDocument, copyBindingsOnDuplicate, selectedIds, setSelection]);

  const copySelection = useCallback(() => {
    const ids = selectedIds.filter((id) => sceneRef.current.objects.some((object) => object.id === id && !isObjectLocked(sceneRef.current, object)));
    if (!ids.length) {setMessage('Selecione equipamentos desbloqueados para copiar.'); return;}
    clipboardRef.current = { scene: sceneRef.current, ids };
    setMessage(`${ids.length} equipamento(s) copiado(s) para o clipboard interno.`);
  }, [selectedIds]);
  const pasteSelection = useCallback(() => {
    const clipboard = clipboardRef.current;
    if (!clipboard) {setMessage('Clipboard interno vazio.'); return;}
    const current = sceneRef.current;
    const result = duplicateSceneObjectsAt(clipboard.scene, clipboard.ids, 1, 'x', 0.7, copyBindingsOnDuplicate,
      (base) => `${base}-paste-${Date.now().toString(36)}-${idSequenceRef.current++}`, current);
    if (!result.duplicatedIds.length) {setMessage('Não foi possível colar: verifique bloqueios e o limite de 500 equipamentos.'); return;}
    commitDocument(result.scene);
    engineRef.current?.setSceneStructure(result.scene.groups, result.scene.layers, result.scene.objects);
    result.scene.objects.filter((object) => result.duplicatedIds.includes(object.id)).forEach((object) => engineRef.current?.add(object));
    setSelection(result.duplicatedIds, result.duplicatedIds[0]);
  }, [commitDocument, copyBindingsOnDuplicate, setSelection]);
  const duplicateSequence = useCallback(() => {
    const current = sceneRef.current;
    const result = duplicateSceneObjectsAt(current, selectedIds, sequenceCopies, sequenceAxis, sequenceSpacing,
      copyBindingsOnDuplicate, (base) => `${base}-seq-${Date.now().toString(36)}-${idSequenceRef.current++}`);
    if (!result.duplicatedIds.length) {setMessage('Sequência não criada: confira a seleção, bloqueios e o limite de 500 equipamentos.'); return;}
    commitDocument(result.scene);
    engineRef.current?.setSceneStructure(result.scene.groups, result.scene.layers, result.scene.objects);
    result.scene.objects.filter((object) => result.duplicatedIds.includes(object.id)).forEach((object) => engineRef.current?.add(object));
    setSelection(result.duplicatedIds, result.duplicatedIds[0]);
    setMessage(`${result.duplicatedIds.length} cópia(s) adicionada(s) em uma operação de histórico.`);
  }, [commitDocument, copyBindingsOnDuplicate, selectedIds, sequenceAxis, sequenceCopies, sequenceSpacing, setSelection]);
  const arrangeSelection = useCallback((kind: 'align-start' | 'align-center' | 'align-end' | 'distribute-centers' | 'distribute-edges', axis: EditAxis) => {
    const bounds = engineRef.current?.getWorldBounds(selectedIds) ?? [];
    const edits = kind.startsWith('align-')
      ? alignByBounds(bounds, axis, kind.slice(6) as 'start' | 'center' | 'end', selectedId)
      : distributeByBounds(bounds, axis, kind === 'distribute-centers' ? 'centers' : 'edges', kind === 'distribute-edges' ? sequenceSpacing : 0);
    if (!edits.length) {setMessage('Selecione dois equipamentos para alinhar ou três para distribuir.'); return;}
    const updates = new Map(edits.map((edit) => [edit.id, edit.position]));
    const current = sceneRef.current;
    const next = { ...current, objects: current.objects.map((object) => {
      const position = updates.get(object.id);
      return position ? { ...object, position } : object;
    }) };
    commitDocument(next);
    edits.forEach((edit) => {const object = next.objects.find((item) => item.id === edit.id); if (object) {engineRef.current?.update(object);}});
  }, [commitDocument, selectedId, selectedIds, sequenceSpacing]);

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
      if (saving || !active || !editMode) {return;}
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')) {return;}
      const command = event.ctrlKey || event.metaKey;
      if (command && event.key.toLowerCase() === 'a') {event.preventDefault(); setSelection(sceneRef.current.objects.map((object) => object.id));}
      else if (command && event.key.toLowerCase() === 'c') {event.preventDefault(); copySelection();}
      else if (command && event.key.toLowerCase() === 'v') {event.preventDefault(); pasteSelection();}
      else if (command && event.key.toLowerCase() === 'z') {event.preventDefault(); event.shiftKey ? redo() : undo();}
      else if (command && event.key.toLowerCase() === 'y') {event.preventDefault(); redo();}
      else if (command && event.key.toLowerCase() === 'd') {event.preventDefault(); duplicateSelection();}
      else if (command && event.key.toLowerCase() === 'g') {event.preventDefault(); event.shiftKey ? ungroupSelection() : groupSelection();}
      else if (event.key === 'Delete' || event.key === 'Backspace') {deleteObjects(selectedIds);}
      else if (event.key === 'Escape') {
        if (pipeToolActive) {event.preventDefault(); cancelPipeDraftRef.current();}
        else if (batchPreviewBefore) {event.preventDefault(); cancelBatchPreviewRef.current();}
        else if (placementCoordinates) {engineRef.current?.cancelPlacement(); setPlacementCoordinates(undefined);}
        else if (areaSelection) {setAreaSelection(false);}
        else {setSelection([]);}
      }
      else if (event.key.toLowerCase() === 'f') {event.preventDefault(); setActiveTool('frame'); engineRef.current?.frameSelection(selectedIds.length ? selectedIds : sceneRef.current.objects.map((object) => object.id));}
      else if (event.key.toLowerCase() === 'q') {setActiveTool('select'); setAreaSelection(false); setPipeToolActive(false); setConnectionToolActive(false);}
      else if (event.key.toLowerCase() === 'b') {setActiveTool('area'); setAreaSelection(true);}
      else if (event.key.toLowerCase() === 'w') {setMode('translate'); setActiveTool('translate');}
      else if (event.key.toLowerCase() === 'e') {setMode('rotate'); setActiveTool('rotate');}
      else if (event.key.toLowerCase() === 'r') {setMode('scale'); setActiveTool('scale');}
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [areaSelection, batchPreviewBefore, copySelection, deleteObjects, duplicateSelection, active, editMode, groupSelection, pasteSelection, pipeToolActive, placementCoordinates, redo, selectedIds, setSelection, ungroupSelection, undo, saving]);


  useEffect(() => {
    let disposed = false;
    const container = canvasRef.current;
    if (!container) {return undefined;}
    void import('../engine/SceneEngine').then(({ SceneEngine: Engine }) => {
      if (disposed || !canvasRef.current) {return;}
      try {
        const engine = Engine.create(canvasRef.current, scene, {
          onSelect: (id) => {setSelectedId(id); setSelectedIds(id ? [id] : []);},
          onCustomNodeSelect: (objectId, nodeId) => {setSelectedCustomNodeId(nodeId); engineRef.current?.highlightCustomNode?.(objectId, nodeId); engineRef.current?.setCustomNodeTransformTarget?.(objectId, nodeId);},
          onCustomNodeTransform: (objectId, nodeId, position, rotation, scale, commit) => {
            if (!commit) {return;}
            const current = sceneRef.current;
            const object = current.objects.find((item) => item.id === objectId);
            if (!object?.customModel) {return;}
            const customModel = { ...object.customModel, nodes: object.customModel.nodes.map((node) => node.id === nodeId ? { ...node, position, rotation, scale } : node) };
            const updated = { ...object, customModel };
            const next = { ...current, objects: current.objects.map((item) => item.id === objectId ? updated : item) };
            commitDocument(next);
            engineRef.current?.update(updated);
            engineRef.current?.setCustomNodeTransformTarget?.(objectId, nodeId);
          },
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
          onCamera: (position, target, projection, zoom, settled) => {
            const commitCamera = () => {
              cameraCommitTimerRef.current = undefined;
              const previous = sceneRef.current.camera;
              const sameVector = (left: Vector3Value, right: Vector3Value) => Math.abs(left.x - right.x) < 0.0001 && Math.abs(left.y - right.y) < 0.0001 && Math.abs(left.z - right.z) < 0.0001;
              if (previous.projection === projection && Math.abs((previous.zoom ?? 1) - zoom) < 0.0001 && sameVector(previous.position, position) && sameVector(previous.target, target)) {return;}
              const next = { ...sceneRef.current, camera: { ...previous, position, target, projection, zoom } };
              sceneRef.current = next;
              setScene(next);
            };
            if (cameraCommitTimerRef.current !== undefined) {window.clearTimeout(cameraCommitTimerRef.current); cameraCommitTimerRef.current = undefined;}
            if (settled) {commitCamera();}
            else {cameraCommitTimerRef.current = window.setTimeout(commitCamera, 220);}
          },
          onPortSnap: (candidate) => {
            if (!candidate) {setPortSnapMessage(''); return;}
            const target = sceneRef.current.objects.find((object) => object.id === candidate.targetObjectId);
            const mismatch = candidate.compatibility.status === 'adapter-required' ? ' · diâmetro requer adaptador' : '';
            setPortSnapMessage(`Encaixe previsto: ${candidate.sourcePortId} ↔ ${target?.name ?? candidate.targetObjectId}:${candidate.targetPortId}${mismatch} · não cria conexão`);
          },
        });
        engineRef.current = engine;
        engine.setActive(active);
        engine.setOperationalRuntime?.(operationalRuntime);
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

  useEffect(() => {engineRef.current?.setActive(active);}, [active]);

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
  useEffect(() => { engineRef.current?.setAreaSelectionEnabled(areaSelection); }, [areaSelection]);
  useEffect(() => { engineRef.current?.setEditMode(editMode); }, [editMode]);
  useEffect(() => {
    engineRef.current?.setPipeToolActive(pipeToolActive && editMode);
    if (!editMode && pipeToolActive) {engineRef.current?.clearPipePreview(); setPipeToolActive(false); setPipeDraftPoints([]);}
  }, [pipeToolActive, editMode]);
  useEffect(() => { engineRef.current?.setSimulation(dataMode === 'simulation' ? simulation.speed : 0, dataMode === 'simulation' ? simulation.temperature : undefined, dataMode === 'historical' ? false : dataMode === 'online' || simulation.playing, dataMode === 'simulation' ? samples : onlineSamples); }, [simulation, samples, dataMode, onlineSamples]);

  const addEquipment = (type: EquipmentType) => {
    if (!editMode) {return;}
    const current = sceneRef.current;
    if (current.objects.length + (current.pipes?.length ?? 0) >= 500) {setMessage('Limite combinado de 500 equipamentos e trajetos atingido.'); return;}
    const nextObject = createSceneObject(type, current.objects.filter((object) => object.type === type).length + 1);
    const nextScene = { ...current, objects: [...current.objects, nextObject] };
    commitDocument(nextScene);
    engineRef.current?.add(nextObject);
    setSelectedId(nextObject.id);
    engineRef.current?.select(nextObject.id);
  };

  const customComponentObject = (component: CustomComponentDefinition): SceneObjectDocument => {
    const current = sceneRef.current;
    const object = createSceneObject('motor', current.objects.length + 1);
    object.id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    object.name = component.name;
    object.color = component.definition.nodes.find((node) => node.material)?.material?.color ?? '#8796a0';
    object.materialPreset = undefined; object.bindings = []; object.parameters = {};
    object.customModel = JSON.parse(JSON.stringify(component.definition)) as CustomModelDescription;
    return object;
  };

  const insertCustomComponent = (component: CustomComponentDefinition) => {
    if (!editMode) {return;}
    const current = sceneRef.current;
    if (current.objects.length + (current.pipes?.length ?? 0) >= 500) {setMessage('Limite combinado de 500 objetos e trajetos atingido.'); return;}
    const object = customComponentObject(component);
    commitDocument({ ...current, objects: [...current.objects, object] });
    engineRef.current?.add(object); setSelection([object.id], object.id);
    setMessage(`Instância independente v${component.version} de “${component.name}” adicionada.`);
  };

  const beginCustomComponentDrag = (event: React.DragEvent, component: CustomComponentDefinition) => {
    if (!editMode) {event.preventDefault(); return;}
    const object = customComponentObject(component);
    event.dataTransfer.setData('application/x-pims-vision3d-equipment', JSON.stringify(object));
    event.dataTransfer.effectAllowed = 'copy';
    engineRef.current?.startPlacement(object, snapEnabled ? positionStep : undefined, sceneRef.current.workPlane);
    setPlacementCollisionNames([]); setPlacementCoordinates('Posicionamento do componente: mova sobre o plano de trabalho');
  };

  const exportComponentDefinition = (component: CustomComponentDefinition) => {
    const blob = new Blob([JSON.stringify(component, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a');
    link.href = url; link.download = `${component.name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-')}-v${component.version}.json`; link.click(); URL.revokeObjectURL(url);
    setMessage(`Componente “${component.name}” v${component.version} exportado como definição inerte.`);
  };

  const saveSelectedAsComponent = () => {
    if (!selected?.customModel) {setMessage('Selecione um modelo personalizado aplicado à cena para salvá-lo na biblioteca.'); return;}
    if (projectRef.current.components.length >= SCENE_PROJECT_LIMITS.components) {setMessage(`A biblioteca suporta até ${SCENE_PROJECT_LIMITS.components} componentes.`); return;}
    const name = window.prompt('Nome do componente', selected.name)?.trim();
    if (!name) {return;}
    const description = window.prompt('Descrição do componente', `Definição personalizada “${name}”`)?.trim() ?? '';
    const id = `component-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const component: CustomComponentDefinition = {
      id, name: name.slice(0, 120), description: description.slice(0, 1000), category: 'Personalizados', version: 1,
      source: sceneRef.current.programming?.javascript ?? '',
      definition: JSON.parse(JSON.stringify(selected.customModel)) as CustomModelDescription,
    };
    const next = { ...projectRef.current, components: [...projectRef.current.components, component] };
    projectRef.current = next; setProject(next); setLeftPanelTab('library');
    setMessage(`“${component.name}” salvo como componente v1. Instâncias existentes permanecem snapshots independentes.`);
  };

  const duplicateComponentDefinition = (component: CustomComponentDefinition) => {
    if (projectRef.current.components.length >= SCENE_PROJECT_LIMITS.components) {setMessage('Limite de componentes atingido.'); return;}
    const copy: CustomComponentDefinition = { ...component, id: `component-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, name: `${component.name} — cópia`, version: 1, favorite: false, definition: JSON.parse(JSON.stringify(component.definition)) as CustomModelDescription };
    const next = { ...projectRef.current, components: [...projectRef.current.components, copy] };
    projectRef.current = next; setProject(next); setMessage(`Definição “${copy.name}” duplicada como v1 independente.`);
  };

  const toggleCustomComponentFavorite = (component: CustomComponentDefinition) => {
    const next = { ...projectRef.current, components: projectRef.current.components.map((item) => item.id === component.id ? { ...item, favorite: !item.favorite } : item) };
    projectRef.current = next; setProject(next);
  };

  const deleteComponentDefinition = (component: CustomComponentDefinition) => {
    if (!window.confirm(`Excluir somente a definição “${component.name}” da biblioteca? Instâncias já inseridas nas cenas permanecerão intactas.`)) {return;}
    const next = { ...projectRef.current, components: projectRef.current.components.filter((item) => item.id !== component.id) };
    projectRef.current = next; setProject(next); setMessage(`Definição “${component.name}” removida da biblioteca; instâncias existentes foram preservadas.`);
  };

  const editComponentMetadata = (component: CustomComponentDefinition) => {
    const name = window.prompt('Nome da nova versão', component.name)?.trim();
    if (!name) {return;}
    const description = window.prompt('Descrição', component.description)?.trim() ?? component.description;
    const updated = { ...component, name: name.slice(0, 120), description: description.slice(0, 1000), version: component.version + 1 };
    const next = { ...projectRef.current, components: projectRef.current.components.map((item) => item.id === component.id ? updated : item) };
    projectRef.current = next; setProject(next); setMessage(`Biblioteca atualizada para v${updated.version}; instâncias existentes não foram alteradas.`);
  };

  const updateComponentFromSelection = (component: CustomComponentDefinition) => {
    if (!selected?.customModel) {setMessage('Selecione uma instância personalizada para criar uma nova versão.'); return;}
    if (!window.confirm(`Atualizar “${component.name}” para v${component.version + 1} usando a seleção atual? As instâncias existentes não serão alteradas.`)) {return;}
    const updated = { ...component, version: component.version + 1, source: sceneRef.current.programming?.javascript ?? component.source, definition: JSON.parse(JSON.stringify(selected.customModel)) as CustomModelDescription };
    const next = { ...projectRef.current, components: projectRef.current.components.map((item) => item.id === component.id ? updated : item) };
    projectRef.current = next; setProject(next); setMessage(`Definição atualizada para v${updated.version}. Instâncias permanecem snapshots independentes.`);
  };

  const beginEquipmentDrag = (event: React.DragEvent, type: EquipmentType) => {
    if (!editMode) {event.preventDefault(); return;}
    const current = sceneRef.current;
    if (current.objects.length + (current.pipes?.length ?? 0) >= 500) {event.preventDefault(); setMessage('Limite combinado de 500 equipamentos e trajetos atingido.'); return;}
    const preview = createSceneObject(type, current.objects.filter((object) => object.type === type).length + 1);
    event.dataTransfer.setData('application/x-pims-vision3d-equipment', JSON.stringify(preview));
    event.dataTransfer.effectAllowed = 'copy';
    engineRef.current?.startPlacement(preview, snapEnabled ? positionStep : undefined, current.workPlane);
    setPlacementCollisionNames([]);
    setPlacementCoordinates('Posicionamento: mova sobre o plano de trabalho');
  };
  const dropEquipment = (event: React.DragEvent) => {
    event.preventDefault();
    if (pipeToolActive) {engineRef.current?.cancelPlacement(); return;}
    if (!editMode) {engineRef.current?.cancelPlacement(); return;}
    const updated = engineRef.current?.updatePlacementAt(event.clientX, event.clientY, snapEnabled ? positionStep : undefined);
    const collisions = collisionMode === 'off' ? [] : engineRef.current?.getPlacementOverlaps() ?? [];
    if (collisionMode === 'block' && collisions.length) {
      engineRef.current?.cancelPlacement(); setPlacementCoordinates(undefined); setPlacementCollisionNames([]);
      setMessage(`Inserção bloqueada por sobreposição aproximada com: ${collisions.slice(0, 3).join(', ')}${collisions.length > 3 ? '…' : ''}.`); return;
    }
    const placed = engineRef.current?.confirmPlacement();
    setPlacementCoordinates(undefined);
    if (!placed || !updated) {return;}
    const current = sceneRef.current;
    if (current.objects.some((object) => object.id === placed.id) || current.objects.length + (current.pipes?.length ?? 0) >= 500) {
      setMessage('Equipamento não inserido: identificador repetido ou limite combinado de 500 entidades atingido.');
      return;
    }
    const next = { ...current, objects: [...current.objects, placed] };
    commitDocument(next);
    engineRef.current?.add(placed);
    setSelection([placed.id], placed.id);
    if (collisionMode === 'warn' && collisions.length) {setMessage(`Aviso: limites geométricos se sobrepõem a ${collisions.slice(0, 3).join(', ')}${collisions.length > 3 ? '…' : ''}. Confira se é intencional.`);}
  };

  const updateSelected = (patch: Partial<SceneObjectDocument>) => {
    if (selected) {patchSceneObject(selected.id, patch);}
  };
  const addOperationalProperty = () => {
    if (!selected || (selected.operationalProperties?.length ?? 0) >= 32) {setMessage('Cada equipamento pode ter até 32 propriedades operacionais.'); return;}
    const properties = selected.operationalProperties ?? [];
    let suffix = properties.length + 1;
    while (properties.some((property) => property.id === `property-${suffix}`)) {suffix += 1;}
    const property: OperationalPropertyDocument = { id: `property-${suffix}`, name: 'Nova propriedade', description: '', type: 'number', initialValue: 0, origin: 'fixed' };
    updateSelected({ operationalProperties: [...properties, property] });
    setSelectedOperationalPropertyId(property.id);
  };
  const patchOperationalProperty = (id: string, patch: Partial<OperationalPropertyDocument>) => {
    if (!selected) {return;}
    updateSelected({ operationalProperties: (selected.operationalProperties ?? []).map((property) => property.id === id ? { ...property, ...patch } : property) });
  };
  const removeOperationalProperty = (id: string) => {
    if (!selected) {return;}
    const references = (condition: BehaviorCondition): boolean => condition.kind === 'comparison' || condition.kind === 'quality' ? condition.propertyId === id : condition.kind === 'not' ? references(condition.condition) : condition.conditions.some(references);
    if ((selected.behaviorRules ?? []).some((rule) => references(rule.condition) || rule.actions.some((action) => action.sourcePropertyId === id)) || (selected.animations ?? []).some((animation) => animation.sourcePropertyId === id || (animation.condition && references(animation.condition)))) {setMessage('Esta propriedade é usada por uma regra ou animação. Edite ou remova a referência antes de excluir a propriedade.'); return;}
    updateSelected({ operationalProperties: (selected.operationalProperties ?? []).filter((property) => property.id !== id) });
  };
  const addBehaviorRule = () => {
    if (!selected || (selected.behaviorRules?.length ?? 0) >= 64) {setMessage('O limite é de 64 regras por equipamento.'); return;}
    const property = selected.operationalProperties?.[0];
    if (!property) {setMessage('Adicione primeiro uma propriedade operacional.'); return;}
    const vectorProperty = property.type === 'vector' ? property.initialValue as Vector3Value : undefined;
    const condition: BehaviorCondition = { kind: 'comparison', propertyId: property.id, ...(vectorProperty ? { axis: 'x' as const } : {}), operator: property.type === 'number' || vectorProperty ? 'gte' : 'eq', value: property.type === 'boolean' ? true : typeof property.initialValue === 'number' ? property.initialValue : vectorProperty?.x ?? property.initialValue as string };
    const value: string | number | boolean = property.type === 'color' ? '#ff9800' : '#ff9800';
    const rule: SceneBehaviorRule = { id: `rule-${Date.now().toString(36)}-${idSequenceRef.current++}`, name: 'Nova regra', enabled: true, priority: 50, condition, actions: [{ target: 'equipment', attribute: 'color', value }] };
    updateSelected({ behaviorRules: [...(selected.behaviorRules ?? []), rule] });
  };
  const updateBehaviorRule = (id: string, transform: (rule: SceneBehaviorRule) => SceneBehaviorRule) => {
    if (!selected) {return;}
    updateSelected({ behaviorRules: (selected.behaviorRules ?? []).map((rule) => rule.id === id ? transform(rule) : rule) });
  };
  const copyBehaviorRulesToSelection = () => {
    if (!selected) {return;}
    const sourceRules = selected.behaviorRules ?? [];
    const targets = scene.objects.filter((object) => selectedIds.includes(object.id) && object.id !== selected.id);
    const compatible = targets.filter((target) => sourceRules.every((rule) => {
      const refs = new Set<string>();
      const visit = (condition: BehaviorCondition) => {if (condition.kind === 'comparison' || condition.kind === 'quality') {refs.add(condition.propertyId);} else if (condition.kind === 'not') {visit(condition.condition);} else {condition.conditions.forEach(visit);}};
      visit(rule.condition); rule.actions.forEach((action) => {if (action.sourcePropertyId) {refs.add(action.sourcePropertyId);}});
      return [...refs].every((id) => target.operationalProperties?.some((property) => property.id === id)) && rule.actions.every((action) => !action.targetId || target.customModel?.nodes.some((node) => node.id === action.targetId && (action.target !== 'material' || node.kind === 'mesh')));
    }));
    if (compatible.length !== targets.length) {setMessage('Alguns equipamentos não têm as mesmas propriedades; as regras foram copiadas somente para instâncias compatíveis.');}
    compatible.forEach((target) => patchSceneObject(target.id, { behaviorRules: sourceRules.map((rule) => ({ ...rule, id: `${rule.id.slice(0, 60)}-${target.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)}` })) }));
    if (compatible.length) {setMessage(`Regras copiadas para ${compatible.length} equipamento(s) compatível(is).`);}
  };
  const addSceneAnimation = (nativePart?: EquipmentAnimationSubpart) => {
    if (!selected || (selected.animations?.length ?? 0) >= 64) {setMessage('O limite é de 64 animações por equipamento.'); return;}
    const firstNumeric = selected.operationalProperties?.find((property) => property.type === 'number');
      const animationType: SceneAnimationDefinition['type'] = nativePart?.capability === 'translation' ? 'translation' : nativePart?.capability === 'scale' ? 'scale' : 'continuous-rotation';
    const animation: SceneAnimationDefinition = {
      id: `animation-${Date.now().toString(36)}-${idSequenceRef.current++}`, name: 'Nova animação', enabled: true,
      type: animationType, target: nativePart ? 'native-part' : 'equipment', ...(nativePart ? { targetId: nativePart.id } : {}), axis: nativePart?.axis ?? 'y', source: firstNumeric ? 'property' : 'fixed',
      ...(firstNumeric ? { sourcePropertyId: firstNumeric.id } : {}), fixedValue: animationType === 'translation' ? 50 : 60, unit: animationType === 'continuous-rotation' ? 'rpm' : 'number',
      inputMinimum: 0, inputMaximum: animationType === 'translation' ? 100 : 3000, outputMinimum: 0, outputMaximum: animationType === 'translation' ? 1 : Math.PI * 2,
      direction: 1, frequencyHz: 1, smoothingSeconds: 0, accelerationSeconds: 0, decelerationSeconds: 0, priority: 10, qualityPolicy: 'restore',
    };
    updateSelected({ animations: [...(selected.animations ?? []), animation] });
  };
  const addMotionPreset = (preset: SceneMotionPreset) => {
    if (!selected || (selected.animations?.length ?? 0) >= 64) {return;}
    if (preset === 'pipe-flow' && !scene.pipes?.length) {setMessage('Crie primeiro um trajeto de tubulação para aplicar o exemplo de fluxo.'); return;}
    if (preset !== 'pipe-flow' && !['conveyor', 'beltConveyor'].includes(selected.type)) {setMessage('Selecione uma esteira ou uma mesa de roletes para aplicar este exemplo.'); return;}
    const property = selected.operationalProperties?.find((item) => item.type === 'number' && (item.origin === 'fixed' || item.origin === 'simulation'));
    const animation = createSceneMotionPreset(preset, `motion-${Date.now().toString(36)}-${idSequenceRef.current++}`, { routeId: scene.pipes?.[0]?.id, speedPropertyId: property?.id });
    updateSelected({ animations: [...(selected.animations ?? []), animation] });
  };
  const addAllConveyorRollerAnimations = () => {
    if (!selected || selected.type !== 'conveyor') {return;}
    const parts = (EQUIPMENT_ANIMATION_SUBPARTS.conveyor ?? []).filter((part) => !(selected.animations ?? []).some((animation) => animation.type === 'continuous-rotation' && animation.target === 'native-part' && animation.targetId === part.id));
    if ((selected.animations?.length ?? 0) + parts.length > 64) {setMessage('Não há espaço no limite de 64 animações para todos os roletes.'); return;}
    if (!parts.length) {setMessage('Todos os roletes já têm uma animação declarativa.'); return;}
    const property = selected.operationalProperties?.find((item) => item.type === 'number' && (item.origin === 'fixed' || item.origin === 'simulation'));
    const animations: SceneAnimationDefinition[] = parts.map((part) => ({
      id: `animation-roller-${part.id}-${idSequenceRef.current++}`, name: `${part.label} · sincronizado`, enabled: true,
      type: 'continuous-rotation', target: 'native-part', targetId: part.id, axis: part.axis, source: property ? 'property' : 'fixed',
      ...(property ? { sourcePropertyId: property.id } : {}), fixedValue: 2, unit: 'meters-per-second', rollerRadiusMeters: 0.15, visualSpeedFactor: 1, inputMinimum: 0, inputMaximum: 10,
      outputMinimum: 0, outputMaximum: Math.PI * 2, direction: 1, frequencyHz: 0, smoothingSeconds: 0,
      accelerationSeconds: 0.5, decelerationSeconds: 0.5, priority: 10, qualityPolicy: 'suspend',
    }));
    updateSelected({ animations: [...(selected.animations ?? []), ...animations] });
  };
  const updateSceneAnimation = (id: string, transform: (current: SceneAnimationDefinition) => SceneAnimationDefinition) => {
    if (!selected) {return;}
    updateSelected({ animations: (selected.animations ?? []).map((animation) => animation.id === id ? transform(animation) : animation) });
  };
  const copySceneAnimationsToSelection = () => {
    if (!selected) {return;}
    const source = selected.animations ?? [];
    const targets = scene.objects.filter((object) => selectedIds.includes(object.id) && object.id !== selected.id);
    const compatible = targets.filter((target) => source.every((animation) => (!animation.sourcePropertyId || target.operationalProperties?.some((property) => property.id === animation.sourcePropertyId && property.type === 'number')) && (!animation.targetId || target.customModel?.nodes.some((node) => node.id === animation.targetId))));
    if (compatible.length !== targets.length) {setMessage('Alguns equipamentos não têm as mesmas propriedades ou subpartes; animações copiadas somente para os compatíveis.');}
    compatible.forEach((target) => patchSceneObject(target.id, { animations: source.map((animation) => ({ ...animation, id: `${animation.id.slice(0, 58)}-${target.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)}` })) }));
    if (compatible.length) {setMessage(`Animações copiadas para ${compatible.length} equipamento(s) compatível(is).`);}
  };
  const saveOperationalBindingOptions = () => {
    if (!selectedOperationalProperty || !selectedOperationalBinding) {return;}
    let stateMap: OperationalPropertyPiBinding['stateMap'];
    try {stateMap = parseOperationalStateMap();} catch (error) {setMessage(error instanceof Error ? error.message : 'Mapa inválido.'); return;}
    if (operationalOperation === 'divide' && operationalFactor === 0) {setMessage('O divisor deve ser diferente de zero.'); return;}
    const rangeValues = [operationalInputMin, operationalInputMax, operationalOutputMin, operationalOutputMax];
    if (operationalOperation === 'scale' && rangeValues.some((value) => value === '' || !Number.isFinite(Number(value)))) {setMessage('A escala requer limites de entrada e saída finitos.'); return;}
    if ((operationalInputMin !== '' && operationalInputMax !== '' && Number(operationalInputMin) >= Number(operationalInputMax)) || (operationalOutputMin !== '' && operationalOutputMax !== '' && Number(operationalOutputMin) > Number(operationalOutputMax))) {setMessage('As faixas de conversão são inválidas.'); return;}
    let fallback: number | string | boolean;
    try {fallback = parseOperationalFallback(selectedOperationalProperty);} catch (error) {setMessage(error instanceof Error ? error.message : 'Valor alternativo inválido.'); return;}
    const patch: Partial<OperationalPropertyPiBinding> = {
      operation: operationalOperation, factor: operationalFactor, offset: operationalOffset, decimals: operationalDecimals,
      refreshIntervalMs: operationalRefreshMs, staleAfterMs: operationalStaleMs, failurePolicy: operationalFailurePolicy,
      fallback,
      ...(operationalInputMin !== '' ? { inputMinimum: Number(operationalInputMin) } : { inputMinimum: undefined }),
      ...(operationalInputMax !== '' ? { inputMaximum: Number(operationalInputMax) } : { inputMaximum: undefined }),
      ...(operationalOutputMin !== '' ? { outputMinimum: Number(operationalOutputMin) } : { outputMinimum: undefined }),
      ...(operationalOutputMax !== '' ? { outputMaximum: Number(operationalOutputMax) } : { outputMaximum: undefined }),
      stateMap: stateMap && Object.keys(stateMap).length ? stateMap : undefined,
    };
    updateSelectedOperationalPiBinding(patch);
    setMessage(`Conversão e qualidade de ${selectedOperationalProperty.name} atualizadas.`);
  };
  const parseOperationalStateMap = () => {
    let parsed: unknown;
    try {parsed = JSON.parse(operationalStateMapText);} catch {throw new Error('Mapa de estados precisa conter JSON válido.');}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length > 100) {throw new Error('Mapa de estados inválido; use até 100 associações.');}
    if (!Object.entries(parsed).every(([key, value]) => key.length <= 120 && ['string', 'number', 'boolean'].includes(typeof value) && (typeof value !== 'number' || Number.isFinite(value)))) {throw new Error('Mapa aceita apenas valores finitos, texto e booleanos.');}
    return parsed as OperationalPropertyPiBinding['stateMap'];
  };
  const parseOperationalFallback = (property: OperationalPropertyDocument): number | string | boolean => {
    const value = operationalFallbackDraft;
    if (property.type === 'number' || property.type === 'vector') {
      const number = Number(value);
      if (!Number.isFinite(number)) {throw new Error('Valor alternativo precisa ser um número finito.');}
      return number;
    }
    if (property.type === 'boolean') {
      if (value !== 'true' && value !== 'false') {throw new Error('Valor alternativo booleano deve ser true ou false.');}
      return value === 'true';
    }
    if (property.type === 'color' && !/^#[0-9a-f]{6}$/i.test(value)) {throw new Error('Cor alternativa inválida.');}
    if (property.type === 'enum' && !property.options?.includes(value)) {throw new Error('Valor alternativo precisa corresponder a uma opção da enumeração.');}
    if (property.type === 'state' && value.length > 120) {throw new Error('Estado alternativo excede 120 caracteres.');}
    if (value.length > 500) {throw new Error('Texto alternativo excede 500 caracteres.');}
    return value;
  };
  const bindOperationalPiPoint = (point: PiPointSearchResult) => {
    if (!selected) {return;}
    const property = selected.operationalProperties?.find((item) => item.id === selectedOperationalPropertyId);
    if (!property) {setMessage('Selecione uma propriedade operacional.'); return;}
    if (property.type === 'vector' && !['x', 'y', 'z'].includes(operationalVectorAxis)) {return;}
    const source = createPiPointBinding({ dataSourceUid: point.dataSourceUid, name: point.name, path: point.path, webId: point.webId, pointType: point.pointType });
    if (!source) {setMessage('A tag selecionada não possui identidade PI válida para consulta.'); return;}
    let stateMap: OperationalPropertyPiBinding['stateMap'];
    try {stateMap = parseOperationalStateMap();} catch (error) {setMessage(error instanceof Error ? error.message : 'Mapa de estados inválido.'); return;}
    let fallback: number | string | boolean;
    try {fallback = parseOperationalFallback(property);} catch (error) {setMessage(error instanceof Error ? error.message : 'Valor alternativo inválido.'); return;}
    const binding: OperationalPropertyPiBinding = {
      source: { ...source, ...(point.engineeringUnit ? { engineeringUnit: point.engineeringUnit } : {}), ...(point.description ? { description: point.description } : {}) },
      operation: operationalOperation, factor: operationalFactor, offset: operationalOffset,
      staleAfterMs: operationalStaleMs, refreshIntervalMs: operationalRefreshMs,
      failurePolicy: operationalFailurePolicy, fallback,
      ...(operationalInputMin !== '' ? { inputMinimum: Number(operationalInputMin) } : {}),
      ...(operationalInputMax !== '' ? { inputMaximum: Number(operationalInputMax) } : {}),
      ...(operationalOutputMin !== '' ? { outputMinimum: Number(operationalOutputMin) } : {}),
      ...(operationalOutputMax !== '' ? { outputMaximum: Number(operationalOutputMax) } : {}),
      ...(operationalOperation === 'scale' ? { inputMinimum: Number(operationalInputMin), inputMaximum: Number(operationalInputMax), outputMinimum: Number(operationalOutputMin), outputMaximum: Number(operationalOutputMax) } : {}),
      ...(operationalDecimals !== undefined ? { decimals: operationalDecimals } : {}),
      ...(stateMap && Object.keys(stateMap).length ? { stateMap } : {}),
    };
    if (operationalOperation === 'scale' && [operationalInputMin, operationalInputMax, operationalOutputMin, operationalOutputMax].some((value) => value === '' || !Number.isFinite(Number(value)))) {setMessage('A escala linear requer limites de entrada e saída finitos.'); return;}
    if ((operationalInputMin !== '' && operationalInputMax !== '' && Number(operationalInputMin) >= Number(operationalInputMax)) || (operationalOutputMin !== '' && operationalOutputMax !== '' && Number(operationalOutputMin) > Number(operationalOutputMax))) {setMessage('As faixas de conversão são inválidas.'); return;}
    if (operationalOperation === 'divide' && operationalFactor === 0) {setMessage('O divisor deve ser diferente de zero.'); return;}
    const nextProperties = (selected.operationalProperties ?? []).map((item) => {
      if (item.id !== property.id) {return item;}
      if (item.type === 'vector') {return { ...item, origin: 'pi' as const, vectorBindings: { ...item.vectorBindings, [operationalVectorAxis]: binding } };}
      return { ...item, origin: 'pi' as const, binding, vectorBindings: undefined };
    });
    updateSelected({ operationalProperties: nextProperties });
    setDataError('');
    setMessage(`Tag ${point.name} vinculada à propriedade ${property.name}.`);
  };
  const updateOperationalPiBinding = (propertyId: string, axis: 'value' | 'x' | 'y' | 'z', patch: Partial<OperationalPropertyPiBinding>) => {
    if (!selected) {return;}
    updateSelected({ operationalProperties: (selected.operationalProperties ?? []).map((property) => {
      if (property.id !== propertyId) {return property;}
      if (property.type === 'vector' && axis !== 'value') {const current = property.vectorBindings?.[axis]; return current ? { ...property, vectorBindings: { ...property.vectorBindings, [axis]: { ...current, ...patch } } } : property;}
      return property.binding ? { ...property, binding: { ...property.binding, ...patch } } : property;
    }) });
  };
  const updateSelectedOperationalPiBinding = (patch: Partial<OperationalPropertyPiBinding>) => {
    if (selectedOperationalProperty) {updateOperationalPiBinding(selectedOperationalProperty.id, selectedOperationalProperty.type === 'vector' ? operationalVectorAxis : 'value', patch);}
  };
  const removeOperationalPiBinding = (propertyId: string, axis: 'value' | 'x' | 'y' | 'z') => {
    if (!selected) {return;}
    updateSelected({ operationalProperties: (selected.operationalProperties ?? []).map((property) => {
      if (property.id !== propertyId) {return property;}
      if (property.type === 'vector' && axis !== 'value') {
        const vectorBindings = { ...property.vectorBindings };
        delete vectorBindings[axis];
        return Object.keys(vectorBindings).length ? { ...property, vectorBindings } : { ...property, origin: 'fixed' as const, vectorBindings: undefined };
      }
      return { ...property, origin: 'fixed' as const, binding: undefined };
    }) });
    setOperationalRuntime((current) => {const next = { ...current }; delete next[operationalPropertyRuntimeKey(selected.id, propertyId)]; return next;});
  };
  const testOperationalPiBinding = async (propertyId: string, axis: 'value' | 'x' | 'y' | 'z') => {
    if (!selected) {return;}
    const property = selected.operationalProperties?.find((item) => item.id === propertyId);
    const binding = property?.type === 'vector' && axis !== 'value' ? property.vectorBindings?.[axis] : property?.binding;
    if (!property || !binding) {return;}
    const request = getOperationalPropertyReadRequests([selected]).find((candidate) => candidate.propertyId === propertyId && (candidate.axis ?? 'value') === axis);
    if (!request) {return;}
    const testField = `test-${selected.id}-${propertyId}-${axis}`;
    try {
      const sample = (await loadPiSamples([{ ...request, field: testField }], 'online'))[testField];
      const next = updateOperationalPropertyRuntime([selected], 'online', { [request.field]: sample })[operationalPropertyRuntimeKey(selected.id, propertyId)];
      const result = { status: next?.status ?? 'waiting', value: String(next?.value ?? property.initialValue), timestamp: next?.timestamp ?? 'Sem timestamp', quality: sample?.quality ?? 'unknown' };
      setOperationalTestResult((current) => ({ ...current, [testField]: result }));
      setMessage(`Teste de leitura concluído: ${result.status}.`);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      const status = /401|403|unauthori[sz]ed|forbidden/i.test(messageText) ? 'access-denied' : /429|rate limit/i.test(messageText) ? 'rate-limited' : /timeout/i.test(messageText) ? 'timeout' : 'no-communication';
      setOperationalTestResult((current) => ({ ...current, [testField]: { status, value: String(property.initialValue), timestamp: 'Sem timestamp', quality: 'unknown' } }));
      setMessage(`Teste de leitura PI: ${status}.`);
    }
  };
  const changeOperationalPropertyType = (property: OperationalPropertyDocument, type: OperationalPropertyType) => {
    const initialValue: OperationalPropertyValue = type === 'number' ? 0 : type === 'boolean' ? false : type === 'color' ? '#4caf50' : type === 'vector' ? { x: 0, y: 0, z: 0 } : type === 'enum' ? 'Normal' : '';
    patchOperationalProperty(property.id, { type, initialValue, ...(type === 'enum' ? { options: ['Normal', 'Atenção', 'Falha'] } : { options: undefined }), ...(type === 'number' ? {} : { minimum: undefined, maximum: undefined }) });
  };
  const patchCustomNode = (nodeId: string, patch: Partial<NonNullable<SceneObjectDocument['customModel']>['nodes'][number]>, recordHistory = true) => {
    if (!selected?.customModel) {return;}
    const node = selected.customModel.nodes.find((item) => item.id === nodeId);
    if (!node || (node.locked && patch.locked !== false)) {setMessage('A subparte está bloqueada para edição.'); return;}
    const customModel = { ...selected.customModel, nodes: selected.customModel.nodes.map((item) => item.id === nodeId ? { ...item, ...patch } : item) };
    patchSceneObject(selected.id, { customModel }, recordHistory);
    engineRef.current?.highlightCustomNode?.(selected.id, nodeId);
    engineRef.current?.setCustomNodeTransformTarget?.(selected.id, nodeId);
  };
  const addCustomParameter = (nodeId: string, property: ModelParameterProperty) => {
    if (!selected?.customModel) {return;}
    const node = selected.customModel.nodes.find((item) => item.id === nodeId);
    if (!node || node.kind !== 'mesh') {return;}
    const targetValue = property === 'material.color' ? node.material?.color : node.geometry?.[property.slice('geometry.'.length) as keyof NonNullable<typeof node.geometry>];
    if (typeof targetValue !== 'number' && typeof targetValue !== 'string') {return;}
    if ((selected.customModel.parameters ?? []).some((parameter) => parameter.targetNodeId === nodeId && parameter.property === property)) {setMessage('Esta propriedade já está vinculada a um parâmetro.'); return;}
    const propertyName = property.split('.').pop() ?? 'Valor';
    const name = window.prompt('Nome do parâmetro', propertyName.replace(/^[a-z]/, (letter) => letter.toLocaleUpperCase()));
    if (!name?.trim()) {return;}
    const numericMax = property === 'geometry.tube' ? 250 : ['geometry.radius', 'geometry.radiusTop', 'geometry.radiusBottom'].includes(property) ? 500 : 1_000;
    const minimumPrompt = typeof targetValue === 'number' ? window.prompt('Valor mínimo', '0.001') : null;
    const maximumPrompt = typeof targetValue === 'number' ? window.prompt('Valor máximo', String(numericMax)) : null;
    if ((typeof targetValue === 'number') && (minimumPrompt === null || maximumPrompt === null)) {return;}
    const minimum = minimumPrompt === null ? undefined : Number(minimumPrompt);
    const maximum = maximumPrompt === null ? undefined : Number(maximumPrompt);
    if (typeof targetValue === 'number' && (!Number.isFinite(minimum) || !Number.isFinite(maximum) || Number(minimum) < 0.001 || Number(maximum) > numericMax || Number(minimum) > targetValue || Number(maximum) < targetValue || Number(minimum) >= Number(maximum))) {setMessage('Limites inválidos: precisam conter o valor atual e respeitar o schema da geometria.'); return;}
    const definition: ModelParameterDefinition = typeof targetValue === 'string'
      ? { id: `param-${Date.now().toString(36)}`, name: name.trim().slice(0, 80), type: 'color', defaultValue: targetValue, description: '', targetNodeId: nodeId, property }
      : { id: `param-${Date.now().toString(36)}`, name: name.trim().slice(0, 80), type: 'number', defaultValue: targetValue, minimum, maximum, unit: '', description: '', targetNodeId: nodeId, property };
    const description = window.prompt('Descrição do parâmetro', '') ?? '';
    const unit = definition.type === 'number' ? window.prompt('Unidade (opcional)', '') ?? '' : undefined;
    const parameters = [...(selected.customModel.parameters ?? []), { ...definition, description: description.slice(0, 500), ...(unit !== undefined ? { unit: unit.slice(0, 24) } : {}) }];
    if (parameters.length > 32) {setMessage('Um modelo pode declarar até 32 parâmetros.'); return;}
    patchSceneObject(selected.id, { customModel: { ...selected.customModel, parameters } });
  };
  const setCustomParameterValue = (parameter: ModelParameterDefinition, value: string | number) => {
    const model = selected?.customModel;
    const node = model?.nodes.find((item) => item.id === parameter.targetNodeId);
    if (!selected || !model || node?.kind !== 'mesh') {return;}
    if (parameter.type === 'number' && (typeof value !== 'number' || value < (parameter.minimum ?? -10_000) || value > (parameter.maximum ?? 10_000))) {return;}
    if (parameter.type === 'color' && (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))) {return;}
    const customModel = { ...model, nodes: model.nodes.map((item) => item.id !== node.id ? item : parameter.property === 'material.color'
      ? { ...item, material: item.material ? { ...item.material, color: String(value) } : item.material }
      : { ...item, geometry: item.geometry ? { ...item.geometry, [parameter.property.slice('geometry.'.length)]: value } : item.geometry }) };
    patchSceneObject(selected.id, { customModel });
  };
  const addCustomPort = (nodeId: string) => {
    if (!selected?.customModel || (selected.customModel.ports?.length ?? 0) >= 64) {setMessage('Cada modelo suporta até 64 portas.'); return;}
    const name = window.prompt('Nome da porta');
    if (!name?.trim()) {return;}
    const kindPrompt = window.prompt('Tipo: fluid, shaft, material ou load', 'fluid');
    if (!kindPrompt || !['fluid', 'shaft', 'material', 'load'].includes(kindPrompt)) {setMessage('Tipo de porta inválido.'); return;}
    const vectorPrompt = (label: string, fallback: string): { x: number; y: number; z: number } | undefined => {
      const raw = window.prompt(label, fallback);
      if (raw === null) {return undefined;}
      const values = raw.split(',').map((item) => Number(item.trim()));
      return values.length === 3 && values.every(Number.isFinite) ? { x: values[0], y: values[1], z: values[2] } : undefined;
    };
    const position = vectorPrompt('Posição local X,Y,Z', '0,0,0');
    const direction = vectorPrompt('Direção local X,Y,Z', '1,0,0');
    if (!position || !direction || Math.hypot(direction.x, direction.y, direction.z) < 1e-6) {setMessage('Posição/direção inválida. Informe três números e uma direção não nula.'); return;}
    const diameterText = kindPrompt === 'fluid' || kindPrompt === 'material' ? window.prompt('Diâmetro (opcional)', '0.3') : null;
    if (diameterText === null && (kindPrompt === 'fluid' || kindPrompt === 'material')) {return;}
    const diameter = diameterText === null || diameterText.trim() === '' ? undefined : Number(diameterText);
    const port: ModelPortDefinition = { id: `custom-port-${Date.now().toString(36)}`, name: name.trim().slice(0, 80), kind: kindPrompt as ModelPortDefinition['kind'], nodeId, position, direction, ...(diameter !== undefined ? { diameter } : {}) };
    const customModel = { ...selected.customModel, ports: [...(selected.customModel.ports ?? []), port] };
    if (!validateCustomModel(customModel)) {setMessage('A porta excede os limites do schema ou possui diâmetro inválido.'); return;}
    patchSceneObject(selected.id, { customModel });
  };
  const renderCustomNodeVector = (label: string, property: 'position' | 'rotation' | 'scale' | 'pivot', vector: Vector3Value) => {
    const min = property === 'scale' ? 0.01 : property === 'rotation' ? -Math.PI * 20 : -10_000;
    const max = property === 'scale' ? 100 : property === 'rotation' ? Math.PI * 20 : 10_000;
    return <fieldset style={{ ...ui.inspectorSection, margin: '6px 0', padding: 7 }}><legend>{label}{property === 'rotation' ? ' (rad)' : ''}</legend><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 4 }}>{(['x', 'y', 'z'] as const).map((axis) => <label key={axis} style={ui.field}>{axis.toUpperCase()}<input type="number" min={min} max={max} aria-label={`${label} ${axis.toUpperCase()}`} step="0.1" style={ui.input} value={vector[axis]} onChange={(event) => {const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= min && value <= max) {patchCustomNode(selectedCustomNode!.id, { [property]: { ...vector, [axis]: value } }, false);}}} onBlur={() => historyRef.current?.push(sceneRef.current)} /></label>)}</div></fieldset>;
  };
  const selectCustomNode = (objectId: string, nodeId: string) => {
    setSelectedId(objectId); setSelection([objectId], objectId); setSelectedCustomNodeId(nodeId);
    engineRef.current?.highlightCustomNode?.(objectId, nodeId);
    engineRef.current?.setCustomNodeTransformTarget?.(objectId, nodeId);
  };
  const resetSelectedTransform = (property: 'position' | 'rotation' | 'scale') => {
    if (!selected) {return;}
    const prefix = `${selected.id}:${property}:`;
    setTransformDrafts((drafts) => Object.fromEntries(Object.entries(drafts).filter(([key]) => !key.startsWith(prefix))));
    updateSelected({ [property]: property === 'scale' ? { x: 1, y: 1, z: 1 } : { x: 0, y: 0, z: 0 } } as Partial<SceneObjectDocument>);
  };
  const commitTransformDraft = (property: 'position' | 'rotation' | 'scale', axis: 'x' | 'y' | 'z', value: string) => {
    if (!selected) {return;}
    const key = `${selected.id}:${property}:${axis}`;
    const number = Number(value);
    if (value.trim() && Number.isFinite(number) && (property !== 'scale' || number > 0)) {
      updateSelected({ [property]: { ...selected[property], [axis]: number } } as Partial<SceneObjectDocument>);
    }
    setTransformDrafts((drafts) => {const next = { ...drafts }; delete next[key]; return next;});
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

  const projectSnapshot = (): SceneProjectDocument => ({
    ...projectRef.current,
    activeSceneId,
    scenes: projectRef.current.scenes.some((item) => item.id === activeSceneId)
      ? projectRef.current.scenes.map((item) => item.id === activeSceneId ? sceneRef.current : item)
      : [...projectRef.current.scenes, sceneRef.current],
  });

  const exportProject = () => {
    try {
      const blob = new Blob([serializeSceneProject(projectSnapshot())], { type: 'application/json' });
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = `${projectRef.current.scenes[0]?.name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-') || 'aperam'}-projeto.json`; link.click(); URL.revokeObjectURL(url);
      setMessage('Projeto completo exportado: cenas e biblioteca de componentes.');
    } catch (error) {setMessage(error instanceof Error ? error.message : 'Não foi possível exportar o projeto.');}
  };

  const exportRecoveryProject = () => {
    if (!recoveryProject) {return;}
    const blob = new Blob([serializeSceneProject(recoveryProject)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a');
    link.href = url; link.download = `${recoveryProject.scenes[0]?.name ?? 'rascunho'}-rascunho-recuperado.json`; link.click(); URL.revokeObjectURL(url);
    setMessage('Rascunho recuperado exportado; a cópia local original foi preservada.');
  };

  const exportInvalidDraft = () => {
    if (!invalidDraftRaw) {return;}
    const blob = new Blob([invalidDraftRaw], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a');
    link.href = url; link.download = 'rascunho-3d-invalido-preservado.json'; link.click(); URL.revokeObjectURL(url);
    setMessage('Conteúdo inválido do rascunho exportado para inspeção.');
  };

  const useRecoveryProject = () => {
    if (!recoveryProject || !window.confirm('Substituir o projeto ativo pelo rascunho local recuperado? Exporte uma cópia antes se quiser manter as duas versões.')) {return;}
    const recovered = deserializeSceneProject(serializeSceneProject(recoveryProject));
    localDraftConflictRef.current = false; setRecoveryProject(undefined); setDraftStatus('local');
    projectRef.current = recovered; setProject(recovered); setActiveSceneId(recovered.activeSceneId);
    const nextScene = recovered.scenes.find((item) => item.id === recovered.activeSceneId)!;
    sceneRef.current = nextScene; setScene(nextScene); engineRef.current?.setScene(nextScene);
    historyRef.current = new SceneHistory(nextScene); sceneHistoriesRef.current.set(nextScene.id, historyRef.current);
    setMessage('Rascunho local recuperado. Revise-o e use Salvar no cabeçalho para gravar no servidor.');
  };

  const discardRecoveryProject = () => {
    if (!recoveryProject || !window.confirm('Descartar somente a cópia recuperada em memória e manter o projeto servidor ativo? A cópia local no navegador não será apagada.')) {return;}
    try {
      localStorage.setItem(`${storageKey}:recovery:${Date.now()}`, serializeProjectDraftEnvelope(recoveryProject));
      const serverProject = serverProjectRef.current ? deserializeSceneProject(serializeSceneProject(serverProjectRef.current)) : projectSnapshot();
      const serverFingerprint = serverProjectRef.current ? serializeSceneProject(serverProjectRef.current) : undefined;
      localStorage.setItem(storageKey, serializeProjectDraftEnvelope(serverProject, serverVersion, serverFingerprint));
      projectRef.current = serverProject; setProject(serverProject); setActiveSceneId(serverProject.activeSceneId);
      const nextScene = serverProject.scenes.find((item) => item.id === serverProject.activeSceneId) ?? createDefaultScene();
      sceneRef.current = nextScene; setScene(nextScene); engineRef.current?.setScene(nextScene);
    } catch {setMessage('Não foi possível arquivar o rascunho recuperado. Exporte-o antes de continuar.'); return;}
    localDraftConflictRef.current = false; setRecoveryProject(undefined); setDraftStatus('none'); onDraftStatusChange?.('none');
    lastNotifiedProjectFingerprintRef.current = serializeSceneProject(projectRef.current);
    setMessage('Versão do servidor mantida. O rascunho alternativo foi arquivado e a cópia original não foi apagada.');
  };

  const importProject = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    if (!file) {return;}
    try {
      const imported = deserializeSceneProject(await file.text());
      projectRef.current = imported; setProject(imported); setActiveSceneId(imported.activeSceneId);
      const nextScene = imported.scenes.find((item) => item.id === imported.activeSceneId)!;
      sceneHistoriesRef.current = new Map(imported.scenes.map((item) => [item.id, new SceneHistory(item)]));
      historyRef.current = sceneHistoriesRef.current.get(imported.activeSceneId);
      sceneRef.current = nextScene; setScene(nextScene); setSelection([], undefined); engineRef.current?.setScene(nextScene);
      setMessage(`Projeto importado com ${imported.scenes.length} cena(s) e ${imported.components.length} componente(s).`);
    } catch (error) {setMessage(error instanceof Error ? error.message : 'Não foi possível importar o projeto.');}
  };

  const importComponentDefinition = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    if (!file) {return;}
    try {
      if (file.size > 250_000) {throw new Error('A definição de componente excede 250 KB.');}
      const candidate = JSON.parse(await file.text()) as CustomComponentDefinition;
      const nextId = `component-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const imported: CustomComponentDefinition = { ...candidate, id: nextId };
      const existing = projectRef.current.components;
      const projectToValidate = { ...projectRef.current, components: [...existing, imported] };
      if (!validateSceneProject(projectToValidate)) {throw new Error('A definição não passou pela validação do projeto.');}
      projectRef.current = projectToValidate; setProject(projectToValidate); setMessage(`Definição “${imported.name}” v${imported.version} importada sem executar o código-fonte.`);
    } catch (error) {setMessage(error instanceof Error ? error.message : 'Não foi possível importar a definição.');}
  };

  const importScene = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) {return;}
    try {
      if (file.size > 5_000_000) {throw new Error('O arquivo excede o limite de 5 MB.');}
      const imported = deserializeScene(await file.text());
      addProjectScene(imported, '');
      setMessage(`Cena “${imported.name}” importada como nova cena do projeto.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível importar a cena.');
    }
  };

  const saveScene = () => {
    try {
      const snapshot = projectSnapshot();
      const serializedProject = serializeSceneProject(snapshot);
      const baseServerFingerprint = serverProjectRef.current ? serializeSceneProject(serverProjectRef.current) : undefined;
      localStorage.setItem(storageKey, serializeProjectDraftEnvelope(snapshot, serverVersion, baseServerFingerprint));
      projectRef.current = snapshot; setProject(snapshot);
      setDraftStatus(serverProjectRef.current && serializedProject === baseServerFingerprint ? 'none' : 'local');
      setMessage('Rascunho local atualizado. Use Salvar no cabeçalho para persistir o projeto no Grafana; exporte JSON para backup.');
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
    const projection = sceneRef.current.camera.projection === 'perspective' ? 'orthographic' : 'perspective';
    engineRef.current?.setProjection(projection);
    const view = engineRef.current?.getCameraView('current', '');
    if (view) {commitDocument({ ...sceneRef.current, camera: { projection: view.projection, position: view.position, target: view.target, zoom: view.zoom } });}
  };

  const saveCameraView = () => {
    const name = cameraViewName.trim();
    const current = sceneRef.current;
    if (!name || (current.cameraViews ?? []).length >= 30) {setMessage('Informe um nome e mantenha até 30 pontos de vista.'); return;}
    const view = engineRef.current?.getCameraView(`view-${Date.now().toString(36)}-${idSequenceRef.current++}`, name);
    if (view) {commitDocument({ ...current, cameraViews: [...(current.cameraViews ?? []), view] }); setMessage(`Ponto de vista “${name}” salvo.`);}
  };

  const updateEnvironment = (patch: Partial<SceneEnvironment>) => {
    const current = sceneRef.current;
    const environment = { ...DEFAULT_SCENE_ENVIRONMENT, ...current.environment, ...patch };
    const next = commitDocument({ ...current, environment });
    engineRef.current?.setEnvironment(environment);
    engineRef.current?.setGridSettings(next.showGrid, environment.gridSize, environment.gridSpacing);
  };

  const applyBatchTransform = (operation: SceneTransformOperation) => {
    if (batchPreviewBefore) {return;}
    const current = sceneRef.current;
    const next = transformSceneObjects(current, selectedIds, operation);
    const changed = next.objects.filter((object, index) => object !== current.objects[index]);
    if (!changed.length) {setMessage('A seleção está vazia ou todos os equipamentos estão bloqueados.'); return;}
    setBatchPreviewBefore(current);
    commitDocument(next, false);
    changed.forEach((object) => engineRef.current?.update(object));
  };

  const confirmBatchPreview = () => {
    if (!batchPreviewBefore) {return;}
    historyRef.current?.push(sceneRef.current);
    setBatchPreviewBefore(undefined);
    setMessage('Transformação confirmada em uma operação de histórico.');
  };

  const cancelBatchPreview = () => {
    if (!batchPreviewBefore) {return;}
    const before = batchPreviewBefore;
    setBatchPreviewBefore(undefined);
    commitDocument(before, false);
    before.objects.forEach((object) => engineRef.current?.update(object));
    setMessage('Prévia de transformação cancelada.');
  };
  cancelBatchPreviewRef.current = cancelBatchPreview;

  const currentPivot = (): NonNullable<ReturnType<typeof getScenePivot>> => {
    if (pivotMode === 'individual') {return getScenePivot(sceneRef.current, selectedIds, pivotMode) ?? customPivot;}
    if (pivotMode === 'custom') {return customPivot;}
    if (pivotMode === 'group') {return getScenePivot(sceneRef.current, selectedIds, pivotMode, customPivot) ?? customPivot;}
    const bounds = engineRef.current?.getWorldBounds(selectedIds) ?? [];
    if (bounds.length) {
      const min = { x: Math.min(...bounds.map((item) => item.min.x)), y: Math.min(...bounds.map((item) => item.min.y)), z: Math.min(...bounds.map((item) => item.min.z)) };
      const max = { x: Math.max(...bounds.map((item) => item.max.x)), y: Math.max(...bounds.map((item) => item.max.y)), z: Math.max(...bounds.map((item) => item.max.z)) };
      return { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
    }
    return getScenePivot(sceneRef.current, selectedIds, 'selection') ?? customPivot;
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

  const connectionPortOptions = scene.objects.flatMap((object) => getSceneObjectPorts(object).map((port) => ({
    value: JSON.stringify([object.id, port.id]), label: `${object.name} · ${port.label}`,
  })));
  const fluidPortOptions = scene.objects.flatMap((object) => getSceneObjectPorts(object).filter((port) => port.kind === 'fluid').map((port) => ({
    value: JSON.stringify([object.id, port.id]), label: `${object.name} · ${port.label}`,
  })));
  const updatePipeRoute = (id: string, patch: Partial<ScenePipeRoute>) => {
    const current = sceneRef.current;
    const next = { ...current, pipes: (current.pipes ?? []).map((route) => route.id === id ? { ...route, ...patch } : route) };
    const committed = commitDocument(next);
    engineRef.current?.setPipes(committed.pipes ?? []);
  };
  const removePipeRoute = (id: string) => {
    const current = sceneRef.current;
    if (current.objects.some((object) => object.animations?.some((animation) => animation.type === 'flow' && animation.routeId === id))) {
      setMessage('Esta tubulação está sendo usada por um fluxo visual. Remova ou redirecione essa animação antes de excluir o trajeto.');
      return;
    }
    const committed = commitDocument({ ...current, pipes: (current.pipes ?? []).filter((item) => item.id !== id) });
    engineRef.current?.setPipes(committed.pipes ?? []);
  };
  const startPipeDraft = () => {
    let from: SceneConnectionEndpoint | undefined;
    try {const parsed = JSON.parse(pipeFrom) as [string, string]; if (parsed.length === 2) {from = { objectId: parsed[0], portId: parsed[1] };}} catch { /* trecho livre */ }
    const position = from ? engineRef.current?.getWorldPortPosition(from) : undefined;
    const points = position ? [position] : [];
    setPipeDraftPoints(points);
    setPipeToolActive(true);
    if (points.length) {engineRef.current?.setPipePreview(points, pipeDiameter, pipeColor);}
    setMessage(points.length ? 'Origem definida. Clique no plano para adicionar pontos; finalize no inspetor.' : 'Trecho livre iniciado. Clique no plano para adicionar pontos.');
  };
  const cancelPipeDraft = () => {
    engineRef.current?.clearPipePreview();
    setPipeToolActive(false);
    setPipeDraftPoints([]);
    setMessage('Construção da tubulação cancelada.');
  };
  cancelPipeDraftRef.current = cancelPipeDraft;
  const appendPipePoint = (clientX: number, clientY: number) => {
    const point = engineRef.current?.getWorkPlanePoint(clientX, clientY, sceneRef.current.workPlane ?? { kind: 'horizontal', height: 0 });
    if (!point) {return;}
    setPipeDraftPoints((current) => {
      const additions = pipeRouting === 'orthogonal' && current.length ? appendOrthogonalPoints(current, point) : [point];
      const next = [...current, ...additions];
      engineRef.current?.setPipePreview(next, pipeDiameter, pipeColor);
      return next;
    });
  };
  const finishPipeDraft = (toEndpoint?: SceneConnectionEndpoint) => {
    let points = pipeDraftPoints;
    if (toEndpoint) {
      const target = engineRef.current?.getWorldPortPosition(toEndpoint);
      if (!target) {setMessage('A porta de destino não está disponível.'); return;}
      points = [...points, ...(pipeRouting === 'orthogonal' && points.length ? appendOrthogonalPoints(points, target) : [target])];
    }
    const cleaned = points.filter((point, index) => !index || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y, point.z - points[index - 1].z) > 1e-4);
    const current = sceneRef.current;
    if (cleaned.length < 2) {setMessage('Adicione ao menos dois pontos para criar o trecho.'); return;}
    if (current.objects.length + (current.pipes?.length ?? 0) >= 500) {setMessage('Limite de 500 equipamentos e trajetos atingido.'); return;}
    let from: SceneConnectionEndpoint | undefined; let to = toEndpoint;
    let adapterWarning = '';
    try {const parsed = JSON.parse(pipeFrom) as [string, string]; if (parsed.length === 2) {from = { objectId: parsed[0], portId: parsed[1] };}} catch { /* origem livre */ }
    if (!to && pipeTo) {try {const parsed = JSON.parse(pipeTo) as [string, string]; if (parsed.length === 2) {to = { objectId: parsed[0], portId: parsed[1] };}} catch { /* destino livre */ }}
    if (from && to) {
      const fromObject = current.objects.find((object) => object.id === from!.objectId);
      const toObject = current.objects.find((object) => object.id === to!.objectId);
      const fromPort = fromObject && getSceneObjectPorts(fromObject).find((port) => port.id === from!.portId);
      const toPort = toObject && getSceneObjectPorts(toObject).find((port) => port.id === to!.portId);
      if (!fromPort || !toPort) {setMessage('A rota referencia uma porta que não existe mais.'); return;}
      const compatibility = evaluatePortCompatibility(fromPort, toPort);
      if (compatibility.status === 'incompatible') {setMessage(`Portas incompatíveis para tubulação: ${compatibility.reason}.`); return;}
      if (compatibility.status === 'adapter-required') {adapterWarning = ` Diâmetros diferentes (${compatibility.leftDiameter} m / ${compatibility.rightDiameter} m); avalie um adaptador.`;}
    }
    const route: ScenePipeRoute = { id: `pipe-${Date.now().toString(36)}-${idSequenceRef.current++}`, name: pipeName.trim().slice(0, 120) || 'Tubulação', points: cleaned, diameter: pipeDiameter, color: pipeColor, opacity: pipeOpacity, material: pipeMaterial, routing: pipeRouting, ...(from ? { from } : {}), ...(to ? { to } : {}), flowDirection: 1, flowSpeed: 1, flowVisible: false };
    const committed = commitDocument({ ...current, pipes: [...(current.pipes ?? []), route] });
    engineRef.current?.setPipes(committed.pipes ?? []);
    engineRef.current?.clearPipePreview();
    setPipeDraftPoints([]); setPipeToolActive(false); setMessage(`Trajeto “${route.name}” criado (${cleaned.length} pontos).${adapterWarning}`);
  };
  const saveConnection = () => {
    let fromParts: [string, string]; let toParts: [string, string];
    try {fromParts = JSON.parse(connectionFrom) as [string, string]; toParts = JSON.parse(connectionTo) as [string, string];}
    catch {setMessage('Selecione duas portas de conexão.'); return;}
    if (fromParts.length !== 2 || toParts.length !== 2 || fromParts[0] === toParts[0]) {setMessage('Uma conexão deve ligar portas de dois equipamentos diferentes.'); return;}
    const fromObject = scene.objects.find((object) => object.id === fromParts[0]);
    const toObject = scene.objects.find((object) => object.id === toParts[0]);
    const fromPort = fromObject && getSceneObjectPorts(fromObject).find((port) => port.id === fromParts[1]);
    const toPort = toObject && getSceneObjectPorts(toObject).find((port) => port.id === toParts[1]);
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
    const sourcePort = source && getSceneObjectPorts(source).find((port) => port.id === from[1]);
    const destinationPort = destination && getSceneObjectPorts(destination).find((port) => port.id === to[1]);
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
  const filteredEquipment = libraryTab === 'custom' ? [] : filterEquipmentDefinitions(equipmentSearch, libraryTab === 'favorites' ? 'all' : equipmentCategory, libraryTab === 'favorites' ? favorites : undefined);
  const filteredComponents = libraryTab === 'custom' || libraryTab === 'favorites'
    ? project.components.filter((component) => (libraryTab !== 'favorites' || component.favorite === true) && `${component.name} ${component.description} ${component.category}`.toLocaleLowerCase().includes(equipmentSearch.toLocaleLowerCase()))
    : [];

  useEffect(() => {
    if (!active || !simulation.playing) {return undefined;}
    const timer = window.setInterval(() => {
      setSimulation((current) => current.failed ? current : { ...current, temperature: 840 + Math.sin(Date.now() / 4500) * 18 });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active, simulation.playing, simulation.failed]);

  const ui = {
    shell: { position: 'relative' as const, display: 'flex', flexDirection: 'column' as const, width: '100%', height: '100%', minHeight: 0, color: dark ? '#dce5ec' : '#1d2b36', background: dark ? '#111a22' : '#f2f5f7', fontFamily: 'Inter, system-ui, sans-serif', fontSize: 12 },
    toolbar: { position: 'relative' as const, zIndex: 8, display: 'flex', alignItems: 'center', alignContent: 'center', gap: 6, rowGap: 4, minHeight: 52, padding: '5px 10px', borderBottom: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#192630' : '#ffffff', flexWrap: 'wrap' as const, overflow: 'visible' as const },
    menu: { position: 'relative' as const, flex: '0 0 auto', listStyle: 'none' },
    menuPopover: { position: 'absolute' as const, top: 'calc(100% + 8px)', left: 0, zIndex: 20, display: 'grid', gap: 7, width: 260, maxHeight: 'min(70vh, 620px)', overflow: 'auto' as const, padding: 10, border: `1px solid ${dark ? '#3b5363' : '#cbd4da'}`, borderRadius: 8, color: 'inherit', background: dark ? '#17232c' : '#fff', boxShadow: '0 12px 30px rgba(0,0,0,.28)' },
    menuAction: { display: 'flex', alignItems: 'center', minHeight: 34, width: '100%', padding: '7px 9px', border: `1px solid ${dark ? '#324957' : '#e1e7ea'}`, borderRadius: 5, textAlign: 'left' as const, color: 'inherit', background: dark ? '#1b2c37' : '#f8fafb', cursor: 'pointer' },
    menuGrid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 5 },
    menuHint: { margin: '3px 0', color: dark ? '#9cadb9' : '#637682', fontSize: 11, lineHeight: 1.45 },
    inspectorSection: { margin: '8px 0', padding: '7px 8px', border: `1px solid ${dark ? '#324957' : '#d6dfe4'}`, borderRadius: 5, minWidth: 0 },
    submenu: { padding: 7, border: `1px solid ${dark ? '#324957' : '#e1e7ea'}`, borderRadius: 5 },
    modeGroup: { display: 'flex', alignItems: 'center', gap: 2, padding: 3, borderRadius: 7, background: dark ? '#101a22' : '#edf1f3' },
    modeButton: (selected: boolean) => ({ minHeight: 29, padding: '5px 8px', border: `1px solid ${selected ? '#d82b91' : 'transparent'}`, borderRadius: 5, color: 'inherit', background: selected ? (dark ? '#3a2540' : '#fae7f2') : 'transparent', cursor: 'pointer' }),
    iconButton: { width: 34, height: 34, border: `1px solid ${dark ? '#3b5363' : '#bdcbd4'}`, borderRadius: 7, color: 'inherit', background: dark ? '#223543' : '#fff', cursor: 'pointer' },
    toolRail: { position: 'absolute' as const, zIndex: 4, top: '50%', left: 12, transform: 'translateY(-50%)', display: 'grid', gap: 4, padding: 5, border: `1px solid ${dark ? '#3b5363' : '#bdcbd4'}`, borderRadius: 9, background: dark ? 'rgba(18,29,38,.96)' : 'rgba(255,255,255,.96)', boxShadow: '0 5px 18px rgba(0,0,0,.28)' },
    toolButton: (selected: boolean) => ({ width: 36, height: 36, padding: 0, border: `1px solid ${selected ? '#df3a9c' : dark ? '#344956' : '#d5dfe4'}`, borderRadius: 6, color: 'inherit', background: selected ? (dark ? '#432442' : '#fae7f2') : (dark ? '#1b2a34' : '#fff'), cursor: 'pointer', fontSize: 15 }),
    contextBar: { position: 'absolute' as const, zIndex: 4, top: 12, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 7, maxWidth: 'calc(100% - 150px)', flexWrap: 'wrap' as const, padding: '6px 8px', border: `1px solid ${dark ? '#3b5363' : '#bdcbd4'}`, borderRadius: 8, color: dark ? '#e0e8ee' : '#243541', background: dark ? 'rgba(19,30,39,.96)' : 'rgba(255,255,255,.96)', boxShadow: '0 5px 18px rgba(0,0,0,.24)' },
    splitter: { position: 'relative' as const, zIndex: 3, width: 8, minWidth: 8, cursor: 'col-resize', touchAction: 'none', outlineOffset: -2, background: dark ? '#1b2932' : '#e9eef1' },
    button: { border: `1px solid ${dark ? '#3b5363' : '#bdcbd4'}`, borderRadius: 5, padding: '6px 9px', background: dark ? '#223543' : '#fff', color: 'inherit', cursor: 'pointer' },
    body: { position: 'relative' as const, display: 'grid', gridTemplateColumns: compact ? 'minmax(0, 1fr)' : editMode ? `${leftCollapsed ? 0 : leftPanelWidth}px 8px minmax(0, 1fr) 8px ${rightCollapsed ? 0 : rightPanelWidth}px` : 'minmax(0, 1fr)', flex: 1, minWidth: 0, minHeight: 0 },
    panel: { minWidth: 0, minHeight: 0, overflow: 'auto' as const, padding: 10, borderRight: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#17232c' : '#fff' },
    rightPanel: { minWidth: 0, minHeight: 0, overflow: 'auto' as const, padding: 10, borderLeft: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#17232c' : '#fff' },
    canvas: { position: 'relative' as const, minWidth: 0, minHeight: 0, overflow: 'hidden', background: '#101a23' },
    title: { margin: '2px 0 10px', color: dark ? '#e6edf2' : '#243541', fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' as const },
    rowButton: { display: 'flex', alignItems: 'center', width: '100%', gap: 7, margin: '3px 0', padding: '7px 8px', border: '1px solid transparent', borderRadius: 5, color: 'inherit', background: 'transparent', textAlign: 'left' as const, cursor: 'pointer' },
    input: { width: '100%', minWidth: 0, boxSizing: 'border-box' as const, padding: '6px 7px', border: `1px solid ${dark ? '#405462' : '#bdcbd4'}`, borderRadius: 4, color: dark ? '#dce5ec' : '#1d2b36', background: dark ? '#101a22' : '#fff', colorScheme: dark ? 'dark' as const : 'light' as const },
    field: { display: 'grid', gap: 5, marginBottom: 10, color: dark ? '#9cadb9' : '#5e707c', fontSize: 11 },
    status: { minHeight: 30, padding: '5px 10px', borderTop: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, color: dark ? '#95a7b5' : '#61737f', background: dark ? '#17232c' : '#fff' },
  };
  const cameraOffset = { x: scene.camera.position.x - scene.camera.target.x, y: scene.camera.position.y - scene.camera.target.y, z: scene.camera.position.z - scene.camera.target.z };
  const cameraYaw = Math.atan2(cameraOffset.x, cameraOffset.z) * 180 / Math.PI;
  const cameraPitch = Math.atan2(cameraOffset.y, Math.hypot(cameraOffset.x, cameraOffset.z)) * 180 / Math.PI;
  const resizePanelFromPointer = (side: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = side === 'left' ? leftPanelWidth : rightPanelWidth;
    const move = (pointerEvent: PointerEvent) => {
      const delta = pointerEvent.clientX - startX;
      if (side === 'left') {setLeftPanelWidth(Math.max(190, Math.min(420, startWidth + delta)));}
      else {setRightPanelWidth(Math.max(230, Math.min(480, startWidth - delta)));}
    };
    const stop = () => {window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop);};
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
  };
  const resizePanelByKeyboard = (side: 'left' | 'right', direction: number) => {
    if (side === 'left') {setLeftPanelWidth((width) => Math.max(190, Math.min(420, width + direction * 16)));}
    else {setRightPanelWidth((width) => Math.max(230, Math.min(480, width - direction * 16)));}
  };

  const enterProgrammingMode = () => {
    if (!showProgramming) {
      panelsBeforeProgramming.current = { leftCollapsed, rightCollapsed };
      setLeftCollapsed(true);
      setRightCollapsed(true);
    }
    setEditMode(true);
    setHasOpenedProgramming(true);
    setShowProgramming(true);
  };
  const leaveProgrammingMode = (nextEditMode: boolean) => {
    stopRuntime();
    setProgramPreviewOffset(0);
    setShowProgramming(false);
    setEditMode(nextEditMode);
    if (panelsBeforeProgramming.current) {
      setLeftCollapsed(panelsBeforeProgramming.current.leftCollapsed);
      setRightCollapsed(panelsBeforeProgramming.current.rightCollapsed);
      panelsBeforeProgramming.current = undefined;
    }
  };

  const positionAdaptiveMenu = (details: HTMLDetailsElement) => {
    const popover = details.querySelector<HTMLElement>('[data-vision3d-menu-popover]');
    const summary = details.querySelector<HTMLElement>(':scope > summary');
    if (!popover || !summary || !details.open) {return;}
    const margin = 8;
    const width = Math.min(360, Math.max(220, window.innerWidth - margin * 2));
    popover.style.position = 'fixed'; popover.style.width = `${width}px`; popover.style.maxWidth = `calc(100vw - ${margin * 2}px)`;
    popover.style.maxHeight = `min(70vh, 620px)`; popover.style.overflowY = 'auto'; popover.style.overflowX = 'hidden';
    popover.style.left = '0'; popover.style.right = 'auto'; popover.style.top = '0';
    const trigger = summary.getBoundingClientRect();
    const bounds = popover.getBoundingClientRect();
    const left = Math.max(margin, Math.min(trigger.left, window.innerWidth - bounds.width - margin));
    const top = Math.max(margin, Math.min(trigger.bottom + 6, window.innerHeight - bounds.height - margin));
    popover.style.left = `${left}px`; popover.style.top = `${top}px`;
  };

  const handleTopMenuToggle = (details: HTMLDetailsElement) => {
    if (!details.open) {if (details.querySelector(':scope > summary')?.textContent?.includes('Conexões')) {setConnectionToolActive(false);} return;}
    toolbarRef.current?.querySelectorAll<HTMLDetailsElement>('[data-vision3d-top-menu][open]').forEach((other) => {
      if (other !== details) {other.open = false;}
    });
    topMenuRef.current = details;
    window.requestAnimationFrame(() => positionAdaptiveMenu(details));
  };

  const renderCustomNode = (objectId: string, node: NonNullable<SceneObjectDocument['customModel']>['nodes'][number]): React.ReactNode => {
    const children = selected?.id === objectId ? selected.customModel?.nodes.filter((candidate) => candidate.parentId === node.id) ?? [] : scene.objects.find((object) => object.id === objectId)?.customModel?.nodes.filter((candidate) => candidate.parentId === node.id) ?? [];
    const expanded = expandedCustomNodes.includes(`${objectId}:${node.id}`);
    return <div key={node.id} style={{ marginLeft: 8 }}>
      <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
        {children.length > 0 ? <button type="button" aria-label={`${expanded ? 'Recolher' : 'Expandir'} subpartes ${node.name}`} aria-expanded={expanded} style={ui.button} onClick={() => setExpandedCustomNodes((current) => expanded ? current.filter((id) => id !== `${objectId}:${node.id}`) : [...current, `${objectId}:${node.id}`])}>{expanded ? '▾' : '▸'}</button> : <span style={{ width: 24 }} />}
        <button type="button" style={{ ...ui.rowButton, flex: 1, minWidth: 0, textAlign: 'left', background: selectedCustomNodeId === node.id ? (dark ? '#51304d' : '#f7e7f1') : 'transparent' }} aria-pressed={selectedCustomNodeId === node.id} onClick={() => selectCustomNode(objectId, node.id)} onDoubleClick={() => {const name = window.prompt('Nome da subparte', node.name)?.trim(); if (name) {patchCustomNode(node.id, { name: name.slice(0, 120) });}}}>{node.visible ? '◈' : '○'} {node.name}</button>
        <button type="button" aria-label={`${node.visible ? 'Ocultar' : 'Mostrar'} subparte ${node.name}`} style={ui.button} onClick={() => patchCustomNode(node.id, { visible: !node.visible })}>{node.visible ? '◉' : '○'}</button>
        <button type="button" aria-label={`${node.locked ? 'Desbloquear' : 'Bloquear'} subparte ${node.name}`} style={ui.button} onClick={() => patchCustomNode(node.id, { locked: !node.locked })}>{node.locked ? '🔒' : '🔓'}</button>
      </div>
      {expanded && children.map((child) => renderCustomNode(objectId, child))}
    </div>;
  };

  useEffect(() => {
    const closeMenus = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') {return;}
      const open = toolbarRef.current?.querySelectorAll<HTMLDetailsElement>('[data-vision3d-top-menu][open]');
      if (!open?.length) {return;}
      if (event.type === 'pointerdown' && Array.from(open).some((menu) => menu.contains(event.target as Node))) {return;}
      open.forEach((menu) => {menu.open = false;});
      setConnectionToolActive(false);
      topMenuRef.current?.querySelector<HTMLElement>(':scope > summary')?.focus();
      topMenuRef.current = undefined;
    };
    const reposition = () => toolbarRef.current?.querySelectorAll<HTMLDetailsElement>('[data-vision3d-top-menu][open]').forEach(positionAdaptiveMenu);
    document.addEventListener('pointerdown', closeMenus);
    document.addEventListener('keydown', closeMenus);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {document.removeEventListener('pointerdown', closeMenus); document.removeEventListener('keydown', closeMenus); window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true);};
  }, []);

  return (
      <div ref={shellRef} style={{ ...ui.shell, pointerEvents: saving ? 'none' : 'auto' }} data-testid="vision3d-editor" aria-busy={saving}>
      <style>{`[data-testid=\"vision3d-toolbar\"] details > summary { cursor: pointer; list-style: none; padding: 7px 9px; border: 1px solid ${dark ? '#324957' : '#d6dfe4'}; border-radius: 6px; white-space: nowrap; } [data-testid=\"vision3d-toolbar\"] details[open] > summary { border-color: #d82b91; color: ${dark ? '#f3b5d9' : '#8d155d'}; } [data-testid=\"vision3d-toolbar\"] details > summary::-webkit-details-marker { display: none; }`}</style>
      <style>{`[data-testid=\"vision3d-editor\"] select { color-scheme: ${dark ? 'dark' : 'light'}; } [data-testid=\"vision3d-editor\"] select option { color: ${dark ? '#dce5ec' : '#1d2b36'}; background-color: ${dark ? '#17232c' : '#ffffff'}; }`}</style>
      <div ref={toolbarRef} style={ui.toolbar} data-testid="vision3d-toolbar">
        <strong style={{ color: dark ? '#e4edf3' : '#293c48', fontSize: 14, whiteSpace: 'nowrap' }}>Visão 3D</strong>
        {!compact && leftCollapsed && <button type="button" style={ui.iconButton} title="Expandir biblioteca" aria-label="Expandir painel esquerdo" onClick={() => setLeftCollapsed(false)}>◧</button>}
        {!compact && rightCollapsed && <button type="button" style={ui.iconButton} title="Expandir inspetor" aria-label="Expandir painel direito" onClick={() => setRightCollapsed(false)}>◨</button>}
        {editMode && <input aria-label="Nome da cena" style={{ ...ui.input, width: 170, flex: '0 1 170px' }} maxLength={120} value={scene.name} onChange={(event) => {const name = event.currentTarget.value; setScene((current) => ({ ...current, name }));}} />}
        <div role="group" aria-label="Modo do editor 3D" style={ui.modeGroup}>
          <button type="button" style={ui.modeButton(editMode && !showProgramming)} aria-pressed={editMode && !showProgramming} onClick={() => leaveProgrammingMode(true)}>Editor visual</button>
          <button type="button" style={ui.modeButton(showProgramming)} aria-pressed={showProgramming} onClick={enterProgrammingMode}>Código</button>
          <button type="button" style={ui.modeButton(!editMode)} aria-pressed={!editMode} onClick={() => leaveProgrammingMode(false)}>Visualização</button>
        </div>
        <div role="group" aria-label="Modo de dados" style={ui.modeGroup}>
          {(['simulation', 'online', 'historical'] as const).map((nextMode) => <button key={nextMode} type="button" style={ui.modeButton(dataMode === nextMode)} aria-pressed={dataMode === nextMode} onClick={() => setDataMode(nextMode)}>{nextMode === 'simulation' ? 'Simular' : nextMode === 'online' ? 'Online' : 'Histórico'}</button>)}
        </div>
        {dataMode === 'online' && <select aria-label="Frequência de atualização" style={{ ...ui.input, width: 76 }} value={scene.pollingIntervalMs ?? 10_000} onChange={(event) => setScene((current) => ({ ...current, pollingIntervalMs: Number(event.currentTarget.value) }))}><option value={5000}>5 s</option><option value={10000}>10 s</option><option value={30000}>30 s</option><option value={60000}>60 s</option></select>}
        {dataMode === 'historical' && <input aria-label="Instante histórico" type="datetime-local" style={{ ...ui.input, width: 178 }} value={historicalAt} onChange={(event) => {setHistoricalAt(event.currentTarget.value); setScene((current) => ({ ...current, historicalAt: Date.parse(event.currentTarget.value) }));}} />}
        <span aria-hidden="true" style={{ flex: '1 1 16px', minWidth: 16 }} />
        {editMode && <>
          <details data-vision3d-top-menu="true" onToggle={(event) => handleTopMenuToggle(event.currentTarget)} style={ui.menu}><summary>Arquivo</summary><div data-vision3d-menu-popover="true" style={ui.menuPopover}>
            {draftStatus !== 'none' && <p role="status" style={ui.menuHint}>{draftStatus === 'local' ? 'Rascunho local: ainda não confirmado pelo servidor.' : draftStatus === 'conflict' ? 'Conflito: a versão contextual do servidor mudou. O rascunho foi preservado para recuperação.' : draftStatus === 'recovery' ? 'Rascunho fora do contexto ativo; não foi aplicado e está disponível para recuperação.' : 'Falha no rascunho local. Exporte antes de continuar.'}</p>}
            {recoveryProject && <><button type="button" style={ui.menuAction} onClick={exportRecoveryProject}>Exportar rascunho recuperado</button><button type="button" style={ui.menuAction} onClick={useRecoveryProject}>Usar rascunho local</button>{serverProjectRef.current && <button type="button" style={ui.menuAction} onClick={discardRecoveryProject}>Manter versão do servidor</button>}</>}
            {invalidDraftRaw && <button type="button" style={ui.menuAction} onClick={exportInvalidDraft}>Exportar rascunho inválido preservado</button>}
            <label style={ui.field}>Cenário demonstrativo<select aria-label="Cenário demonstrativo" style={ui.input} value={selectedExampleId} onChange={(event) => setSelectedExampleId(event.currentTarget.value as SceneExampleId)}>{SCENE_EXAMPLES.map((example) => <option key={example.id} value={example.id}>{example.label}</option>)}</select></label>
            <button type="button" style={ui.menuAction} onClick={() => createProjectScene('empty')}>Nova cena vazia</button>
            <button type="button" style={ui.menuAction} onClick={() => createProjectScene('demo')}>Criar cena de demonstração</button>
            <button type="button" style={ui.menuAction} onClick={() => createProjectScene('duplicate')}>Duplicar cena atual</button>
            <button type="button" style={ui.menuAction} onClick={exportProject}>Exportar projeto completo</button>
            <button type="button" style={ui.menuAction} onClick={() => projectImportRef.current?.click()}>Importar projeto</button>
            <input ref={projectImportRef} type="file" accept="application/json,.json" hidden aria-label="Importar projeto JSON" onChange={importProject} />
            <button type="button" style={ui.menuAction} onClick={exportScene}>Exportar cena ativa</button>
            <button type="button" style={ui.menuAction} onClick={() => importRef.current?.click()}>Importar cena para o projeto</button>
            <button type="button" style={ui.menuAction} onClick={saveScene}>Salvar local</button>
            <input ref={importRef} type="file" accept="application/json,.json" onChange={importScene} hidden aria-label="Importar cena JSON" />
          </div></details>
          <details data-vision3d-top-menu="true" onToggle={(event) => handleTopMenuToggle(event.currentTarget)} style={ui.menu}><summary>Editar</summary><div data-vision3d-menu-popover="true" style={ui.menuPopover}>
            <div style={ui.menuGrid}><button type="button" style={ui.menuAction} disabled={!canUndo} onClick={undo}>Desfazer</button><button type="button" style={ui.menuAction} disabled={!canRedo} onClick={redo}>Refazer</button><button type="button" style={ui.menuAction} onClick={() => setSelection(scene.objects.map((object) => object.id))}>Selecionar tudo</button><button type="button" style={ui.menuAction} onClick={() => setSelection([])}>Limpar seleção</button><button type="button" style={ui.menuAction} onClick={copySelection}>Copiar</button><button type="button" style={ui.menuAction} onClick={pasteSelection}>Colar</button><button type="button" style={ui.menuAction} disabled={!selectedIds.length} onClick={duplicateSelection}>Duplicar</button><button type="button" style={ui.menuAction} disabled={!selectedIds.length} onClick={deleteSelected}>Excluir</button><button type="button" style={ui.menuAction} disabled={selectedIds.length < 2} onClick={groupSelection}>Agrupar</button><button type="button" style={ui.menuAction} disabled={!selectedIds.some((id) => scene.objects.find((object) => object.id === id)?.groupId)} onClick={ungroupSelection}>Desagrupar</button></div>
            <div style={ui.menuGrid}><label style={ui.field}>Cópias em sequência<input aria-label="Quantidade de cópias em sequência" type="number" min="1" max="500" style={ui.input} value={sequenceCopies} onChange={(event) => setSequenceCopies(Math.max(1, Math.min(500, Number(event.currentTarget.value) || 1)))} /></label><label style={ui.field}>Eixo<select aria-label="Eixo da sequência" style={ui.input} value={sequenceAxis} onChange={(event) => setSequenceAxis(event.currentTarget.value as EditAxis)}><option value="x">X</option><option value="y">Y</option><option value="z">Z</option></select></label><label style={ui.field}>Espaçamento (m)<input aria-label="Espaçamento da sequência" type="number" min="0" step="any" style={ui.input} value={sequenceSpacing} onChange={(event) => setSequenceSpacing(Math.max(0, Number(event.currentTarget.value) || 0))} /></label><button type="button" style={ui.menuAction} disabled={!selectedIds.length} onClick={duplicateSequence}>Duplicar em sequência</button></div>
          </div></details>
          <details data-vision3d-top-menu="true" onToggle={(event) => handleTopMenuToggle(event.currentTarget)} style={ui.menu}><summary>Inserir</summary><div data-vision3d-menu-popover="true" style={ui.menuPopover}>
            <button type="button" style={ui.menuAction} onClick={() => {setLeftPanelTab('library'); setLeftCollapsed(false); if (compact) {setShowLibraryPanel(true);}}}>Abrir biblioteca de equipamentos</button>
            <button type="button" style={ui.menuAction} aria-pressed={pipeToolActive} onClick={() => {setActiveTool('pipe'); setConnectionToolActive(false); if (!pipeToolActive) {startPipeDraft();} else {cancelPipeDraftRef.current();}}}>Iniciar tubulação</button>
            <p style={ui.menuHint}>Escolha um equipamento na Biblioteca e clique no canvas ou arraste-o até a cena.</p>
          </div></details>
          <details data-vision3d-top-menu="true" onToggle={(event) => handleTopMenuToggle(event.currentTarget)} style={ui.menu}><summary>Transformar</summary><div data-vision3d-menu-popover="true" style={ui.menuPopover}>
            <div role="group" aria-label="Ferramenta de transformação" style={ui.modeGroup}>{(['translate','rotate','scale'] as TransformMode[]).map((item) => <button key={item} type="button" style={ui.modeButton(mode === item)} aria-pressed={mode === item} onClick={() => {setMode(item); setActiveTool(item); setAreaSelection(false); setPipeToolActive(false); setConnectionToolActive(false);}}>{item === 'translate' ? 'Mover' : item === 'rotate' ? 'Rotacionar' : 'Escalar'}</button>)}</div>
            <label style={ui.rowButton}><input aria-label="Ativar snap" type="checkbox" checked={snapEnabled} onChange={(event) => setSnapEnabled(event.currentTarget.checked)} /> Snap de transformação</label>
            <label style={ui.rowButton}><input aria-label="Snap automático entre portas" type="checkbox" checked={portSnapEnabled} onChange={(event) => setPortSnapEnabled(event.currentTarget.checked)} /> Snap entre portas</label>
            <label style={ui.field}>Posição · {positionStep} m<input aria-label="Incremento de posição" type="number" min="0.01" step="any" style={ui.input} value={positionStep} onChange={(event) => setPositionStep(Math.max(0.01, Number(event.currentTarget.value) || 0.01))} /></label>
            <label style={ui.field}>Ângulo · {rotationStep}°<input aria-label="Incremento angular" type="number" min="0.1" max="360" step="any" style={ui.input} value={rotationStep} onChange={(event) => setRotationStep(Math.max(0.1, Number(event.currentTarget.value) || 0.1))} /></label>
            <label style={ui.field}>Escala · {scaleStep}<input aria-label="Incremento de escala" type="number" min="0.01" step="any" style={ui.input} value={scaleStep} onChange={(event) => setScaleStep(Math.max(0.01, Number(event.currentTarget.value) || 0.01))} /></label>
            <label style={ui.field}>Eixos<select aria-label="Espaço da transformação" style={ui.input} value={transformSpace} onChange={(event) => setTransformSpace(event.currentTarget.value as 'world' | 'local')}><option value="world">Global</option><option value="local">Local</option></select></label>
            <label style={ui.field}>Pivô<select aria-label="Pivô da transformação" style={ui.input} value={pivotMode} onChange={(event) => setPivotMode(event.currentTarget.value as typeof pivotMode)}><option value="selection">Centro da seleção</option><option value="individual">Individual</option><option value="group">Pivô do grupo</option><option value="custom">Personalizado</option></select></label>
            <label style={ui.field}>Alinhar / distribuir<select aria-label="Eixo de alinhamento e distribuição" style={ui.input} value={arrangeAxis} onChange={(event) => setArrangeAxis(event.currentTarget.value as EditAxis)}><option value="x">X</option><option value="y">Y</option><option value="z">Z</option></select></label>
            <div style={ui.menuGrid}><button type="button" style={ui.menuAction} disabled={selectedIds.length < 2} onClick={() => arrangeSelection('align-center', arrangeAxis)}>Alinhar centros</button><button type="button" style={ui.menuAction} disabled={selectedIds.length < 3} onClick={() => arrangeSelection('distribute-centers', arrangeAxis)}>Distribuir centros</button></div>
            <details style={ui.submenu}><summary>Transformação numérica múltipla</summary><p style={ui.menuHint}>Abra o inspetor ou selecione vários objetos para aplicar valores por eixo.</p></details>
          </div></details>
          <details data-vision3d-top-menu="true" onToggle={(event) => handleTopMenuToggle(event.currentTarget)} style={ui.menu} open={connectionToolActive}><summary onClick={(event) => {event.preventDefault(); setConnectionToolActive((value) => !value); setActiveTool('connect');}}>Conexões</summary><div data-vision3d-menu-popover="true" style={ui.menuPopover}>
            <label style={ui.field}>Raio de encaixe (m)<input aria-label="Raio de detecção entre portas" type="number" min="0.05" max="10" step="0.05" style={ui.input} value={portSnapRadius} onChange={(event) => setPortSnapRadius(Math.max(0.05, Math.min(10, Number(event.currentTarget.value) || 0.05)))} /></label>
            <label style={ui.rowButton}><input aria-label="Ativar snap de portas" type="checkbox" checked={portSnapEnabled} onChange={(event) => setPortSnapEnabled(event.currentTarget.checked)} /> Snap de portas</label>
            <button type="button" style={ui.menuAction} onClick={() => {setConnectionToolActive(true); setShowInspectorPanel(true);}}>Editar portas e conexões no inspetor</button>
            <button type="button" style={ui.menuAction} disabled={!connectionFrom || !connectionTo} onClick={saveConnection}>Conectar portas</button>
            <p style={ui.menuHint}>Conexões são visuais; não propagam vazão, pressão nem comandos.</p>
          </div></details>
          <details data-vision3d-top-menu="true" onToggle={(event) => handleTopMenuToggle(event.currentTarget)} style={ui.menu}><summary>Câmera</summary><div data-vision3d-menu-popover="true" style={{ ...ui.menuPopover, right: 0, left: 'auto' }}>
            <div style={ui.menuGrid}><button type="button" style={ui.menuAction} onClick={() => engineRef.current?.centerCamera()}>Centralizar</button><button type="button" style={ui.menuAction} onClick={() => engineRef.current?.frameScene()}>Enquadrar cena</button><button type="button" style={ui.menuAction} disabled={!selectedIds.length} onClick={() => engineRef.current?.frameSelection(selectedIds)}>Enquadrar seleção</button><button type="button" style={ui.menuAction} onClick={() => engineRef.current?.resetCamera()}>Reset</button><button type="button" style={ui.menuAction} onClick={toggleProjection}>{scene.camera.projection === 'perspective' ? 'Perspectiva' : 'Ortográfica'}</button></div>
            <div style={ui.menuGrid}>{(['top','bottom','front','back','left','right','isometric'] as const).map((view) => <button key={view} type="button" style={ui.menuAction} onClick={() => engineRef.current?.setStandardView(view)}>{({ top: 'Superior', bottom: 'Inferior', front: 'Frontal', back: 'Traseira', left: 'Esquerda', right: 'Direita', isometric: 'Isométrica' })[view]}</button>)}</div>
            <label style={ui.field}>Salvar ponto de vista<input aria-label="Nome do ponto de vista" style={ui.input} value={cameraViewName} maxLength={120} onChange={(event) => setCameraViewName(event.currentTarget.value)} /></label><button type="button" style={ui.menuAction} onClick={saveCameraView}>Salvar vista atual</button>
            {(scene.cameraViews ?? []).map((view) => <div key={view.id} style={ui.menuGrid}><button type="button" style={ui.menuAction} onClick={() => engineRef.current?.restoreCameraView(view)}>{view.name}</button><button type="button" style={ui.menuAction} aria-label={`Excluir vista ${view.name}`} onClick={() => commitDocument({ ...sceneRef.current, cameraViews: (sceneRef.current.cameraViews ?? []).filter((item) => item.id !== view.id) })}>Remover</button></div>)}
          </div></details>
          <details data-vision3d-top-menu="true" onToggle={(event) => handleTopMenuToggle(event.currentTarget)} style={ui.menu}><summary>Ambiente</summary><div data-vision3d-menu-popover="true" style={{ ...ui.menuPopover, right: 0, left: 'auto' }}>
            <div style={ui.menuGrid}><button type="button" style={ui.menuAction} aria-pressed={scene.showGrid} onClick={() => toggleSceneHelper('showGrid')}>Grade {scene.showGrid ? 'on' : 'off'}</button><button type="button" style={ui.menuAction} aria-pressed={scene.showAxes} onClick={() => toggleSceneHelper('showAxes')}>Eixos {scene.showAxes ? 'on' : 'off'}</button><button type="button" style={ui.menuAction} aria-pressed={scene.shadowsEnabled} onClick={() => {const shadowsEnabled = !scene.shadowsEnabled; setScene((current) => ({ ...current, shadowsEnabled })); engineRef.current?.setShadows(shadowsEnabled);}}>Sombras {scene.shadowsEnabled ? 'on' : 'off'}</button><button type="button" style={ui.menuAction} aria-pressed={labelMode !== 'hidden'} onClick={() => setLabelMode((current) => current === 'hidden' ? 'selected' : 'hidden')}>Etiquetas {labelMode === 'hidden' ? 'off' : 'on'}</button><button type="button" style={ui.menuAction} onClick={toggleFullscreen}>Tela cheia</button></div>
            <label style={ui.field}>Etiquetas no canvas<select aria-label="Modo de etiquetas" style={ui.input} value={labelMode} onChange={(event) => setLabelMode(event.currentTarget.value as typeof labelMode)}><option value="hidden">Ocultas</option><option value="selected">Somente seleção</option><option value="compact">Compactas</option><option value="operational">Operacionais</option><option value="complete">Completas</option></select></label>
            <label style={ui.field}>Perfil gráfico<select aria-label="Perfil gráfico" style={ui.input} value={qualityProfile} onChange={(event) => setQualityProfile(event.currentTarget.value as GraphicsQualityProfile)}><option value="automatic">Automático</option><option value="economy">Econômico</option><option value="balanced">Balanceado</option><option value="high">Alta qualidade</option></select></label>
            <label style={ui.field}>Sobreposição na inserção<select aria-label="Comportamento de colisão" style={ui.input} value={collisionMode} onChange={(event) => setCollisionMode(event.currentTarget.value as typeof collisionMode)}><option value="off">Ignorar</option><option value="warn">Avisar</option><option value="block">Bloquear</option></select></label>
            <label style={ui.field}>Cor de fundo<input aria-label="Cor do fundo" type="color" style={ui.input} value={(scene.environment ?? DEFAULT_SCENE_ENVIRONMENT).backgroundColor} onChange={(event) => updateEnvironment({ backgroundColor: event.currentTarget.value })} /></label>
            <label style={ui.rowButton}><input aria-label="Plano de chão visível" type="checkbox" checked={(scene.environment ?? DEFAULT_SCENE_ENVIRONMENT).floorVisible} onChange={(event) => updateEnvironment({ floorVisible: event.currentTarget.checked })} /> Plano de chão</label>
            <label style={ui.field}>Plano de trabalho<select aria-label="Plano de trabalho" style={ui.input} value={scene.workPlane?.kind ?? 'horizontal'} onChange={(event) => {const kind = event.currentTarget.value as NonNullable<SceneDocument['workPlane']>['kind']; const objectId = sceneRef.current.workPlane?.objectId ?? sceneRef.current.objects.find((object) => object.visible)?.id; if (kind === 'object' && !objectId) {setMessage('Adicione um equipamento antes de escolher sua superfície.'); return;} commitDocument({ ...sceneRef.current, workPlane: { kind, height: sceneRef.current.workPlane?.height ?? 0, ...(kind === 'object' && objectId ? { objectId } : {}) } });}}><option value="horizontal">Horizontal XZ</option><option value="vertical-xy">Vertical XY</option><option value="vertical-yz">Vertical YZ</option><option value="object">Superfície de equipamento</option></select></label>
          </div></details>
        </>}
        {!editMode && <details data-vision3d-top-menu="true" onToggle={(event) => handleTopMenuToggle(event.currentTarget)} style={ui.menu}><summary>Câmera</summary><div data-vision3d-menu-popover="true" style={{ ...ui.menuPopover, right: 0, left: 'auto' }}>
          <div style={ui.menuGrid}>{(['top','bottom','front','back','left','right','isometric'] as const).map((view) => <button key={view} type="button" style={ui.menuAction} onClick={() => engineRef.current?.setStandardView(view)}>{({ top: 'Superior', bottom: 'Inferior', front: 'Frontal', back: 'Traseira', left: 'Esquerda', right: 'Direita', isometric: 'Isométrica' })[view]}</button>)}</div>
          <label style={ui.field}>Salvar ponto de vista<input aria-label="Nome do ponto de vista" style={ui.input} value={cameraViewName} maxLength={120} onChange={(event) => setCameraViewName(event.currentTarget.value)} /></label><button type="button" style={ui.menuAction} onClick={saveCameraView}>Salvar vista atual</button>
          {(scene.cameraViews ?? []).map((view) => <div key={view.id} style={ui.menuGrid}><button type="button" style={ui.menuAction} onClick={() => engineRef.current?.restoreCameraView(view)}>{view.name}</button><button type="button" style={ui.menuAction} aria-label={`Excluir vista ${view.name}`} onClick={() => commitDocument({ ...sceneRef.current, cameraViews: (sceneRef.current.cameraViews ?? []).filter((item) => item.id !== view.id) })}>Remover</button></div>)}
        </div></details>}
        <button type="button" style={ui.iconButton} aria-expanded={showDiagnostics} aria-label="Diagnóstico" title="Diagnóstico" onClick={() => setShowDiagnostics((current) => !current)}>◌</button>
      </div>
      {showDiagnostics && <section aria-label="Diagnóstico da Visão 3D" style={{ padding: 10, borderBottom: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#101a22' : '#fff' }}><div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}><strong>Renderer:</strong> {metrics.renderer ?? 'detectando'} <span>Perfil: {qualityProfile}</span><span>Objetos visíveis: {metrics.visibleObjectCount ?? 0}/{metrics.objectCount}</span><span>FPS {metrics.fps}</span><span>Frame {metrics.frameTimeMs.toFixed(1)} ms</span><span>Movimento: {metrics.activeMotionPaths ?? 0} trajetos · esteiras {metrics.transportAnimations ?? 0} · produtos {metrics.transientProducts ?? 0} · fluxo {metrics.flowAnimations ?? 0} · marcadores {metrics.flowMarkers ?? 0} · inválidos {metrics.invalidMotionReferences ?? 0} · limites {metrics.motionLimitsReached ?? 0} · pausados {metrics.pausedMotions ?? 0}</span><span>Bindings 3D {sceneBindings.length} · propriedades PI {operationalReadRequests.length} · tags únicas {uniqueReadTags} · Válidos {validSampleCount} · Desconhecidos {unknownQualityCount} · Inválidos {invalidSampleCount} · Bad quality {operationalBadCount} · Desatualizados {staleSampleCount + operationalStaleCount} · conversão inválida {operationalConversionErrors}</span><span>Origem {dataMode === 'simulation' ? 'fictícia' : 'PI/Grafana'} · Atualização {lastSampleUpdate ? new Date(lastSampleUpdate).toLocaleTimeString() : '—'}</span><span>Draw calls {metrics.drawCalls}</span><span>Triângulos {metrics.triangles}</span><span>Geometrias {metrics.geometries}</span><span>Materiais {metrics.materials}</span>{metrics.heapBytes !== undefined && <span>Heap {(metrics.heapBytes / 1048576).toFixed(1)} MiB</span>}{metrics.firstRenderMs !== undefined && <span>Primeiro frame {metrics.firstRenderMs.toFixed(0)} ms</span>}<button type="button" style={ui.button} onClick={() => void copyDiagnostics()}>Copiar relatório sanitizado</button></div><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 140, overflow: 'auto', marginBottom: 0 }}>{JSON.stringify({ metrics, profile: qualityProfile, operationalBindings: { requests: operationalReadRequests.length, uniquePropertyTags: uniqueOperationalTags, uniqueReadTags, badQuality: operationalBadCount, stale: operationalStaleCount, conversionErrors: operationalConversionErrors } }, null, 2)}</pre></section>}
      <div style={ui.body}>
        <aside style={{ ...ui.panel, gridColumn: !compact && editMode ? '1' : undefined, position: compact ? 'absolute' : 'relative', top: compact ? 0 : undefined, bottom: compact ? 0 : undefined, left: 0, zIndex: 3, width: compact ? 'min(220px, 75vw)' : leftPanelWidth, display: editMode && !leftCollapsed && (!compact || showLibraryPanel) ? 'block' : 'none' }} aria-label="Biblioteca e hierarquia">
          <h2 style={{ ...ui.title, display: 'flex', alignItems: 'center' }}><span style={{ flex: 1 }}>{leftPanelTab === 'library' ? 'Biblioteca' : leftPanelTab === 'scene' ? 'Cena' : 'Camadas'}</span>{!compact && <><button type="button" style={ui.button} title="Restaurar largura padrão" aria-label="Restaurar largura do painel esquerdo" onClick={() => setLeftPanelWidth(250)}>↔</button><button type="button" style={ui.button} aria-label="Recolher painel esquerdo" onClick={() => setLeftCollapsed(true)}>‹</button></>}</h2>
          <nav aria-label="Abas do painel esquerdo" style={{ display: 'flex', gap: 3, marginBottom: 10, minWidth: 0, overflow: 'hidden' }}>{([['library', 'Biblioteca'], ['scene', 'Cena'], ['layers', 'Camadas']] as const).map(([tab, label]) => <button key={tab} type="button" style={{ ...ui.button, flex: '1 1 0', minWidth: 0, padding: '5px 4px', fontSize: 10, whiteSpace: 'nowrap', borderColor: leftPanelTab === tab ? '#d82b91' : undefined }} aria-pressed={leftPanelTab === tab} onClick={() => setLeftPanelTab(tab)}>{label}</button>)}</nav>
          <div style={{ display: leftPanelTab === 'library' ? 'block' : 'none' }}>
          <label style={ui.field}>Pesquisar equipamentos<input aria-label="Pesquisar equipamentos" value={equipmentSearch} onChange={(event) => setEquipmentSearch(event.currentTarget.value)} style={ui.input} placeholder="Nome ou descrição" /></label>
          <nav aria-label="Filtros da biblioteca" style={{ display: 'flex', gap: 3, marginBottom: 8 }}>
            {([['native', 'Nativos'], ['custom', 'Personalizados'], ['favorites', 'Favoritos']] as const).map(([tab, label]) => <button key={tab} type="button" style={{ ...ui.button, flex: '1 1 0', minWidth: 0, padding: '5px 3px', fontSize: 10, borderColor: libraryTab === tab ? '#d82b91' : undefined }} aria-pressed={libraryTab === tab} onClick={() => setLibraryTab(tab)}>{label}</button>)}
          </nav>
          {libraryTab === 'native' && <label style={ui.field}>Categoria<select aria-label="Categoria de equipamentos" style={{ ...ui.input, color: dark ? '#dce5ec' : '#1d2b36', backgroundColor: dark ? '#17232c' : '#ffffff', colorScheme: dark ? 'dark' : 'light' }} value={equipmentCategory} onChange={(event) => setEquipmentCategory(event.currentTarget.value as EquipmentCategory | 'all')}><option style={{ color: dark ? '#dce5ec' : '#1d2b36', backgroundColor: dark ? '#17232c' : '#ffffff' }} value="all">Todas</option>{EQUIPMENT_CATEGORIES.map((category) => <option style={{ color: dark ? '#dce5ec' : '#1d2b36', backgroundColor: dark ? '#17232c' : '#ffffff' }} key={category.id} value={category.id}>{category.label}</option>)}</select></label>}
          <div data-testid="vision3d-equipment-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 88px), 1fr))', gap: 5, minWidth: 0, overflowX: 'hidden' }}>
            {filteredEquipment.map((item) => <div key={item.type} style={{ position: 'relative', minWidth: 0, marginBottom: 3, border: `1px solid ${dark ? '#2c3c47' : '#e1e7ea'}`, borderRadius: 5 }}>
              <button type="button" draggable aria-label={`Inserir ${item.label}`} title={`${item.label} — ${item.description} · ${item.animations.join(', ') || 'sem animações'} · ${item.ports?.length ?? 0} portas · arraste ou clique para inserir`} onDragStart={(event) => beginEquipmentDrag(event, item.type)} onDragEnd={() => {if (placementCoordinates) {engineRef.current?.cancelPlacement(); setPlacementCoordinates(undefined);}}} style={{ ...ui.rowButton, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: '24px auto', justifyItems: 'center', textAlign: 'center', alignItems: 'center', gap: 1, minWidth: 0, minHeight: 54, margin: 0, padding: '20px 3px 3px' }} onClick={() => addEquipment(item.type)}>
                <EquipmentThumbnail type={item.type} color={item.color} compact />
                <span style={{ minWidth: 0, overflowWrap: 'break-word', lineHeight: 1.2 }}><strong style={{ fontSize: 10 }}>{item.label}</strong><small style={{ display: 'none' }}>{item.animations.join(' · ') || 'Estático'}{item.ports?.length ? ` · ${item.ports.length} portas` : ''}</small></span>
              </button>
              <button type="button" aria-label={`${favorites.includes(item.type) ? 'Remover dos' : 'Adicionar aos'} favoritos: ${item.label}`} title="Favorito" style={{ ...ui.button, position: 'absolute', top: 2, right: 2, width: 18, height: 18, display: 'grid', placeItems: 'center', margin: 0, padding: 0, border: 0, fontSize: 11, background: 'transparent' }} onClick={() => toggleFavorite(item.type)}>{favorites.includes(item.type) ? '★' : '☆'}</button>
            </div>)}
          </div>
          {(libraryTab === 'custom' || libraryTab === 'favorites') && <section aria-label="Biblioteca personalizada" style={{ marginTop: 10, borderTop: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, paddingTop: 8 }}>
            <strong style={{ display: 'block', marginBottom: 6 }}>Biblioteca personalizada · {project.components.length}</strong>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <button type="button" style={ui.button} disabled={!selected?.customModel} onClick={saveSelectedAsComponent}>Salvar seleção</button>
              <button type="button" style={ui.button} onClick={() => {setLibraryTab('custom'); enterProgrammingMode();}}>Criar componente por código</button>
              <button type="button" style={ui.button} onClick={() => componentImportRef.current?.click()}>Importar componente</button>
            </div>
            <input ref={componentImportRef} type="file" accept="application/json,.json" hidden aria-label="Importar componente personalizado" onChange={importComponentDefinition} />
            {filteredComponents.map((component) => <div key={component.id} style={{ position: 'relative', marginTop: 6, padding: 6, border: `1px solid ${dark ? '#2c3c47' : '#e1e7ea'}`, borderRadius: 5 }}>
              <button type="button" draggable aria-label={`Inserir componente ${component.name}`} title={`${component.description} · v${component.version} · código armazenado sem execução`} style={{ ...ui.rowButton, display: 'flex', alignItems: 'center', gap: 7, width: '100%', textAlign: 'left', margin: 0, padding: '3px 2px' }} onClick={() => insertCustomComponent(component)} onDragStart={(event) => beginCustomComponentDrag(event, component)} onDragEnd={() => {if (placementCoordinates) {engineRef.current?.cancelPlacement(); setPlacementCoordinates(undefined);}}}><CustomComponentThumbnail definition={component.definition} /><span style={{ minWidth: 0 }}><strong>{component.name}</strong><small style={{ display: 'block', opacity: .75 }}>v{component.version} · {component.description || component.category}</small></span></button>
              <button type="button" style={ui.button} aria-label={`${component.favorite ? 'Remover dos' : 'Adicionar aos'} favoritos: ${component.name}`} aria-pressed={component.favorite === true} onClick={() => toggleCustomComponentFavorite(component)}>{component.favorite ? '★ Favorito' : '☆ Favorito'}</button>
              <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}><button type="button" style={ui.button} onClick={() => duplicateComponentDefinition(component)}>Duplicar definição</button><button type="button" style={ui.button} onClick={() => editComponentMetadata(component)}>Editar metadados</button><button type="button" style={ui.button} disabled={!selected?.customModel} onClick={() => updateComponentFromSelection(component)}>Atualizar da seleção</button><button type="button" style={ui.button} onClick={() => exportComponentDefinition(component)}>Exportar</button><button type="button" style={ui.button} onClick={() => deleteComponentDefinition(component)}>Excluir definição</button></div>
            </div>)}
            {!project.components.length && <small>Nenhum componente salvo. Selecione um modelo procedural aplicado à cena para criar uma definição reutilizável.</small>}
          </section>}
          </div>
          <div style={{ display: leftPanelTab === 'layers' ? 'block' : 'none' }}>
          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}><strong style={{ flex: 1 }}>Camadas</strong><button type="button" style={ui.button} onClick={() => {const id = `layer-${Date.now().toString(36)}`; commitStructure({ ...sceneRef.current, layers: [...sceneRef.current.layers, { id, name: `Camada ${sceneRef.current.layers.length + 1}`, visible: true, locked: false }] });}}>＋</button></div>
          {scene.layers.map((layer) => <div key={layer.id} style={{ display: 'flex', gap: 4, alignItems: 'center' }}><button type="button" style={{ ...ui.rowButton, flex: 1 }} title="Clique duplo para renomear" onDoubleClick={() => {const name = window.prompt('Nome da camada', layer.name); if (name?.trim()) {commitStructure({ ...sceneRef.current, layers: sceneRef.current.layers.map((item) => item.id === layer.id ? { ...item, name: name.trim().slice(0, 80) } : item) });}}} onClick={() => setSelection(scene.objects.filter((object) => object.layerId === layer.id).map((object) => object.id))}>▤ {layer.name}</button><button type="button" aria-label={`${layer.visible ? 'Ocultar' : 'Mostrar'} camada ${layer.name}`} style={ui.button} onClick={() => commitStructure(setLayerState(sceneRef.current, layer.id, { visible: !layer.visible }))}>{layer.visible ? '◉' : '○'}</button><button type="button" aria-label={`${layer.locked ? 'Desbloquear' : 'Bloquear'} camada ${layer.name}`} style={ui.button} onClick={() => commitStructure(setLayerState(sceneRef.current, layer.id, { locked: !layer.locked }))}>{layer.locked ? '🔒' : '🔓'}</button><button type="button" aria-label={`Mover seleção para ${layer.name}`} style={ui.button} onClick={() => commitStructure(moveObjectsToLayer(sceneRef.current, selectedIds, layer.id))}>⇥</button></div>)}
          </div>
          <div style={{ display: leftPanelTab === 'scene' ? 'block' : 'none' }}>
          <details open style={{ ...ui.inspectorSection, marginTop: 8 }}>
            <summary>Cenas do projeto · {project.scenes.length}</summary>
            <div style={{ marginTop: 7, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <button type="button" style={ui.button} onClick={() => createProjectScene('empty')}>＋ Vazia</button>
              <button type="button" style={ui.button} onClick={() => createProjectScene('duplicate')}>Duplicar</button>
              <button type="button" style={ui.button} onClick={() => createProjectScene('demo')}>Demonstração</button>
            </div>
            <small style={{ display: 'block', margin: '5px 0', opacity: .75 }}>Salvamento automático local neste navegador. Exporte o projeto para backup ou transferência.</small>
            {project.scenes.map((projectScene) => <div key={projectScene.id} style={{ display: 'flex', alignItems: 'center', gap: 3, marginTop: 3 }}>
              <button type="button" style={{ ...ui.rowButton, flex: 1, minWidth: 0, textAlign: 'left', background: projectScene.id === activeSceneId ? (dark ? '#294457' : '#e7f1f7') : 'transparent', borderColor: projectScene.id === activeSceneId ? '#d82b91' : 'transparent' }} aria-current={projectScene.id === activeSceneId ? 'page' : undefined} onClick={() => activateProjectScene(projectScene.id)}>{projectScene.name} <small>· {projectScene.objects.length} objetos</small></button>
              <button type="button" style={ui.button} aria-label={`Renomear cena ${projectScene.name}`} title="Renomear" onClick={() => renameProjectScene(projectScene.id)}>✎</button>
              <button type="button" style={ui.button} aria-label={`Duplicar cena ${projectScene.name}`} title="Duplicar" onClick={() => {if (projectScene.id === activeSceneId) {createProjectScene('duplicate');} else {addProjectScene(projectScene, ' — cópia');}}}>⧉</button>
              <button type="button" style={ui.button} aria-label={`Excluir cena ${projectScene.name}`} title="Excluir cena" onClick={() => deleteProjectScene(projectScene.id)}>×</button>
            </div>)}
          </details>
          <details open style={{ ...ui.inspectorSection, marginTop: 8 }}>
          <summary>Hierarquia · {scene.objects.length} objetos</summary>
          <div style={{ marginTop: 7 }}>
          <label style={{ ...ui.rowButton, padding: 0 }}><input type="checkbox" checked={copyBindingsOnDuplicate} onChange={(event) => setCopyBindingsOnDuplicate(event.currentTarget.checked)} /> Copiar vínculos ao duplicar</label><div style={{ display: 'flex', gap: 5, alignItems: 'center', marginTop: 10 }}><strong style={{ flex: 1 }}>Grupos</strong><span>{scene.groups.length}</span></div>
          {scene.groups.map((group) => <div key={group.id} style={{ display: 'flex', gap: 4, alignItems: 'center' }}><button type="button" aria-label={`${collapsedGroups.includes(group.id) ? 'Expandir' : 'Recolher'} grupo ${group.name}`} aria-expanded={!collapsedGroups.includes(group.id)} style={ui.button} onClick={() => setCollapsedGroups((current) => current.includes(group.id) ? current.filter((id) => id !== group.id) : [...current, group.id])}>{collapsedGroups.includes(group.id) ? '▸' : '▾'}</button><button type="button" style={{ ...ui.rowButton, flex: 1 }} title="Clique duplo para renomear" onDoubleClick={() => {const name = window.prompt('Nome do grupo', group.name); if (name?.trim()) {commitStructure({ ...sceneRef.current, groups: sceneRef.current.groups.map((item) => item.id === group.id ? { ...item, name: name.trim().slice(0, 80) } : item) });}}} onClick={() => setSelection(descendantObjectIds(scene, group.id))}>▸ {group.name}</button><button type="button" aria-label={`${group.visible ? 'Ocultar' : 'Mostrar'} grupo ${group.name}`} style={ui.button} onClick={() => commitStructure(setGroupState(sceneRef.current, group.id, { visible: !group.visible }))}>{group.visible ? '◉' : '○'}</button><button type="button" aria-label={`${group.locked ? 'Desbloquear' : 'Bloquear'} grupo ${group.name}`} style={ui.button} onClick={() => commitStructure(setGroupState(sceneRef.current, group.id, { locked: !group.locked }))}>{group.locked ? '🔒' : '🔓'}</button></div>)}
          {scene.objects.filter((object) => {let id = object.groupId; while (id) {if (collapsedGroups.includes(id)) {return false;} id = scene.groups.find((group) => group.id === id)?.parentId;} return true;}).map((object) => <React.Fragment key={object.id}><div style={{ display: 'flex', gap: 3, alignItems: 'center' }}><button type="button" style={{ ...ui.rowButton, flex: 1, paddingLeft: object.groupId ? 20 : 8, background: selectedIds.includes(object.id) ? (dark ? '#294457' : '#e7f1f7') : 'transparent', borderColor: selectedIds.includes(object.id) ? (dark ? '#47718a' : '#a7c4d5') : 'transparent' }} aria-pressed={selectedIds.includes(object.id)} onClick={(event) => {setSelectedCustomNodeId(undefined); engineRef.current?.highlightCustomNode?.(); const next = toggleObjectSelection(selectedIds, object.id, event.ctrlKey || event.metaKey || event.shiftKey); setSelection(next, object.id);}}>{object.visible ? '◈' : '○'} {object.name}</button><button type="button" aria-label={`${object.locked ? 'Desbloquear' : 'Bloquear'} ${object.name}`} style={ui.button} onClick={() => patchSceneObject(object.id, { locked: !object.locked })}>{object.locked ? '🔒' : '🔓'}</button></div>{selectedIds.includes(object.id) && object.customModel && <div aria-label={`Hierarquia de ${object.name}`} style={{ margin: '2px 0 6px 8px', paddingLeft: 4, borderLeft: `1px solid ${dark ? '#405462' : '#d1dbe0'}` }}>{object.customModel.nodes.filter((node) => node.parentId === 'root').map((node) => renderCustomNode(object.id, node))}</div>}</React.Fragment>)}
          </div>
          </details>
          </div>
        </aside>
        {!compact && editMode && <div role="separator" aria-label="Redimensionar painel esquerdo" aria-orientation="vertical" tabIndex={0} title="Arraste para redimensionar; setas ajustam; duplo clique restaura" onPointerDown={(event) => resizePanelFromPointer('left', event)} onDoubleClick={() => {if (leftCollapsed) {setLeftCollapsed(false);} else {setLeftPanelWidth(250);}}} onKeyDown={(event) => {if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {event.preventDefault(); resizePanelByKeyboard('left', event.key === 'ArrowRight' ? 1 : -1);}}} style={{ ...ui.splitter, gridColumn: 2 }} />}
        <section style={{ ...ui.canvas, gridColumn: !compact && editMode ? '3' : undefined, outline: areaSelection ? '2px solid #66c7ef' : undefined, cursor: pipeToolActive || areaSelection ? 'crosshair' : undefined }} aria-label="Viewport 3D" onClick={(event) => {if (pipeToolActive && editMode) {event.stopPropagation(); appendPipePoint(event.clientX, event.clientY);}}} onDragOver={(event) => {if (editMode && !pipeToolActive && Array.from(event.dataTransfer.types).includes('application/x-pims-vision3d-equipment')) {event.preventDefault(); const position = engineRef.current?.updatePlacementAt(event.clientX, event.clientY, snapEnabled ? positionStep : undefined)?.position; if (position && performance.now() - placementCoordinatesUpdatedAt.current > 100) {placementCoordinatesUpdatedAt.current = performance.now(); setPlacementCoordinates(`X ${position.x.toFixed(2)} · Y ${position.y.toFixed(2)} · Z ${position.z.toFixed(2)} m`); setPlacementCollisionNames(collisionMode === 'off' ? [] : engineRef.current?.getPlacementOverlaps() ?? []);}}}} onDrop={dropEquipment}>
          <div ref={canvasRef} style={{ position: 'absolute', top: 0, bottom: 0, left: showProgramming ? `${programPreviewOffset}%` : 0, right: 0, transition: showProgramming ? 'none' : 'left 120ms ease' }} />
          {editMode && <div role="toolbar" aria-label="Ferramentas do canvas 3D" style={{ ...ui.toolRail, left: compact && showLibraryPanel ? 'calc(min(220px, 75vw) + 12px)' : 12 }}>
            <button type="button" style={ui.toolButton(activeTool === 'select')} aria-label="Selecionar" aria-pressed={activeTool === 'select'} title="Selecionar (Q)" onClick={() => {setActiveTool('select'); setAreaSelection(false); setPipeToolActive(false); setConnectionToolActive(false);}}>↖</button>
            <button type="button" style={ui.toolButton(activeTool === 'area')} aria-label="Seleção por área" aria-pressed={activeTool === 'area'} title="Seleção por área (B)" onClick={() => {setActiveTool('area'); setAreaSelection((value) => !value);}}>▧</button>
            <button type="button" style={ui.toolButton(selectedIds.length > 0 && activeTool === 'translate')} aria-label="Mover" aria-pressed={selectedIds.length > 0 && activeTool === 'translate'} title="Mover (W)" onClick={() => {setActiveTool('translate'); setMode('translate'); setAreaSelection(false); setPipeToolActive(false);}}>✥</button>
            <button type="button" style={ui.toolButton(selectedIds.length > 0 && activeTool === 'rotate')} aria-label="Rotacionar" aria-pressed={selectedIds.length > 0 && activeTool === 'rotate'} title="Rotacionar (E)" onClick={() => {setActiveTool('rotate'); setMode('rotate'); setAreaSelection(false); setPipeToolActive(false);}}>⟳</button>
            <button type="button" style={ui.toolButton(selectedIds.length > 0 && activeTool === 'scale')} aria-label="Escalar" aria-pressed={selectedIds.length > 0 && activeTool === 'scale'} title="Escalar (R)" onClick={() => {setActiveTool('scale'); setMode('scale'); setAreaSelection(false); setPipeToolActive(false);}}>⤢</button>
            <button type="button" style={ui.toolButton(activeTool === 'connect')} aria-label="Conectar portas" aria-pressed={activeTool === 'connect'} title="Conexões" onClick={() => {setActiveTool('connect'); setConnectionToolActive(true); setPipeToolActive(false); setShowInspectorPanel(true);}}>⛓</button>
            <button type="button" style={ui.toolButton(activeTool === 'pipe')} aria-label="Iniciar trajeto" aria-pressed={pipeToolActive} title="Criar tubulação" onClick={() => {setActiveTool('pipe'); setConnectionToolActive(false); if (!pipeToolActive) {startPipeDraft();} else {cancelPipeDraftRef.current();}}}>╱</button>
            <button type="button" style={ui.toolButton(activeTool === 'frame')} aria-label="Enquadrar seleção" title="Enquadrar seleção (F)" onClick={() => {setActiveTool('frame'); engineRef.current?.frameSelection(selectedIds.length ? selectedIds : sceneRef.current.objects.map((object) => object.id));}}>⌕</button>
            <button type="button" style={ui.toolButton(activeTool === 'workplane')} aria-label="Plano de trabalho" aria-pressed={activeTool === 'workplane'} title="Plano de trabalho" onClick={() => setActiveTool('workplane')}>▤</button>
          </div>}
          {hasOpenedProgramming && <React.Suspense fallback={<div role="status" style={{ position: 'absolute', inset: 8, zIndex: 8, padding: 16, background: dark ? '#111b24' : '#fff' }}>Carregando editor de programação…</div>}><Programming3DPanel theme={theme} isVisible={showProgramming && active} runtimeEnabled={dataMode === 'simulation'} objects={scene.objects} programming={scene.programming ?? DEFAULT_PROGRAMMING_DRAFT} onProgrammingChange={updateProgrammingDraft} onRuntimePatch={applyRuntimePatch} onRuntimeStop={stopRuntime} onClose={() => leaveProgrammingMode(true)} onModelPreview={previewCustomModel} onApplyModel={applyCustomModel} onPreviewOffsetChange={setProgramPreviewOffset} /></React.Suspense>}
          {editMode && <div role="toolbar" aria-label="Controles contextuais da ferramenta" style={ui.contextBar} data-testid="vision3d-context-toolbar">
            {selectedIds.length > 0 && activeTool === 'translate' && <><label style={ui.rowButton}><input aria-label="Snap de movimento" type="checkbox" checked={snapEnabled} onChange={(event) => setSnapEnabled(event.currentTarget.checked)} /> Snap</label><label style={ui.rowButton}>Incremento <input aria-label="Incremento de posição" type="number" min="0.01" step="any" style={{ ...ui.input, width: 72 }} value={positionStep} onChange={(event) => setPositionStep(Math.max(.01, Number(event.currentTarget.value) || .01))} /> m</label><select aria-label="Eixos da transformação" style={{ ...ui.input, width: 88 }} value={transformSpace} onChange={(event) => setTransformSpace(event.currentTarget.value as 'world' | 'local')}><option value="world">Global</option><option value="local">Local</option></select><select aria-label="Pivô da transformação" style={{ ...ui.input, width: 118 }} value={pivotMode} onChange={(event) => setPivotMode(event.currentTarget.value as typeof pivotMode)}><option value="selection">Centro</option><option value="individual">Individual</option><option value="group">Grupo</option><option value="custom">Personalizado</option></select></>}
            {selectedIds.length > 0 && activeTool === 'rotate' && <><label style={ui.rowButton}><input aria-label="Snap angular" type="checkbox" checked={snapEnabled} onChange={(event) => setSnapEnabled(event.currentTarget.checked)} /> Snap</label><label style={ui.rowButton}>Ângulo <input aria-label="Incremento de rotação" type="number" min=".1" step="any" style={{ ...ui.input, width: 68 }} value={rotationStep} onChange={(event) => setRotationStep(Math.max(.1, Number(event.currentTarget.value) || .1))} /> °</label><select aria-label="Eixos da transformação" style={{ ...ui.input, width: 88 }} value={transformSpace} onChange={(event) => setTransformSpace(event.currentTarget.value as 'world' | 'local')}><option value="world">Global</option><option value="local">Local</option></select><select aria-label="Pivô da transformação" style={{ ...ui.input, width: 118 }} value={pivotMode} onChange={(event) => setPivotMode(event.currentTarget.value as typeof pivotMode)}><option value="selection">Centro</option><option value="individual">Individual</option><option value="group">Grupo</option><option value="custom">Personalizado</option></select></>}
            {selectedIds.length > 0 && activeTool === 'scale' && <><label style={ui.rowButton}><input aria-label="Snap de escala" type="checkbox" checked={snapEnabled} onChange={(event) => setSnapEnabled(event.currentTarget.checked)} /> Snap</label><label style={ui.rowButton}>Incremento <input aria-label="Incremento de escala" type="number" min=".01" step="any" style={{ ...ui.input, width: 68 }} value={scaleStep} onChange={(event) => setScaleStep(Math.max(.01, Number(event.currentTarget.value) || .01))} /></label><label style={ui.rowButton}><input aria-label="Escala uniforme" type="checkbox" checked={uniformBatchScale} onChange={(event) => setUniformBatchScale(event.currentTarget.checked)} /> Uniforme</label><select aria-label="Eixos da transformação" style={{ ...ui.input, width: 88 }} value={transformSpace} onChange={(event) => setTransformSpace(event.currentTarget.value as 'world' | 'local')}><option value="world">Global</option><option value="local">Local</option></select></>}
            {activeTool === 'area' && <><strong>Seleção por área</strong><select aria-label="Regra da seleção por área" style={{ ...ui.input, width: 140 }} value={areaSelectionMode} onChange={(event) => setAreaSelectionMode(event.currentTarget.value as typeof areaSelectionMode)}><option value="center">Centro</option><option value="intersect">Interseção</option><option value="contain">Contenção</option></select></>}
            {activeTool === 'connect' && <><strong>Conexões</strong><label style={ui.rowButton}><input aria-label="Encaixe de porta" type="checkbox" checked={portSnapEnabled} onChange={(event) => setPortSnapEnabled(event.currentTarget.checked)} /> Encaixe</label><button type="button" style={ui.button} onClick={() => setConnectionToolActive(true)}>Portas e alinhamento</button><button type="button" style={ui.button} disabled={!connectionFrom || !connectionTo} onClick={saveConnection}>Conectar</button></>}
            {activeTool === 'pipe' && <><strong>Tubulação</strong><select aria-label="Roteamento contextual da tubulação" style={{ ...ui.input, width: 120 }} value={pipeRouting} onChange={(event) => setPipeRouting(event.currentTarget.value as typeof pipeRouting)}><option value="manual">Manual</option><option value="orthogonal">Ortogonal</option></select><label style={ui.rowButton}>Ø <input aria-label="Diâmetro contextual da tubulação" type="number" min=".01" max="10" step=".01" style={{ ...ui.input, width: 68 }} value={pipeDiameter} onChange={(event) => setPipeDiameter(Math.max(.01, Number(event.currentTarget.value) || .01))} /></label><select aria-label="Material contextual da tubulação" style={{ ...ui.input, width: 110 }} value={pipeMaterial} onChange={(event) => setPipeMaterial(event.currentTarget.value as ScenePipeRoute['material'])}><option value="steel">Aço</option><option value="stainless">Inox</option><option value="copper">Cobre</option><option value="polymer">Polímero</option></select><button type="button" style={ui.button} onClick={() => finishPipeDraft()}>Confirmar</button><button type="button" style={ui.button} onClick={cancelPipeDraft}>Cancelar</button></>}
            {activeTool === 'workplane' && <><strong>Plano de trabalho</strong><select aria-label="Plano de trabalho contextual" style={{ ...ui.input, width: 160 }} value={scene.workPlane?.kind ?? 'horizontal'} onChange={(event) => {const kind = event.currentTarget.value as NonNullable<SceneDocument['workPlane']>['kind']; const objectId = sceneRef.current.workPlane?.objectId ?? sceneRef.current.objects.find((object) => object.visible)?.id; if (kind === 'object' && !objectId) {setMessage('Adicione um equipamento antes de escolher sua superfície.'); return;} commitDocument({ ...sceneRef.current, workPlane: { kind, height: sceneRef.current.workPlane?.height ?? 0, ...(kind === 'object' && objectId ? { objectId } : {}) } });}}><option value="horizontal">Horizontal XZ</option><option value="vertical-xy">Vertical XY</option><option value="vertical-yz">Vertical YZ</option><option value="object">Superfície</option></select></>}
            {selectedIds.length > 0 && (['translate', 'rotate', 'scale'] as const).includes(activeTool as 'translate' | 'rotate' | 'scale') && pivotMode === 'custom' && <div role="group" aria-label="Pivô personalizado" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{(['x', 'y', 'z'] as const).map((axis) => <label key={axis} style={{ ...ui.field, margin: 0 }}>{axis.toUpperCase()}<input aria-label={`Pivô ${axis.toUpperCase()}`} type="number" step="any" style={{ ...ui.input, width: 66 }} value={customPivot[axis]} onChange={(event) => setCustomPivot((value) => ({ ...value, [axis]: Number(event.currentTarget.value) || 0 }))} /></label>)}</div>}
          </div>}

          <svg aria-label="Ligações entre portas" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }}>
            {(scene.connections ?? []).map((connection) => <line key={connection.id} data-vision3d-connection={connection.id} x1="0" y1="0" x2="0" y2="0" style={{ display: 'none' }} stroke="#54c6dd" strokeWidth="2.5" strokeDasharray="7 4"><title>Ligação visual sem propagação de valores</title></line>)}
            {alignmentPreview && <line data-vision3d-alignment-preview x1="0" y1="0" x2="0" y2="0" style={{ display: 'none' }} stroke="#f2c14e" strokeWidth="3" strokeDasharray="3 5"><title>Prévia do alinhamento; o equipamento ainda não foi movido</title></line>}
          </svg>
          <div aria-label="Etiquetas dos equipamentos" style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
            {labelMode !== 'hidden' && scene.objects.map((object) => <div key={object.id} data-vision3d-label={object.id} style={{ display: 'none', position: 'absolute', maxWidth: 190, transform: 'translate(-50%, -100%)', padding: '5px 7px', border: '1px solid rgba(125,164,190,.6)', borderRadius: 4, color: '#e6edf2', background: 'rgba(16,26,35,.88)', fontSize: 10, lineHeight: 1.35, whiteSpace: 'nowrap' }}><strong>{object.name}</strong>{object.bindings.slice(0, labelMode === 'complete' ? 3 : labelMode === 'operational' ? 2 : 1).map((binding) => { const sample = (dataMode === 'simulation' ? samples : onlineSamples)[binding.field]; return <div key={`${binding.property}-${binding.field}`} title={`Qualidade ${sample?.quality ?? 'desconhecida'} · Timestamp ${sample?.timestamp ?? 'indisponível'}`}>{binding.source?.pointName ?? binding.field}: {valueToDisplayText(sample, 1)} · Q {sample?.quality ?? 'unknown'}</div>; })}</div>)}
          </div>
          {message && <div role="status" style={{ position: 'absolute', left: 12, bottom: 42, padding: '8px 10px', borderRadius: 5, color: '#fff', background: 'rgba(17,26,34,.9)' }}>{message}</div>}
          {placementCoordinates && <div role="status" style={{ position: 'absolute', left: 12, bottom: 12, padding: '8px 10px', color: portSnapMessage ? '#b9f3d1' : placementCollisionNames.length && collisionMode !== 'off' ? '#ffe0ad' : '#e8f5ff', background: placementCollisionNames.length && collisionMode === 'block' ? 'rgba(94,37,31,.95)' : 'rgba(21,67,91,.94)', pointerEvents: 'none' }}><div>Prévia fantasma · {placementCoordinates}{placementCollisionNames.length > 0 && collisionMode !== 'off' ? ` · Sobreposição AABB: ${placementCollisionNames.length}` : ''} · Escape cancela</div>{portSnapMessage && <div>{portSnapMessage}</div>}</div>}
          {!placementCoordinates && portSnapMessage && <div role="status" style={{ position: 'absolute', left: 12, bottom: 12, padding: '8px 10px', color: '#b9f3d1', background: 'rgba(21,67,48,.94)', pointerEvents: 'none' }}>{portSnapMessage}</div>}
          <div data-testid="vision3d-mode-banner" style={{ position: 'absolute', top: 12, left: compact && showLibraryPanel ? 'calc(min(220px, 75vw) + 60px)' : 60, maxWidth: compact && showLibraryPanel ? 'calc(100% - min(220px, 75vw) - 170px)' : 'calc(100% - 170px)', pointerEvents: 'none', padding: '6px 9px', borderRadius: 4, border: `1px solid ${dataMode === 'simulation' ? '#cc8d3e' : dataMode === 'online' ? '#5bbf88' : '#779dcc'}`, color: '#ffe0ad', background: 'rgba(25,35,44,.88)', fontWeight: 700, letterSpacing: '.04em' }}>{dataMode === 'simulation' ? 'MODO SIMULAÇÃO — DADOS FICTÍCIOS' : dataMode === 'online' ? 'MODO ONLINE — MONITORAMENTO SOMENTE LEITURA' : `MODO HISTÓRICO — ${new Date(Date.parse(historicalAt) || Date.now()).toLocaleString()}`}</div>
          {dataError && <div role="status" style={{ position: 'absolute', left: 12, top: 52, maxWidth: 420, padding: '8px 10px', borderRadius: 5, color: '#ffd5cf', background: 'rgba(85,32,28,.92)' }}>{dataError}</div>}
          <div role="group" aria-label="Cubo de navegação 3D" style={{ position: 'absolute', top: 14, right: 16, width: 86, height: 86, perspective: 170, zIndex: 2 }}>
            <div style={{ position: 'absolute', inset: 18, transformStyle: 'preserve-3d', transform: `rotateX(${-cameraPitch}deg) rotateY(${cameraYaw}deg)`, transition: 'transform 180ms ease-out' }}>
              {([
                ['top', 'Y+', 'rotateX(90deg) translateZ(24px)'], ['bottom', 'Y−', 'rotateX(-90deg) translateZ(24px)'],
                ['front', 'Z+', 'translateZ(24px)'], ['back', 'Z−', 'rotateY(180deg) translateZ(24px)'],
                ['left', 'X−', 'rotateY(-90deg) translateZ(24px)'], ['right', 'X+', 'rotateY(90deg) translateZ(24px)'],
              ] as const).map(([view, label, transform]) => <button key={view} type="button" aria-label={`Vista ${({ top: 'superior', bottom: 'inferior', front: 'frontal', back: 'traseira', left: 'esquerda', right: 'direita' } as const)[view]}`} onClick={(event) => {event.stopPropagation(); engineRef.current?.setStandardView(view);}} style={{ position: 'absolute', inset: 0, width: 48, height: 48, padding: 0, border: `1px solid ${dark ? '#b8d0df' : '#516a79'}`, borderRadius: 4, color: dark ? '#edf7fd' : '#193342', fontSize: 11, fontWeight: 700, background: dark ? 'rgba(55,86,105,.92)' : 'rgba(219,235,243,.94)', cursor: 'pointer', backfaceVisibility: 'hidden', transform: transform as string }}>{label}</button>)}
            </div>
          </div>

        </section>
        {!compact && editMode && <div role="separator" aria-label="Redimensionar inspetor" aria-orientation="vertical" tabIndex={0} title="Arraste para redimensionar; setas ajustam; duplo clique restaura" onPointerDown={(event) => resizePanelFromPointer('right', event)} onDoubleClick={() => {if (rightCollapsed) {setRightCollapsed(false);} else {setRightPanelWidth(320);}}} onKeyDown={(event) => {if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {event.preventDefault(); resizePanelByKeyboard('right', event.key === 'ArrowRight' ? 1 : -1);}}} style={{ ...ui.splitter, gridColumn: 4 }} />}
        <aside style={{ ...ui.rightPanel, gridColumn: !compact && editMode ? '5' : undefined, position: compact || !editMode ? 'absolute' : 'relative', top: compact || !editMode ? 0 : undefined, bottom: compact || !editMode ? 0 : undefined, right: 0, zIndex: 3, width: compact ? 'min(280px, 78vw)' : rightPanelWidth, display: (editMode || selected) && !rightCollapsed && (!compact || showInspectorPanel || !editMode) ? 'block' : 'none' }} aria-label="Propriedades e simulação">
          <h2 style={{ ...ui.title, display: 'flex', alignItems: 'center' }}><span style={{ flex: 1 }}>Inspeção</span>{!compact && <><button type="button" style={ui.button} title="Restaurar largura padrão" aria-label="Restaurar largura do inspetor" onClick={() => setRightPanelWidth(320)}>↔</button><button type="button" style={ui.button} aria-label="Recolher painel direito" onClick={() => setRightCollapsed(true)}>›</button></>}</h2>
          {!selected && <section data-testid="vision3d-scene-summary" aria-label="Resumo da cena" style={{ ...ui.inspectorSection, color: dark ? '#aebdca' : '#586a75' }}><strong>{scene.name}</strong><div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6, marginTop: 8 }}><span>Equipamentos</span><strong>{scene.objects.length}</strong><span>Conexões</span><strong>{(scene.connections ?? []).length}</strong><span>Tubulações</span><strong>{(scene.pipes ?? []).length}</strong><span>Camadas</span><strong>{scene.layers.length}</strong></div><small>Selecione um equipamento para inspecionar suas propriedades.</small></section>}
          {selected?.customModel?.parameters?.length ? <section aria-label="Parâmetros da instância" style={{ ...ui.inspectorSection, borderColor: '#d82b91' }}><strong>Parâmetros · instância independente</strong>{selected.customModel.parameters.map((parameter) => {
            const target = selected.customModel!.nodes.find((node) => node.id === parameter.targetNodeId);
            const value = parameter.property === 'material.color' ? target?.kind === 'mesh' ? target.material?.color : undefined : target?.kind === 'mesh' ? target.geometry?.[parameter.property.slice('geometry.'.length) as keyof NonNullable<typeof target.geometry>] : undefined;
            if (typeof value !== 'number' && typeof value !== 'string') {return null;}
            return <label key={parameter.id} style={ui.field} title={`${parameter.description}${parameter.unit ? ` · ${parameter.unit}` : ''}`}>{parameter.name}<input type={parameter.type === 'color' ? 'color' : 'number'} min={parameter.minimum} max={parameter.maximum} step="0.1" aria-label={`Parâmetro ${parameter.name}`} style={ui.input} value={value} onChange={(event) => setCustomParameterValue(parameter, parameter.type === 'color' ? event.currentTarget.value : Number(event.currentTarget.value))} /></label>;
          })}<small>Alterações afetam somente esta instância; nenhuma regeneração JavaScript é executada.</small></section> : null}
          {selected && selectedCustomNode && <section aria-label={`Propriedades da subparte ${selectedCustomNode.name}`} style={{ ...ui.inspectorSection, borderColor: '#d82b91' }}>
            <strong>Subparte · {selectedCustomNode.kind === 'group' ? 'Grupo' : 'Malha'}</strong>
            <label style={ui.field}>Nome<input aria-label="Nome da subparte" style={ui.input} value={customNodeNameDraft || selectedCustomNode.name} onFocus={() => setCustomNodeNameDraft(selectedCustomNode.name)} onChange={(event) => setCustomNodeNameDraft(event.currentTarget.value.slice(0, 120))} onBlur={() => {const name = customNodeNameDraft.trim(); if (name && name !== selectedCustomNode.name) {patchCustomNode(selectedCustomNode.id, { name });} setCustomNodeNameDraft('');}} /></label>
            <label style={ui.rowButton}><input type="checkbox" aria-label="Visibilidade da subparte" checked={selectedCustomNode.visible} onChange={(event) => patchCustomNode(selectedCustomNode.id, { visible: event.currentTarget.checked })} /> Visível</label>
            <label style={ui.rowButton}><input type="checkbox" aria-label="Bloquear subparte" checked={Boolean(selectedCustomNode.locked)} onChange={(event) => patchCustomNode(selectedCustomNode.id, { locked: !selectedCustomNode.locked })} /> Bloqueada</label>
            {renderCustomNodeVector('Posição local', 'position', selectedCustomNode.position)}
            {renderCustomNodeVector('Rotação local', 'rotation', selectedCustomNode.rotation)}
            {renderCustomNodeVector('Escala local', 'scale', selectedCustomNode.scale)}
            {renderCustomNodeVector('Pivô local', 'pivot', selectedCustomNode.pivot ?? { x: 0, y: 0, z: 0 })}
            <button type="button" style={ui.button} onClick={() => patchCustomNode(selectedCustomNode.id, { pivot: undefined })}>Restaurar pivô original</button>
            {selectedCustomNode.kind === 'group' && <fieldset style={{ ...ui.inspectorSection, margin: '6px 0', padding: 7 }}><legend>Animação declarativa</legend>{selectedCustomNode.animation ? <>
              <label style={ui.field}>Propriedade<select aria-label="Propriedade da animação" style={ui.input} value={selectedCustomNode.animation.property} onChange={(event) => patchCustomNode(selectedCustomNode.id, { animation: { ...selectedCustomNode.animation!, property: event.currentTarget.value as ModelAnimation['property'] } })}>{(['position', 'rotation', 'scale'] as const).map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
              <label style={ui.field}>Eixo<select aria-label="Eixo da animação" style={ui.input} value={selectedCustomNode.animation.axis} onChange={(event) => patchCustomNode(selectedCustomNode.id, { animation: { ...selectedCustomNode.animation!, axis: event.currentTarget.value as ModelAnimation['axis'] } })}>{(['x', 'y', 'z'] as const).map((value) => <option key={value} value={value}>{value.toUpperCase()}</option>)}</select></label>
              {(['from', 'to', 'durationMs'] as const).map((key) => <label key={key} style={ui.field}>{key === 'durationMs' ? 'Duração (ms)' : key === 'from' ? 'Valor inicial' : 'Valor final'}<input type="number" min={key === 'durationMs' ? 250 : -10_000} max={key === 'durationMs' ? 60_000 : 10_000} step={key === 'durationMs' ? 250 : 0.1} aria-label={key === 'durationMs' ? 'Duração da animação (ms)' : key === 'from' ? 'Valor inicial da animação' : 'Valor final da animação'} style={ui.input} value={selectedCustomNode.animation?.[key] ?? 0} onChange={(event) => {const value = Number(event.currentTarget.value); const minimum = key === 'durationMs' ? 250 : -10_000; const maximum = key === 'durationMs' ? 60_000 : 10_000; if (Number.isFinite(value) && value >= minimum && value <= maximum && selectedCustomNode.animation) {patchCustomNode(selectedCustomNode.id, { animation: { ...selectedCustomNode.animation, [key]: value } });}}} /></label>)}
              <label style={ui.field}>Repetição<select aria-label="Repetição da animação" style={ui.input} value={selectedCustomNode.animation.repeat} onChange={(event) => patchCustomNode(selectedCustomNode.id, { animation: { ...selectedCustomNode.animation!, repeat: event.currentTarget.value as ModelAnimation['repeat'] } })}>{(['none', 'loop', 'yoyo'] as const).map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
              <button type="button" style={ui.button} aria-pressed={simulation.playing} onClick={() => setSimulation((current) => ({ ...current, playing: !current.playing }))}>{simulation.playing ? 'Pausar simulação' : 'Testar animação'}</button>
              <button type="button" style={ui.button} onClick={() => patchCustomNode(selectedCustomNode.id, { animation: undefined })}>Remover animação</button>
            </> : <button type="button" style={ui.button} onClick={() => patchCustomNode(selectedCustomNode.id, { animation: { property: 'rotation', axis: 'y', from: 0, to: Math.PI * 2, durationMs: 5_000, repeat: 'loop' } })}>Adicionar animação</button>}</fieldset>}
            {selectedCustomNode.kind === 'mesh' && selectedCustomNode.geometry && <fieldset style={{ ...ui.inspectorSection, margin: '6px 0', padding: 7 }}><legend>Geometria · {selectedCustomNode.geometry.kind}</legend>{(['width', 'height', 'depth', 'radius', 'radiusTop', 'radiusBottom', 'tube'] as const).filter((key) => selectedCustomNode.geometry?.[key] !== undefined).map((key) => {const max = key === 'tube' ? 250 : ['radius', 'radiusTop', 'radiusBottom'].includes(key) ? 500 : 1_000; const parameterProperty = `geometry.${key}` as ModelParameterProperty; const hasParameter = selected.customModel?.parameters?.some((parameter) => parameter.targetNodeId === selectedCustomNode.id && parameter.property === parameterProperty); return <label key={key} style={ui.field}>{key}<input type="number" min="0.001" max={max} step="0.1" aria-label={`Geometria ${key}`} style={ui.input} value={selectedCustomNode.geometry?.[key]} onChange={(event) => {const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0.001 && value <= max) {patchCustomNode(selectedCustomNode.id, { geometry: { ...selectedCustomNode.geometry!, [key]: value } }, false);}}} onBlur={() => historyRef.current?.push(sceneRef.current)} />{!hasParameter && <button type="button" style={ui.button} onClick={() => addCustomParameter(selectedCustomNode.id, parameterProperty)}>＋ Parâmetro</button>}</label>;})}</fieldset>}
            {selectedCustomNode.kind === 'mesh' && selectedCustomNode.material && <fieldset style={{ ...ui.inspectorSection, margin: '6px 0', padding: 7 }}><legend>Material</legend>
              <label style={ui.field}>Cor<input aria-label="Material da subparte" type="color" style={ui.input} value={selectedCustomNode.material.color} onChange={(event) => patchCustomNode(selectedCustomNode.id, { material: { ...selectedCustomNode.material!, color: event.currentTarget.value } }, false)} onBlur={() => historyRef.current?.push(sceneRef.current)} />{!selected.customModel?.parameters?.some((parameter) => parameter.targetNodeId === selectedCustomNode.id && parameter.property === 'material.color') && <button type="button" style={ui.button} onClick={() => addCustomParameter(selectedCustomNode.id, 'material.color')}>＋ Parâmetro de cor</button>}</label>
              {(['opacity', 'metalness', 'roughness', 'emissiveIntensity'] as const).filter((key) => selectedCustomNode.material?.[key] !== undefined || key !== 'emissiveIntensity').map((key) => {const min = key === 'opacity' ? 0.05 : 0; const max = key === 'emissiveIntensity' ? 8 : 1; return <label key={key} style={ui.field}>{key}<input type="number" min={min} max={max} step="0.05" aria-label={`Material ${key}`} style={ui.input} value={selectedCustomNode.material?.[key] ?? 0} onChange={(event) => {const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= min && value <= max) {patchCustomNode(selectedCustomNode.id, { material: { ...selectedCustomNode.material!, [key]: value } }, false);}}} onBlur={() => historyRef.current?.push(sceneRef.current)} /></label>;})}
              <label style={ui.field}>Emissividade<input aria-label="Material emissivo" type="color" style={ui.input} value={selectedCustomNode.material.emissive ?? '#000000'} onChange={(event) => patchCustomNode(selectedCustomNode.id, { material: { ...selectedCustomNode.material!, emissive: event.currentTarget.value } }, false)} onBlur={() => historyRef.current?.push(sceneRef.current)} /></label>
            </fieldset>}
            <fieldset style={{ ...ui.inspectorSection, margin: '6px 0', padding: 7 }}><legend>Portas personalizadas</legend><button type="button" style={ui.button} disabled={(selected.customModel?.ports?.length ?? 0) >= 64} onClick={() => addCustomPort(selectedCustomNode.id)}>＋ Adicionar porta nesta subparte</button>{(selected.customModel?.ports ?? []).filter((port) => port.nodeId === selectedCustomNode.id).map((port) => <div key={port.id} style={{ display: 'flex', gap: 4, alignItems: 'center', marginTop: 5 }}><span style={{ flex: 1 }}>{port.name} · {port.kind}{port.diameter ? ` · Ø ${port.diameter}` : ''} · {port.position.x},{port.position.y},{port.position.z}</span><button type="button" aria-label={`Remover porta ${port.name}`} style={ui.button} onClick={() => patchSceneObject(selected.id, { customModel: { ...selected.customModel!, ports: selected.customModel!.ports?.filter((item) => item.id !== port.id) } })}>×</button></div>)}<small>As portas seguem o transform da subparte e podem ser usadas nas conexões e tubulações visuais.</small></fieldset>
            <small>A transformação local do nó mantém as coordenadas da hierarquia. O pivô de subparte acompanha a origem local do descritor.</small>
          </section>}
          {editMode && (connectionToolActive || selectionHasPorts) && <details open={connectionToolActive} style={ui.inspectorSection}><summary>Conexões · {(scene.connections ?? []).length}</summary><section aria-label="Editor de conexões" style={{ marginTop: 10 }}>

            <label style={ui.field}>Porta inicial<select aria-label="Porta inicial" style={ui.input} value={connectionFrom} onChange={(event) => setConnectionFrom(event.currentTarget.value)}><option value="">Selecione equipamento e porta</option>{connectionPortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label style={ui.field}>Porta final<select aria-label="Porta final" style={ui.input} value={connectionTo} onChange={(event) => setConnectionTo(event.currentTarget.value)}><option value="">Selecione equipamento e porta</option>{connectionPortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <div style={{ display: 'flex', gap: 5, marginBottom: 8, flexWrap: 'wrap' }}><button type="button" style={ui.button} onClick={previewPortAlignment}>Pré-visualizar alinhamento</button>{alignmentPreview && <><button type="button" style={ui.button} onClick={confirmPortAlignment}>Confirmar alinhamento</button><button type="button" style={ui.button} onClick={() => { setAlignmentPreview(undefined); setMessage('Prévia cancelada; a cena não foi alterada.'); }}>Cancelar prévia</button></>}<button type="button" style={ui.button} onClick={saveConnection}>{editingConnectionId ? 'Salvar edição' : 'Conectar portas'}</button>{editingConnectionId && <button type="button" style={ui.button} onClick={() => {setEditingConnectionId(undefined); setConnectionFrom(''); setConnectionTo('');}}>Cancelar</button>}</div>
            <p style={{ margin: '5px 0 8px', color: dark ? '#91a5b2' : '#637682' }}>As ligações são visuais e ficam no JSON da cena. Não propagam vazão, pressão nem comandos.</p>
            {(scene.connections ?? []).map((connection) => {
              const from = scene.objects.find((object) => object.id === connection.from.objectId);
              const to = scene.objects.find((object) => object.id === connection.to.objectId);
              return <div key={connection.id} style={{ display: 'flex', gap: 5, alignItems: 'center', marginBottom: 5 }}><button type="button" style={{ ...ui.rowButton, flex: 1, margin: 0 }} aria-label={`Editar conexão ${from?.name ?? 'ausente'} para ${to?.name ?? 'ausente'}`} onClick={() => editConnection(connection)}>{from?.name ?? 'Equipamento ausente'}:{connection.from.portId} ↔ {to?.name ?? 'Equipamento ausente'}:{connection.to.portId}</button><button type="button" style={ui.button} aria-label="Remover conexão" onClick={() => removeConnection(connection.id)}>×</button></div>;
            })}
          </section></details>}
          {editMode && (pipeToolActive || Boolean(selectedPipeId) || selectionHasPipe) && <details open={pipeToolActive || Boolean(selectedPipeId)} style={ui.inspectorSection}><summary>{selectedPipe ? `${selectedPipe.name} · ` : ''}Tubulações · {(scene.pipes ?? []).length}</summary><section aria-label="Editor de tubulações" style={{ marginTop: 10 }}>
            {pipeToolActive && <>
            <label style={ui.field}>Nome do trajeto<input aria-label="Nome da tubulação" style={ui.input} value={pipeName} onChange={(event) => setPipeName(event.currentTarget.value)} /></label>
            <label style={ui.field}>Origem (opcional)<select aria-label="Origem da tubulação" style={ui.input} value={pipeFrom} onChange={(event) => setPipeFrom(event.currentTarget.value)}><option value="">Extremidade livre</option>{fluidPortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label style={ui.field}>Destino (opcional)<select aria-label="Destino da tubulação" style={ui.input} value={pipeTo} onChange={(event) => setPipeTo(event.currentTarget.value)}><option value="">Extremidade livre</option>{fluidPortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label style={ui.field}>Roteamento<select aria-label="Roteamento de tubulação" style={ui.input} value={pipeRouting} onChange={(event) => setPipeRouting(event.currentTarget.value as typeof pipeRouting)}><option value="manual">Manual</option><option value="orthogonal">Ortogonal X/Y/Z</option></select></label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}><label style={ui.field}>Diâmetro (m)<input aria-label="Diâmetro da tubulação" type="number" min="0.01" max="10" step="0.01" style={ui.input} value={pipeDiameter} onChange={(event) => setPipeDiameter(Math.max(0.01, Math.min(10, Number(event.currentTarget.value) || 0.01)))} /></label><label style={ui.field}>Material<select aria-label="Material da tubulação" style={ui.input} value={pipeMaterial} onChange={(event) => setPipeMaterial(event.currentTarget.value as ScenePipeRoute['material'])}><option value="steel">Aço</option><option value="stainless">Inox</option><option value="copper">Cobre</option><option value="polymer">Polímero</option></select></label></div>
            <label style={ui.field}>Cor<input aria-label="Cor da tubulação" type="color" style={ui.input} value={pipeColor} onChange={(event) => setPipeColor(event.currentTarget.value)} /></label>
            <label style={ui.field}>Opacidade · {pipeOpacity.toFixed(2)}<input aria-label="Opacidade da tubulação" type="range" min="0.1" max="1" step="0.05" value={pipeOpacity} onChange={(event) => setPipeOpacity(Number(event.currentTarget.value))} /></label>
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}><button type="button" style={ui.button} onClick={pipeToolActive ? cancelPipeDraft : startPipeDraft}>{pipeToolActive ? 'Cancelar trajeto' : 'Iniciar trajeto'}</button>{pipeToolActive && <><button type="button" style={ui.button} onClick={() => finishPipeDraft()}>Finalizar livre</button><button type="button" style={ui.button} disabled={!pipeTo} onClick={() => {let endpoint: SceneConnectionEndpoint | undefined; try {const parsed = JSON.parse(pipeTo) as [string, string]; endpoint = { objectId: parsed[0], portId: parsed[1] };} catch {/* seleção inválida */} if (endpoint) {finishPipeDraft(endpoint);}}}>Finalizar na porta destino</button></>}</div>
            <p role="status">{pipeDraftPoints.length} ponto(s). Clique no viewport para adicionar. Escape cancela.</p></>}
            {(scene.pipes ?? []).map((route) => {
              const length = route.points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - route.points[index].x, point.y - route.points[index].y, point.z - route.points[index].z), 0);
              return <details key={route.id} open={selectedPipeId === route.id} onToggle={(event) => {const open = (event.currentTarget as HTMLDetailsElement).open; if (open) {setSelectedPipeId(route.id);} else if (selectedPipeId === route.id) {setSelectedPipeId(undefined);}}} style={{ marginTop: 8 }}><summary>{route.name} · {length.toFixed(2)} m</summary>
                <label style={ui.field}>Nome<input style={ui.input} value={route.name} onChange={(event) => updatePipeRoute(route.id, { name: event.currentTarget.value.slice(0, 120) })} /></label>
                {route.points.map((point, index) => <fieldset key={`${route.id}-point-${index}`} style={{ margin: '5px 0', padding: 5, border: `1px solid ${dark ? '#354754' : '#d4dee4'}` }}><legend>Ponto {index + 1}</legend><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 4 }}>{(['x','y','z'] as const).map((axis) => <label key={axis} style={ui.field}>{axis.toUpperCase()}<input aria-label={`${route.name} ponto ${index + 1} ${axis}`} type="number" step="any" style={ui.input} value={point[axis]} onChange={(event) => {const value = Number(event.currentTarget.value); if (Number.isFinite(value)) {const points = route.points.map((item, pointIndex) => pointIndex === index ? { ...item, [axis]: value } : item); updatePipeRoute(route.id, { points });}}} /></label>)}</div><div style={{ display: 'flex', gap: 4 }}><button type="button" style={ui.button} onClick={() => {const a = route.points[index]; const b = route.points[index + 1]; if (b) {const points = [...route.points]; points.splice(index + 1, 0, { x: (a.x+b.x)/2, y: (a.y+b.y)/2, z: (a.z+b.z)/2 }); updatePipeRoute(route.id, { points });}}}>Inserir ponto após</button>{route.points.length > 2 && <button type="button" style={ui.button} onClick={() => updatePipeRoute(route.id, { points: route.points.filter((_, pointIndex) => pointIndex !== index) })}>Remover ponto</button>}</div></fieldset>)}
                <label style={ui.field}>Diâmetro (m)<input type="number" min="0.01" max="10" step="0.01" style={ui.input} value={route.diameter} onChange={(event) => updatePipeRoute(route.id, { diameter: Math.max(0.01, Math.min(10, Number(event.currentTarget.value) || 0.01)) })} /></label><label style={ui.field}>Material<select style={ui.input} value={route.material} onChange={(event) => updatePipeRoute(route.id, { material: event.currentTarget.value as ScenePipeRoute['material'] })}><option value="steel">Aço</option><option value="stainless">Inox</option><option value="copper">Cobre</option><option value="polymer">Polímero</option></select></label><label style={ui.field}>Cor<input type="color" style={ui.input} value={route.color} onChange={(event) => updatePipeRoute(route.id, { color: event.currentTarget.value })} /></label><label style={ui.field}>Opacidade<input type="range" min="0.1" max="1" step="0.05" value={route.opacity} onChange={(event) => updatePipeRoute(route.id, { opacity: Number(event.currentTarget.value) })} /></label><label style={ui.field}>Fluido (metadado)<input style={ui.input} value={route.fluidType ?? ''} maxLength={80} onChange={(event) => updatePipeRoute(route.id, { fluidType: event.currentTarget.value })} /></label><label style={ui.field}>Velocidade visual do fluxo<input type="number" min="0" max="100" step="0.1" value={route.flowSpeed ?? 1} onChange={(event) => updatePipeRoute(route.id, { flowSpeed: Math.max(0, Math.min(100, Number(event.currentTarget.value) || 0)) })} /></label><label style={ui.rowButton}><input type="checkbox" checked={route.flowVisible ?? false} onChange={(event) => updatePipeRoute(route.id, { flowVisible: event.currentTarget.checked })} /> Animar fluxo visual</label>
                <div style={{ display: 'flex', gap: 4 }}><button type="button" style={ui.button} onClick={() => {const duplicate = { ...route, id: `pipe-${Date.now().toString(36)}-${idSequenceRef.current++}`, name: `${route.name} cópia`, points: route.points.map((point) => ({ ...point, x: point.x + 1 })), from: undefined, to: undefined }; const current = sceneRef.current; if (current.objects.length + (current.pipes?.length ?? 0) < 500) {const committed = commitDocument({ ...current, pipes: [...(current.pipes ?? []), duplicate] }); engineRef.current?.setPipes(committed.pipes ?? []);}}}>Duplicar</button><button type="button" style={ui.button} onClick={() => removePipeRoute(route.id)}>Remover</button><button type="button" style={ui.button} onClick={() => updatePipeRoute(route.id, { from: undefined, to: undefined })}>Desconectar pontas</button></div>
              </details>;
            })}
            <p style={{ color: dark ? '#91a5b2' : '#637682', fontSize: 11 }}>Trajetos são geometria visual persistente. Portas associadas não criam conexão nem propagam vazão; mover o equipamento não roteia novamente a tubulação.</p>
          </section></details>}
          {selectedIds.length > 1 ? <section aria-label="Transformação da seleção múltipla">
            <h3 style={ui.title}>Seleção múltipla · {selectedIds.length}</h3>
            <p style={ui.menuHint}>Aplicar deslocamento, rotação ou escala relativa aos objetos selecionados.</p>
            <label style={ui.field}>Pivô<select aria-label="Pivô da seleção múltipla" style={ui.input} value={pivotMode} onChange={(event) => setPivotMode(event.currentTarget.value as typeof pivotMode)}><option value="selection">Centro da seleção</option><option value="individual">Individual</option><option value="group">Grupo</option><option value="custom">Personalizado</option></select></label>
            <details style={ui.inspectorSection}><summary>Deslocamento conjunto</summary><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 5 }}>{(['x','y','z'] as const).map((axis) => <label key={axis} style={ui.field}>{axis.toUpperCase()}<input aria-label={`Deslocamento conjunto ${axis.toUpperCase()}`} type="number" style={ui.input} value={batchPosition[axis]} onChange={(event) => setBatchPosition((value) => ({ ...value, [axis]: Number(event.currentTarget.value) || 0 }))} /></label>)}</div><button type="button" style={ui.menuAction} disabled={Boolean(batchPreviewBefore)} onClick={() => applyBatchTransform({ kind: 'translate', value: batchPosition })}>Prévia do deslocamento</button></details>
            <details style={ui.inspectorSection}><summary>Rotação e escala</summary><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 5 }}>{(['x','y','z'] as const).map((axis) => <label key={axis} style={ui.field}>{axis.toUpperCase()} °<input aria-label={`Rotação múltipla ${axis.toUpperCase()}`} type="number" style={ui.input} value={batchRotationDegrees[axis]} onChange={(event) => setBatchRotationDegrees((value) => ({ ...value, [axis]: Number(event.currentTarget.value) || 0 }))} /></label>)}</div><button type="button" style={ui.menuAction} disabled={Boolean(batchPreviewBefore)} onClick={() => applyBatchTransform({ kind: 'rotate', value: { x: batchRotationDegrees.x * Math.PI / 180, y: batchRotationDegrees.y * Math.PI / 180, z: batchRotationDegrees.z * Math.PI / 180 }, pivot: pivotMode === 'individual' ? 'individual' : currentPivot() })}>Prévia da rotação</button><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 5 }}>{(['x','y','z'] as const).map((axis) => <label key={axis} style={ui.field}>{axis.toUpperCase()} ×<input aria-label={`Escala múltipla ${axis.toUpperCase()}`} type="number" min=".001" style={ui.input} value={batchScale[axis]} onChange={(event) => setBatchScale((value) => ({ ...value, [axis]: Number(event.currentTarget.value) || 1 }))} /></label>)}</div><button type="button" style={ui.menuAction} disabled={Boolean(batchPreviewBefore)} onClick={() => applyBatchTransform({ kind: 'scale', value: batchScale, pivot: pivotMode === 'individual' ? 'individual' : currentPivot(), uniform: uniformBatchScale })}>Prévia da escala</button></details>
            {batchPreviewBefore && <div style={{ display: 'flex', gap: 5 }}><button type="button" style={ui.menuAction} onClick={confirmBatchPreview}>Confirmar</button><button type="button" style={ui.menuAction} onClick={cancelBatchPreview}>Cancelar</button></div>}
            <label style={ui.rowButton}><input type="checkbox" checked={copyBindingsOnDuplicate} onChange={(event) => setCopyBindingsOnDuplicate(event.currentTarget.checked)} /> Copiar vínculos ao duplicar</label><button type="button" style={ui.menuAction} disabled={selectedIds.length < 2} onClick={groupSelection}>Agrupar seleção</button><button type="button" style={ui.menuAction} disabled={selectedIds.length < 2} onClick={() => arrangeSelection('align-center', arrangeAxis)}>Alinhar centros</button><button type="button" style={ui.menuAction} disabled={selectedIds.length < 3} onClick={() => arrangeSelection('distribute-centers', arrangeAxis)}>Distribuir centros</button>
          </section> : selected ? <>
            <label style={ui.field}>Nome<input style={ui.input} value={selected.name} maxLength={120} onChange={(event) => updateSelected({ name: event.currentTarget.value })} /></label>
            <div style={{ ...ui.field, marginBottom: 12 }}><strong>{definitionFor(selected.type).label}</strong><span>{definitionFor(selected.type).description}</span></div>
            <details style={{ ...ui.inspectorSection, borderColor: '#42a5f5' }}>
              <summary>Animações · {selected.animations?.length ?? 0}/64</summary>
              <p style={{ fontSize: 11, color: dark ? '#aebdca' : '#586a75' }}>Animações são visuais e transitórias no runtime. Usam propriedades operacionais existentes, compartilham o relógio do SceneEngine e não gravam transformações por frame. Transporte e fluxo seguem trajetos por distância acumulada e não fazem consultas PI próprias.</p>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 6 }}><button type="button" style={ui.button} onClick={() => {engineRef.current?.setDeclarativeAnimationPreview('running'); setAnimationPreviewMode('running');}}>Testar animações</button><button type="button" style={ui.button} onClick={() => {const next = animationPreviewMode === 'paused' ? 'running' : 'paused'; engineRef.current?.setDeclarativeAnimationPreview(next); setAnimationPreviewMode(next);}}>{animationPreviewMode === 'paused' ? 'Retomar' : 'Pausar'}</button><button type="button" style={ui.button} onClick={() => {engineRef.current?.setDeclarativeAnimationPreview('stopped'); setAnimationPreviewMode('stopped');}}>Parar e restaurar</button><button type="button" style={ui.button} onClick={() => {engineRef.current?.setDeclarativeAnimationPreview('stopped'); engineRef.current?.setDeclarativeAnimationPreview('running'); setAnimationPreviewMode('running');}}>Reiniciar</button></div>
              {(selected.animations ?? []).map((animation) => {
                const property = selected.operationalProperties?.find((item) => item.id === animation.sourcePropertyId);
                const numericProperties = (selected.operationalProperties ?? []).filter((item) => item.type === 'number');
                const nativeSubpart = animation.target === 'native-part' ? (EQUIPMENT_ANIMATION_SUBPARTS[selected.type] ?? []).find((part) => part.id === animation.targetId) : undefined;
                const current = property ? operationalRuntime[operationalPropertyRuntimeKey(selected.id, property.id)] : undefined;
                const propertyValue = current?.value ?? property?.initialValue;
                const propertyStatus = current?.status ?? (property?.origin === 'simulation' ? 'simulated' : property?.origin === 'fixed' ? 'fixed' : 'waiting');
                const update = (patch: Partial<SceneAnimationDefinition>) => updateSceneAnimation(animation.id, (value) => ({ ...value, ...patch }));
                const numberField = (label: string, key: 'fixedValue' | 'inputMinimum' | 'inputMaximum' | 'outputMinimum' | 'outputMaximum' | 'frequencyHz' | 'smoothingSeconds' | 'accelerationSeconds' | 'decelerationSeconds' | 'priority', min?: number, max?: number, step = 'any') => <label style={ui.field}>{label}<input aria-label={`${label} ${animation.name}`} type="number" min={min} max={max} step={step} style={ui.input} value={animation[key] ?? 0} onChange={(event) => {const value = Number(event.currentTarget.value); if (Number.isFinite(value)) {update({ [key]: value });}}} /></label>;
                return <fieldset key={animation.id} style={{ margin: '8px 0', padding: 8, border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 5 }}>
                  <legend>{animation.name}</legend>
                  <label style={ui.rowButton}><input aria-label={`Habilitar animação ${animation.name}`} type="checkbox" checked={animation.enabled} onChange={(event) => update({ enabled: event.currentTarget.checked })} /> Habilitada</label>
                  <label style={ui.field}>Nome<input style={ui.input} maxLength={120} value={animation.name} onChange={(event) => update({ name: event.currentTarget.value.slice(0, 120) || 'Animação' })} /></label>
                  <label style={ui.field}>Tipo<select style={ui.input} value={animation.type} onChange={(event) => {const type = event.currentTarget.value as SceneAnimationDefinition['type']; const motion = type === 'transport' || type === 'flow'; const inputMaximum = type === 'visibility' ? 1 : ['color','emission','opacity'].includes(type) ? 100 : motion ? 10 : 3000; update({ type, target: 'equipment', targetId: undefined, unit: type === 'continuous-rotation' ? 'rpm' : type === 'angular' ? 'degrees' : 'number', inputMinimum: 0, inputMaximum, outputMinimum: 0, outputMaximum: ['opacity','visibility'].includes(type) ? 1 : type === 'emission' ? 2 : type === 'color' ? 100 : motion ? 10 : type === 'scale' ? 1 : 1, ...(type === 'color' ? { colorStops: [{ value: 0, color: '#204dff' }, { value: 100, color: '#ff3b30' }] } : {}), ...(type === 'emission' ? { emissiveColor: '#ff9f43' } : {}), ...(type === 'oscillation' ? { source: 'elapsed' } : {}), ...(type === 'transport' ? { productKind: 'box', quantity: 5, spacing: 1, visualSize: 0.3, repeat: true } : {}), ...(type === 'flow' ? { productKind: 'marker', routeId: scene.pipes?.[0]?.id, quantity: 6, spacing: 0.5, visualSize: 0.2, repeat: true } : {}) });}}><optgroup label="Movimentos"><option value="continuous-rotation" disabled={nativeSubpart !== undefined && nativeSubpart.capability !== 'rotation'}>Rotação contínua</option><option value="angular" disabled={nativeSubpart !== undefined && nativeSubpart.capability !== 'rotation'}>Posição angular</option><option value="translation" disabled={nativeSubpart !== undefined && nativeSubpart.capability !== 'translation'}>Translação</option><option value="oscillation" disabled={nativeSubpart !== undefined && nativeSubpart.capability !== 'translation'}>Movimento alternado</option><option value="scale" disabled={nativeSubpart !== undefined && nativeSubpart.capability !== 'scale'}>Escala dinâmica</option></optgroup><optgroup label="Aparência"><option value="color">Cor</option><option value="emission">Emissão</option><option value="opacity">Transparência</option><option value="visibility">Visibilidade</option></optgroup><optgroup label="Transporte industrial"><option value="transport" disabled={!['conveyor','beltConveyor'].includes(selected.type)}>Transporte de produtos · esteira</option><option value="flow" disabled={!scene.pipes?.length}>Fluxo visual · tubulação</option></optgroup></select></label>
                  {!['transport','flow'].includes(animation.type) && <label style={ui.field}>Alvo<select style={ui.input} value={animation.target === 'equipment' ? 'equipment' : `${animation.target}:${animation.targetId ?? ''}`} onChange={(event) => {const [target, targetId] = event.currentTarget.value.split(':'); const native = target === 'native-part' ? (EQUIPMENT_ANIMATION_SUBPARTS[selected.type] ?? []).find((part) => part.id === targetId) : undefined; update({ target: target as SceneAnimationDefinition['target'], targetId: targetId || undefined, ...(native ? { axis: native.axis, type: native.capability === 'translation' ? 'translation' : native.capability === 'scale' ? 'scale' : animation.type === 'angular' ? 'angular' : 'continuous-rotation' } : {}) });}}><option value="equipment">Equipamento inteiro</option>{(selected.customModel?.nodes ?? []).map((node) => <option key={node.id} value={`subpart:${node.id}`}>Subparte · {node.name}</option>)}{(EQUIPMENT_ANIMATION_SUBPARTS[selected.type] ?? []).map((part) => <option key={part.id} value={`native-part:${part.id}`}>Nativa · {part.label}</option>)}</select></label>}
                  {['continuous-rotation','angular','translation','oscillation','scale'].includes(animation.type) && <label style={ui.field}>Eixo<select style={ui.input} value={animation.axis} onChange={(event) => update({ axis: event.currentTarget.value as SceneAnimationDefinition['axis'] })}>{(nativeSubpart ? [nativeSubpart.axis] : ['x','y','z']).map((axis) => <option key={axis} value={axis}>{axis.toUpperCase()}{nativeSubpart ? ' · eixo do modelo' : ''}</option>)}</select></label>}
                  <label style={ui.field}>Fonte<select style={ui.input} value={animation.source} onChange={(event) => {const source = event.currentTarget.value as SceneAnimationDefinition['source']; update({ source, sourcePropertyId: source === 'property' ? animation.sourcePropertyId ?? numericProperties[0]?.id : undefined });}}><option value="fixed">Valor fixo</option><option value="property" disabled={!numericProperties.length}>Propriedade operacional</option>{animation.type !== 'transport' && animation.type !== 'flow' && <option value="elapsed">Tempo da prévia</option>}</select></label>
                  {animation.source === 'property' && <label style={ui.field}>Propriedade<select style={ui.input} value={animation.sourcePropertyId ?? ''} onChange={(event) => update({ sourcePropertyId: event.currentTarget.value })}>{numericProperties.map((item) => <option key={item.id} value={item.id}>{item.name}{item.unit ? ` · ${item.unit}` : ''}</option>)}</select></label>}
                  {animation.source === 'fixed' && numberField(animation.type === 'transport' || animation.type === 'flow' ? 'Velocidade fixa (m/s)' : 'Valor fixo', 'fixedValue', animation.type === 'transport' || animation.type === 'flow' ? -100 : undefined, 100, '0.05')}
                  {(animation.type === 'transport' || animation.type === 'flow') && <div style={{ display: 'grid', gap: 5, padding: 6, border: `1px solid ${dark ? '#344b59' : '#c8d7df'}`, borderRadius: 5 }}>
                    {animation.type === 'flow' && <label style={ui.field}>Tubulação<select style={ui.input} value={animation.routeId ?? ''} onChange={(event) => update({ routeId: event.currentTarget.value })}>{(scene.pipes ?? []).map((route) => <option key={route.id} value={route.id}>{route.name} · {route.points.length} pontos</option>)}</select></label>}
                    {animation.type === 'transport' && <label style={ui.field}>Trajeto local da esteira · JSON de pontos<textarea key={`${animation.id}-${JSON.stringify(animation.pathPoints ?? [])}`} aria-label={`Trajeto local ${animation.name}`} style={{ ...ui.input, minHeight: 56, resize: 'vertical', fontFamily: 'monospace' }} defaultValue={JSON.stringify(animation.pathPoints ?? [])} placeholder="Padrão: eixo central da esteira" onBlur={(event) => {const raw = event.currentTarget.value.trim(); if (!raw) {update({ pathPoints: undefined }); return;} try {const parsed = JSON.parse(raw) as unknown; if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 100 || !parsed.every((point) => point && typeof point === 'object' && ['x','y','z'].every((axis) => typeof (point as Record<string, unknown>)[axis] === 'number' && Number.isFinite((point as Record<string, number>)[axis])))) {throw new Error('invalid');} update({ pathPoints: parsed as Vector3Value[] });} catch {setMessage('Trajeto inválido. Use entre 2 e 100 pontos JSON com coordenadas x, y e z finitas.');}}} /><span style={{ fontSize: 10 }}>Vazio usa o trajeto padrão do modelo. Coordenadas são locais à esteira.</span></label>}
                    <label style={ui.field}>{animation.type === 'flow' ? 'Marcador' : 'Produto'}<select style={ui.input} value={animation.productKind ?? (animation.type === 'flow' ? 'marker' : 'box')} onChange={(event) => update({ productKind: event.currentTarget.value as SceneAnimationDefinition['productKind'] })}>{(animation.type === 'flow' ? [['marker','Ponto'],['arrow','Seta']] : [['box','Caixa'],['metal-block','Bloco metálico'],['plate','Placa metálica'],['coil','Bobina'],['cylinder','Cilindro']]).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}><label style={ui.field}>Quantidade<input aria-label={`Quantidade ${animation.name}`} type="number" min={1} max={32} step={1} style={ui.input} value={animation.quantity ?? 5} onChange={(event) => update({ quantity: Math.max(1, Math.min(32, Number(event.currentTarget.value) || 1)) })} /></label><label style={ui.field}>Espaçamento (m)<input aria-label={`Espaçamento ${animation.name}`} type="number" min={0.05} max={100} step="0.05" style={ui.input} value={animation.spacing ?? 1} onChange={(event) => update({ spacing: Math.max(0.05, Math.min(100, Number(event.currentTarget.value) || 0.05)) })} /></label></div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}><label style={ui.field}>Tamanho visual<input aria-label={`Tamanho visual ${animation.name}`} type="number" min={0.05} max={5} step="0.05" style={ui.input} value={animation.visualSize ?? 0.3} onChange={(event) => update({ visualSize: Math.max(0.05, Math.min(5, Number(event.currentTarget.value) || 0.05)) })} /></label><label style={ui.field}>Deslocamento lateral<input aria-label={`Deslocamento lateral ${animation.name}`} type="number" min={-10} max={10} step="0.05" style={ui.input} value={animation.lateralOffset ?? 0} onChange={(event) => update({ lateralOffset: Number(event.currentTarget.value) || 0 })} /></label></div>
                    <label style={ui.field}>Altura relativa<input aria-label={`Altura relativa ${animation.name}`} type="number" min={-10} max={10} step="0.05" style={ui.input} value={animation.heightOffset ?? 0} onChange={(event) => update({ heightOffset: Number(event.currentTarget.value) || 0 })} /></label>
                    {animation.source === 'property' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField('Saída mínima (m/s)', 'outputMinimum', 0, 100, '0.05')}{numberField('Saída máxima (m/s)', 'outputMaximum', 0, 100, '0.05')}</div>}
                    <label style={ui.field}>Cor visual<input aria-label={`Cor visual ${animation.name}`} type="color" style={ui.input} value={animation.motionColor ?? (animation.type === 'flow' ? '#39c5cf' : selected.color)} onChange={(event) => update({ motionColor: event.currentTarget.value })} /></label>
                    <label style={ui.field}>Opacidade<input aria-label={`Opacidade ${animation.name}`} type="number" min={0} max={1} step="0.05" style={ui.input} value={animation.motionOpacity ?? 1} onChange={(event) => update({ motionOpacity: Math.max(0, Math.min(1, Number(event.currentTarget.value) || 0)) })} /></label>
                    <label style={ui.field}><span>Repetição cíclica</span><input aria-label={`Repetição cíclica ${animation.name}`} type="checkbox" checked={animation.repeat !== false} onChange={(event) => update({ repeat: event.currentTarget.checked })} /></label>
                    <p style={{ margin: 0, fontSize: 10 }}>Trajeto por distância acumulada; a fonte e a condição usam propriedades operacionais existentes. Sem consulta PI adicional por frame.</p>
                  </div>}
                  {animation.type === 'continuous-rotation' && <label style={ui.field}>Unidade da velocidade<select style={ui.input} value={animation.unit} onChange={(event) => update({ unit: event.currentTarget.value as SceneAnimationDefinition['unit'] })}><option value="rpm">RPM</option><option value="degrees-per-second">Graus/s</option><option value="radians-per-second">Radianos/s</option><option value="meters-per-second">m/s convertidos pelo raio</option></select></label>}
                  {animation.type !== 'continuous-rotation' && animation.type !== 'color' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField('Entrada mínima', 'inputMinimum')}{numberField('Entrada máxima', 'inputMaximum')}</div>}
                  {animation.type === 'angular' && <label style={ui.field}>Unidade angular<select style={ui.input} value={animation.unit} onChange={(event) => update({ unit: event.currentTarget.value as SceneAnimationDefinition['unit'] })}><option value="degrees">Graus</option><option value="radians">Radianos</option><option value="percent">Percentual convertido em graus</option></select></label>}
                  {['translation','scale','angular'].includes(animation.type) && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField(animation.type === 'translation' ? 'Deslocamento mínimo (m)' : animation.type === 'scale' ? 'Escala mínima' : 'Ângulo mínimo', 'outputMinimum', animation.type === 'scale' ? 0.05 : undefined)}{numberField(animation.type === 'translation' ? 'Deslocamento máximo (m)' : animation.type === 'scale' ? 'Escala máxima' : 'Ângulo máximo', 'outputMaximum', animation.type === 'scale' ? 0.05 : undefined)}</div>}
                  {animation.type === 'color' && <div style={{ display: 'grid', gap: 5 }}><span style={{ fontSize: 11 }}>Gradiente em {animation.colorStops?.length ?? 0} pontos</span>{(animation.colorStops ?? []).map((stop, index) => <label key={`${animation.id}-stop-${index}`} style={{ ...ui.rowButton, justifyContent: 'space-between' }}>Ponto {index + 1} · {stop.value.toPrecision(4)}<input aria-label={`Cor ${index + 1} ${animation.name}`} type="color" value={stop.color} onChange={(event) => update({ colorStops: (animation.colorStops ?? []).map((item, stopIndex) => stopIndex === index ? { ...item, color: event.currentTarget.value } : item) })} /></label>)}<div style={{ display: 'flex', gap: 5 }}><button type="button" style={ui.button} disabled={(animation.colorStops?.length ?? 0) >= 8} onClick={() => {const count = animation.colorStops?.length ?? 0; const colors = animation.colorStops ?? [{ value: animation.inputMinimum, color: '#204dff' }, { value: animation.inputMaximum, color: '#ff3b30' }]; const nextCount = Math.min(8, count + 1); update({ colorStops: Array.from({ length: nextCount }, (_, index) => ({ value: animation.inputMinimum + (animation.inputMaximum - animation.inputMinimum) * index / (nextCount - 1), color: colors[Math.min(colors.length - 1, Math.round(index * (colors.length - 1) / (nextCount - 1)))].color })) });}}>Adicionar ponto</button><button type="button" style={ui.button} disabled={(animation.colorStops?.length ?? 0) <= 2} onClick={() => {const colors = animation.colorStops ?? []; const next = colors.slice(0, -1).map((stop, index, array) => ({ ...stop, value: animation.inputMinimum + (animation.inputMaximum - animation.inputMinimum) * index / (array.length - 1) })); update({ colorStops: next });}}>Remover ponto</button></div></div>}
                  {animation.type === 'emission' && <><label style={ui.field}>Cor emissiva<input aria-label={`Cor emissiva ${animation.name}`} type="color" style={ui.input} value={animation.emissiveColor ?? '#ffffff'} onChange={(event) => update({ emissiveColor: event.currentTarget.value })} /></label><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField('Intensidade mínima', 'outputMinimum', 0, 10)}{numberField('Intensidade máxima', 'outputMaximum', 0, 10)}</div></>}
                  {animation.type === 'opacity' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField('Opacidade mínima', 'outputMinimum', 0, 1, '0.01')}{numberField('Opacidade máxima', 'outputMaximum', 0, 1, '0.01')}</div>}
                  {animation.type === 'visibility' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField('Saída mínima', 'outputMinimum', 0, 1, '0.01')}{numberField('Saída máxima', 'outputMaximum', 0, 1, '0.01')}</div>}
                  {animation.type === 'oscillation' && <><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField('Frequência (Hz)', 'frequencyHz', 0, 10, '0.1')}{numberField('Suavização (s)', 'smoothingSeconds', 0, 30, '0.1')}</div><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField('Posição mínima', 'outputMinimum')}{numberField('Posição máxima', 'outputMaximum')}</div></>}
                  {animation.type === 'continuous-rotation' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField('Velocidade mínima', 'inputMinimum')}{numberField('Limite de velocidade', 'inputMaximum', 0)}</div>}
                  {animation.type === 'continuous-rotation' && animation.unit === 'meters-per-second' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}><label style={ui.field}>Raio do rolete (m)<input aria-label={`Raio do rolete ${animation.name}`} type="number" min="0.005" max="10" step="0.005" style={ui.input} value={animation.rollerRadiusMeters ?? 0.15} onChange={(event) => update({ rollerRadiusMeters: Math.max(0.005, Math.min(10, Number(event.currentTarget.value) || 0.005)) })} /></label><label style={ui.field}>Fator visual<input aria-label={`Fator visual ${animation.name}`} type="number" min="0" max="10" step="0.05" style={ui.input} value={animation.visualSpeedFactor ?? 1} onChange={(event) => update({ visualSpeedFactor: Math.max(0, Math.min(10, Number(event.currentTarget.value) || 0)) })} /></label></div>}
                  {animation.type === 'continuous-rotation' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{numberField('Aceleração visual (s)', 'accelerationSeconds', 0, 60, '0.1')}{numberField('Desaceleração visual (s)', 'decelerationSeconds', 0, 60, '0.1')}</div>}
                  {animation.type !== 'continuous-rotation' && animation.type !== 'oscillation' && numberField('Suavização (s)', 'smoothingSeconds', 0, 30, '0.1')}
                  {!['color','emission','opacity','visibility'].includes(animation.type) && <label style={ui.field}>Direção<select style={ui.input} value={animation.direction} onChange={(event) => update({ direction: Number(event.currentTarget.value) as 1 | -1 })}><option value={1}>Positiva</option><option value={-1}>Negativa</option></select></label>}
                  <label style={ui.field}>Condição de ativação<select style={ui.input} value={(selected.behaviorRules ?? []).find((rule) => JSON.stringify(rule.condition) === JSON.stringify(animation.condition))?.id ?? ''} onChange={(event) => {const rule = selected.behaviorRules?.find((item) => item.id === event.currentTarget.value); update({ condition: rule ? rule.condition : undefined, allowStaleOrFallback: rule?.allowStaleOrFallback });}}><option value="">Sempre ativa</option>{(selected.behaviorRules ?? []).map((rule) => <option key={rule.id} value={rule.id}>{rule.name}</option>)}</select></label>
                  <label style={ui.field}>Qualidade indisponível<select style={ui.input} value={animation.qualityPolicy} onChange={(event) => update({ qualityPolicy: event.currentTarget.value as SceneAnimationDefinition['qualityPolicy'] })}><option value="suspend">Suspender e manter a última pose</option><option value="hold">Manter último valor válido</option><option value="restore">Restaurar estado base</option></select></label>
                  {numberField('Prioridade', 'priority', -1000000, 1000000, '1')}
                  <div role="status" style={{ fontSize: 11, margin: '5px 0' }}>Runtime: {animation.source === 'property' ? `${property?.name ?? 'Propriedade ausente'} = ${typeof propertyValue === 'object' ? 'vetor' : String(propertyValue ?? 'indisponível')} · qualidade ${propertyStatus}` : animation.enabled ? 'aguardando próximo frame' : 'desabilitada'} · movimento somente visual</div>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}><button type="button" style={ui.button} onClick={() => updateSelected({ animations: [...(selected.animations ?? []), { ...animation, id: `${animation.id}-copy-${idSequenceRef.current++}`, name: `${animation.name} cópia` }] })}>Duplicar</button><button type="button" style={ui.button} onClick={() => updateSelected({ animations: (selected.animations ?? []).filter((item) => item.id !== animation.id) })}>Excluir</button></div>
                </fieldset>;
              })}
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}><button type="button" style={ui.button} disabled={(selected.animations?.length ?? 0) >= 64} onClick={() => addSceneAnimation()}>＋ Nova animação</button><button type="button" style={ui.button} disabled={(selected.animations?.length ?? 0) >= 64 || !['conveyor','beltConveyor'].includes(selected.type)} onClick={() => addMotionPreset('steel-plates')}>Exemplo · placas</button><button type="button" style={ui.button} disabled={(selected.animations?.length ?? 0) >= 64 || !['conveyor','beltConveyor'].includes(selected.type)} onClick={() => addMotionPreset('steel-coils')}>Exemplo · bobinas</button><button type="button" style={ui.button} disabled={(selected.animations?.length ?? 0) >= 64 || !scene.pipes?.length} onClick={() => addMotionPreset('pipe-flow')}>Exemplo · fluxo</button><button type="button" style={ui.button} disabled={selectedIds.length < 2 || !(selected.animations?.length)} onClick={copySceneAnimationsToSelection}>Copiar para seleção compatível</button></div>
            </details>
            {!selected.customModel && (EQUIPMENT_ANIMATION_SUBPARTS[selected.type]?.length ?? 0) > 0 && <details style={{ ...ui.inspectorSection, borderColor: '#d82b91' }}><summary>Subpartes nativas animáveis · {(EQUIPMENT_ANIMATION_SUBPARTS[selected.type] ?? []).length}</summary><p style={{ fontSize: 11 }}>Partes separadas no modelo nativo. O pivô atual é a origem local da geometria; o eixo aceito é fixado pelo modelo. As transformações ficam isoladas nesta instância.</p>{selected.type === 'conveyor' && <button type="button" style={ui.button} disabled={(selected.animations?.length ?? 0) >= 64} onClick={addAllConveyorRollerAnimations}>Animar todos os roletes sincronizados</button>}{(EQUIPMENT_ANIMATION_SUBPARTS[selected.type] ?? []).map((part) => <div key={part.id} style={{ display: 'flex', alignItems: 'center', gap: 5, margin: '4px 0' }}><span style={{ flex: 1 }}>{part.label} · {part.capability} · {part.axis.toUpperCase()}</span><button type="button" style={ui.button} disabled={(selected.animations?.length ?? 0) >= 64} onClick={() => addSceneAnimation(part)}>Animar</button></div>)}</details>}
            <details style={{ ...ui.inspectorSection, borderColor: '#d82b91' }}>
              <summary>Comportamentos · {selected.behaviorRules?.length ?? 0}/64</summary>
              <p style={{ fontSize: 11, color: dark ? '#aebdca' : '#586a75' }}>Regras declarativas transitórias no runtime. Prioridade maior vence por atributo; em empate, o ID da regra em ordem alfabética vence. Valores ausentes ficam indeterminados; leituras PI desatualizadas e fallback exigem permissão explícita na regra.</p>
              <div style={{ fontSize: 11, marginBottom: 7 }}>Diagnóstico: {behaviorState.active} ativa(s) · {behaviorState.indeterminate} indeterminada(s) · {behaviorState.errors} erro(s) · {behaviorState.applied} ação(ões) aplicada(s) · {behaviorState.overwritten} sobrescrita(s)</div>
              {(selected.behaviorRules ?? []).map((rule) => {
                const result = behaviorState.results.find((item) => item.objectId === selected.id && item.ruleId === rule.id);
                const comparison = rule.condition.kind === 'comparison' ? rule.condition : undefined;
                const qualityCondition = rule.condition.kind === 'quality' ? rule.condition : undefined;
                const property = comparison && selected.operationalProperties?.find((item) => item.id === comparison.propertyId);
                const action = rule.actions[0];
                const updateComparison = (patch: Partial<Extract<BehaviorCondition, { kind: 'comparison' }>>) => updateBehaviorRule(rule.id, (current) => ({ ...current, condition: { ...(current.condition.kind === 'comparison' ? current.condition : { kind: 'comparison' as const, propertyId: selected.operationalProperties?.[0]?.id ?? '', operator: 'eq' as const, value: '' }), ...patch } }));
                const addLogicalCondition = (logical: 'and' | 'or') => {
                  const used = new Set<string>();
                  const collect = (condition: BehaviorCondition) => {if (condition.kind === 'comparison' || condition.kind === 'quality') {used.add(condition.propertyId);} else if (condition.kind === 'not') {collect(condition.condition);} else {condition.conditions.forEach(collect);}};
                  collect(rule.condition);
                  const first = selected.operationalProperties?.find((item) => !used.has(item.id)) ?? selected.operationalProperties?.[0];
                  if (!first) {return;}
                  const next: BehaviorCondition = first.type === 'number' ? { kind: 'comparison', propertyId: first.id, operator: 'gte', value: typeof first.initialValue === 'number' ? first.initialValue : 0 }
                    : first.type === 'vector' ? { kind: 'comparison', propertyId: first.id, axis: 'x', operator: 'gte', value: (first.initialValue as Vector3Value).x }
                      : { kind: 'comparison', propertyId: first.id, operator: 'eq', value: typeof first.initialValue === 'number' || typeof first.initialValue === 'string' || typeof first.initialValue === 'boolean' ? first.initialValue : '' };
                  updateBehaviorRule(rule.id, (current) => ({ ...current, condition: current.condition.kind === logical ? { ...current.condition, conditions: [...current.condition.conditions, next] } : { kind: logical, conditions: [current.condition, next] } }));
                };
                const updateGroupCondition = (index: number, next: BehaviorCondition) => updateBehaviorRule(rule.id, (current) => ({ ...current, condition: current.condition.kind === 'and' || current.condition.kind === 'or' ? { ...current.condition, conditions: current.condition.conditions.map((item, childIndex) => childIndex === index ? next : item) } : current.condition }));
                const removeGroupCondition = (index: number) => updateBehaviorRule(rule.id, (current) => {
                  if (current.condition.kind !== 'and' && current.condition.kind !== 'or') {return current;}
                  const conditions = current.condition.conditions.filter((_item, childIndex) => childIndex !== index);
                  return { ...current, condition: conditions.length === 1 ? conditions[0] : { ...current.condition, conditions } };
                });
                const groupConditionCount = rule.condition.kind === 'and' || rule.condition.kind === 'or' ? rule.condition.conditions.length : 0;
                return <fieldset key={rule.id} style={{ margin: '8px 0', padding: 8, border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 5 }}>
                  <legend>{rule.name}</legend>
                  <label style={ui.rowButton}><input aria-label={`Habilitar regra ${rule.name}`} type="checkbox" checked={rule.enabled} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, enabled: event.currentTarget.checked }))} /> Habilitada</label>
                  <label style={ui.field}>Nome<input style={ui.input} maxLength={500} value={rule.name} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, name: event.currentTarget.value.slice(0, 500) || 'Regra' }))} /></label>
                  <label style={ui.field}>Prioridade<input type="number" min={-10000} max={10000} style={ui.input} value={rule.priority} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, priority: Math.max(-10000, Math.min(10000, Number(event.currentTarget.value) || 0)) }))} /></label>
                  <label style={ui.field}>Condição<select style={ui.input} value={qualityCondition ? 'quality' : 'comparison'} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, condition: event.currentTarget.value === 'quality' ? { kind: 'quality', propertyId: selected.operationalProperties?.[0]?.id ?? '', status: 'waiting' } : { kind: 'comparison', propertyId: selected.operationalProperties?.[0]?.id ?? '', operator: 'eq', value: selected.operationalProperties?.[0]?.initialValue as string | number | boolean ?? 0 } }))}><option value="comparison">Comparação de valor</option><option value="quality">Qualidade/estado do dado</option></select></label>
                  {qualityCondition && <><label style={ui.field}>Propriedade<select style={ui.input} value={qualityCondition.propertyId} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, condition: { ...qualityCondition, propertyId: event.currentTarget.value } }))}>{(selected.operationalProperties ?? []).map((item) => <option key={item.id} value={item.id}>{item.name} · {item.type}</option>)}</select></label><label style={ui.field}>Estado<select style={ui.input} value={qualityCondition.status} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, condition: { ...qualityCondition, status: event.currentTarget.value as typeof qualityCondition.status } }))}>{[['valid','Válido'],['bad-quality','Bad Quality'],['stale','Desatualizado'],['no-communication','Sem comunicação'],['fallback','Fallback'],['simulated','Simulado'],['waiting','Aguardando dados'],['conversion-error','Erro de conversão'],['uncertain','Incerto'],['unknown-quality','Qualidade desconhecida'],['not-found','Tag sem dados'],['access-denied','Acesso negado'],['timeout','Timeout'],['rate-limited','Rate limit']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label></>}
                  {comparison && <>
                    <label style={ui.field}>Propriedade<select style={ui.input} value={comparison.propertyId} onChange={(event) => {const next = selected.operationalProperties?.find((item) => item.id === event.currentTarget.value); const axisValue = next?.type === 'vector' ? (next.initialValue as Vector3Value).x : undefined; updateComparison({ propertyId: event.currentTarget.value, ...(next?.type === 'vector' ? { axis: 'x' } : { axis: undefined }), operator: next?.type === 'number' || next?.type === 'vector' ? 'gte' : 'eq', value: next?.type === 'vector' ? axisValue! : next?.initialValue as string | number | boolean ?? 0 });}}>{(selected.operationalProperties ?? []).map((item) => <option key={item.id} value={item.id}>{item.name} · {item.type}</option>)}</select></label>
                    <label style={ui.field}>Operador<select style={ui.input} value={comparison.operator} onChange={(event) => updateComparison({ operator: event.currentTarget.value as BehaviorOperator })}>{(property?.type === 'number' ? [['eq','Igual'],['neq','Diferente'],['gt','Maior'],['gte','Maior ou igual'],['lt','Menor'],['lte','Menor ou igual'],['between','Entre'],['outside','Fora da faixa']] : property?.type === 'boolean' ? [['eq','Igual'],['neq','Diferente']] : [['eq','Igual'],['neq','Diferente'],['contains','Contém'],['startsWith','Começa com'],['endsWith','Termina com'],['in','Pertence ao conjunto']]).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                    <label style={ui.field}>Valor{property?.type === 'boolean' ? <select style={ui.input} value={String(comparison.value)} onChange={(event) => updateComparison({ value: event.currentTarget.value === 'true' })}><option value="true">Verdadeiro</option><option value="false">Falso</option></select> : <input type={property?.type === 'number' ? 'number' : 'text'} step="any" maxLength={500} style={ui.input} value={String(comparison.value)} onChange={(event) => updateComparison({ value: property?.type === 'number' ? Number(event.currentTarget.value) : event.currentTarget.value.slice(0, 500) })} />}</label>
                    {['between','outside'].includes(comparison.operator) && <label style={ui.field}>Limite superior<input type="number" step="any" style={ui.input} value={comparison.upper ?? 100} onChange={(event) => updateComparison({ upper: Number(event.currentTarget.value) })} /></label>}
                  </>}
                  <label style={ui.field}>Alvo<select style={ui.input} value={action.target === 'subpart' || action.target === 'material' ? `${action.target}:${action.targetId ?? ''}` : action.target} onChange={(event) => {const [target, targetId] = event.currentTarget.value.split(':'); updateBehaviorRule(rule.id, (current) => ({ ...current, actions: [{ ...current.actions[0], target: target as typeof action.target, ...(targetId ? { targetId } : { targetId: undefined }), ...(target === 'indicator' ? { attribute: 'statusText' as const, value: 'Atenção' } : current.actions[0].attribute === 'statusText' ? { attribute: 'color' as const, value: '#ff9800' } : {}) }, ...current.actions.slice(1)] }));}}><option value="equipment">Equipamento inteiro</option><option value="indicator">Indicador operacional</option>{(selected.customModel?.nodes ?? []).map((node) => <React.Fragment key={node.id}><option value={`subpart:${node.id}`}>Subparte · {node.name}</option>{node.kind === 'mesh' && <option value={`material:${node.id}`}>Material · {node.name}</option>}</React.Fragment>)}</select></label>
                  <label style={ui.field}>Ação<select style={ui.input} value={action.attribute} onChange={(event) => {const attribute = event.currentTarget.value as typeof action.attribute; const value = ['color','emissive'].includes(attribute) ? '#ff9800' : attribute === 'visible' ? true : attribute === 'statusText' ? 'Atenção' : ['scale','position','rotation'].includes(attribute) ? { x: attribute === 'scale' ? 1 : 0, y: attribute === 'scale' ? 1 : 0, z: attribute === 'scale' ? 1 : 0 } : 1; updateBehaviorRule(rule.id, (current) => ({ ...current, actions: [{ ...current.actions[0], attribute, value }, ...current.actions.slice(1)] }));}}>{action.target === 'indicator' ? <option value="statusText">Texto de estado do indicador</option> : <><option value="color">Alterar cor</option><option value="emissive">Cor emissiva</option><option value="emissiveIntensity">Intensidade emissiva</option><option value="opacity">Transparência</option><option value="visible">Mostrar/ocultar</option>{action.target === 'equipment' && <option value="statusText">Texto de estado</option>}<option value="scale">Escala visual</option><option value="position">Posição visual</option><option value="rotation">Rotação visual</option></>}</select></label>
                  {action && <label style={ui.field}>Valor da ação{action.attribute === 'color' || action.attribute === 'emissive' ? <input type="color" style={ui.input} value={typeof action.value === 'string' && /^#[0-9a-f]{6}$/i.test(action.value) ? action.value : '#ff9800'} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, actions: current.actions.map((item, index) => index === 0 ? { ...item, value: event.currentTarget.value } : item) }))} /> : action.attribute === 'visible' ? <select style={ui.input} value={String(action.value)} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, actions: current.actions.map((item, index) => index === 0 ? { ...item, value: event.currentTarget.value === 'true' } : item) }))}><option value="true">Mostrar</option><option value="false">Ocultar</option></select> : action.attribute === 'position' || action.attribute === 'rotation' || action.attribute === 'scale' ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>{(['x','y','z'] as const).map((axis) => <label key={axis}>{axis.toUpperCase()}<input type="number" step="any" style={ui.input} value={((action.value as Vector3Value)[axis])} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, actions: current.actions.map((item, index) => index === 0 ? { ...item, value: { ...(item.value as Vector3Value), [axis]: Number(event.currentTarget.value) } } : item) }))} /></label>)}</div> : <input type={action.attribute === 'statusText' ? 'text' : 'number'} min={action.attribute === 'opacity' ? 0 : action.attribute === 'emissiveIntensity' ? 0 : undefined} max={action.attribute === 'opacity' ? 1 : action.attribute === 'emissiveIntensity' ? 10 : undefined} step="any" maxLength={500} style={ui.input} value={String(action.value)} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, actions: current.actions.map((item, index) => index === 0 ? { ...item, value: action.attribute === 'statusText' ? event.currentTarget.value.slice(0, 500) : Number(event.currentTarget.value) } : item) }))} />}</label>}
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', margin: '5px 0' }}><button type="button" style={ui.button} onClick={() => addLogicalCondition('and')}>Adicionar AND</button><button type="button" style={ui.button} onClick={() => addLogicalCondition('or')}>Adicionar OR</button><button type="button" style={ui.button} onClick={() => updateBehaviorRule(rule.id, (current) => ({ ...current, condition: current.condition.kind === 'not' ? current.condition.condition : { kind: 'not', condition: current.condition } }))}>{rule.condition.kind === 'not' ? 'Remover NOT' : 'Adicionar NOT'}</button>{(rule.condition.kind === 'and' || rule.condition.kind === 'or') && <button type="button" style={ui.button} onClick={() => updateBehaviorRule(rule.id, (current) => ({ ...current, condition: { ...current.condition, kind: current.condition.kind === 'and' ? 'or' as const : 'and' as const } as BehaviorCondition }))}>Trocar {rule.condition.kind.toUpperCase()} / {rule.condition.kind === 'and' ? 'OR' : 'AND'}</button>}</div>
                  {(rule.condition.kind === 'and' || rule.condition.kind === 'or') && <div style={{ margin: '6px 0' }}><div style={{ fontSize: 11, marginBottom: 4 }}>Grupo {rule.condition.kind.toUpperCase()} · edite cada condição abaixo</div>{rule.condition.conditions.map((child, childIndex) => {
                    if (child.kind === 'not') {return <div key={childIndex} style={{ fontSize: 11 }}>NOT · condição agrupada <button type="button" style={ui.button} onClick={() => updateGroupCondition(childIndex, child.condition)}>Remover NOT</button><button type="button" style={ui.button} disabled={groupConditionCount <= 1} onClick={() => removeGroupCondition(childIndex)}>Remover condição</button></div>;}
                    if (child.kind === 'and' || child.kind === 'or') {return <div key={childIndex} style={{ fontSize: 11 }}>Grupo aninhado {child.kind.toUpperCase()} · {child.conditions.length} condições <button type="button" style={ui.button} disabled={groupConditionCount <= 1} onClick={() => removeGroupCondition(childIndex)}>Remover grupo</button></div>;}
                    if (child.kind !== 'comparison' && child.kind !== 'quality') {return null;}
                    const childProperty = selected.operationalProperties?.find((item) => item.id === child.propertyId);
                    const comparisonChild = child.kind === 'comparison' ? child : undefined;
                    const setChildProperty = (propertyId: string) => {const nextProperty = selected.operationalProperties?.find((item) => item.id === propertyId); if (!nextProperty) {return;} const nextValue = nextProperty.type === 'vector' ? (nextProperty.initialValue as Vector3Value).x : nextProperty.initialValue; updateGroupCondition(childIndex, child.kind === 'quality' ? { ...child, propertyId } : { kind: 'comparison', propertyId, ...(nextProperty.type === 'vector' ? { axis: 'x' as const } : {}), operator: nextProperty.type === 'number' || nextProperty.type === 'vector' ? 'gte' : 'eq', value: typeof nextValue === 'number' || typeof nextValue === 'boolean' || typeof nextValue === 'string' ? nextValue : 0 });};
                    return <fieldset key={childIndex} style={{ margin: '5px 0', padding: 6, border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 4 }}><legend>Condição {childIndex + 1}</legend><label style={ui.field}>Propriedade<select style={ui.input} value={child.propertyId} onChange={(event) => setChildProperty(event.currentTarget.value)}>{(selected.operationalProperties ?? []).map((item) => <option key={item.id} value={item.id}>{item.name} · {item.type}</option>)}</select></label>{child.kind === 'quality' ? <label style={ui.field}>Qualidade<select style={ui.input} value={child.status} onChange={(event) => updateGroupCondition(childIndex, { ...child, status: event.currentTarget.value as typeof child.status })}>{[['valid','Válido'],['bad-quality','Bad Quality'],['stale','Desatualizado'],['no-communication','Sem comunicação'],['fallback','Fallback'],['simulated','Simulado'],['waiting','Aguardando dados'],['conversion-error','Erro de conversão'],['uncertain','Incerto'],['unknown-quality','Qualidade desconhecida']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label> : comparisonChild && <><label style={ui.field}>Operador<select style={ui.input} value={comparisonChild.operator} onChange={(event) => updateGroupCondition(childIndex, { ...comparisonChild, operator: event.currentTarget.value as BehaviorOperator })}>{(childProperty?.type === 'number' || childProperty?.type === 'vector' ? [['eq','Igual'],['neq','Diferente'],['gt','Maior'],['gte','Maior ou igual'],['lt','Menor'],['lte','Menor ou igual'],['between','Entre'],['outside','Fora da faixa'],['magnitudeGt','Magnitude maior que'],['magnitudeLt','Magnitude menor que']] : childProperty?.type === 'boolean' ? [['eq','Igual'],['neq','Diferente']] : [['eq','Igual'],['neq','Diferente'],['contains','Contém'],['startsWith','Começa com'],['endsWith','Termina com']]).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>{childProperty?.type === 'vector' && <label style={ui.field}>Eixo<select style={ui.input} value={comparisonChild.axis ?? 'x'} onChange={(event) => updateGroupCondition(childIndex, { ...comparisonChild, axis: event.currentTarget.value as 'x'|'y'|'z' })}>{['x','y','z'].map((axis) => <option key={axis} value={axis}>{axis.toUpperCase()}</option>)}</select></label>}<label style={ui.field}>Valor{childProperty?.type === 'boolean' ? <select style={ui.input} value={String(comparisonChild.value)} onChange={(event) => updateGroupCondition(childIndex, { ...comparisonChild, value: event.currentTarget.value === 'true' })}><option value="true">Verdadeiro</option><option value="false">Falso</option></select> : <input type={childProperty?.type === 'number' || childProperty?.type === 'vector' ? 'number' : 'text'} step="any" maxLength={500} style={ui.input} value={String(comparisonChild.value)} onChange={(event) => updateGroupCondition(childIndex, { ...comparisonChild, value: childProperty?.type === 'number' || childProperty?.type === 'vector' ? Number(event.currentTarget.value) : event.currentTarget.value.slice(0, 500) })} />}</label>{['between','outside'].includes(comparisonChild.operator) && <label style={ui.field}>Limite superior<input type="number" style={ui.input} value={comparisonChild.upper ?? 100} onChange={(event) => updateGroupCondition(childIndex, { ...comparisonChild, upper: Number(event.currentTarget.value) })} /></label>}</>}<button type="button" style={ui.button} disabled={groupConditionCount <= 1} onClick={() => removeGroupCondition(childIndex)}>Remover condição</button></fieldset>;
                  })}</div>}
                  <label style={ui.rowButton}><input type="checkbox" checked={Boolean(rule.allowStaleOrFallback)} onChange={(event) => updateBehaviorRule(rule.id, (current) => ({ ...current, allowStaleOrFallback: event.currentTarget.checked }))} /> Permitir dado desatualizado/fallback</label>
                  <div style={{ fontSize: 11, margin: '5px 0' }}>Resultado: {result?.truth ?? 'sem avaliação'}{result?.reason ? ` · ${result.reason}` : ''} · ações aplicadas {result?.appliedActionCount ?? 0}, sobrescritas {result?.overwrittenActionCount ?? 0}{result?.used.map((used) => ` · ${used.propertyId}=${String(used.value ?? 'indisponível')} (${used.status}, ${used.timestamp ?? 'sem timestamp'})`)}</div>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}><button type="button" style={ui.button} onClick={() => setMessage(`Regra “${rule.name}”: ${result?.truth ?? 'sem avaliação'}${result?.reason ? ` — ${result.reason}` : ''}`)}>Testar agora</button><button type="button" style={ui.button} onClick={() => updateSelected({ behaviorRules: [...(selected.behaviorRules ?? []), { ...rule, id: `${rule.id}-copy-${idSequenceRef.current++}` }] })}>Duplicar</button><button type="button" style={ui.button} onClick={() => updateSelected({ behaviorRules: (selected.behaviorRules ?? []).filter((item) => item.id !== rule.id) })}>Excluir</button></div>
                </fieldset>;
              })}
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}><button type="button" style={ui.button} disabled={(selected.behaviorRules?.length ?? 0) >= 64} onClick={addBehaviorRule}>＋ Nova regra</button><button type="button" style={ui.button} disabled={selectedIds.length < 2 || !(selected.behaviorRules?.length)} onClick={copyBehaviorRulesToSelection}>Copiar para seleção compatível</button></div>
            </details>
            <details style={{ ...ui.inspectorSection, borderColor: '#d82b91' }}>
              <summary>Propriedades operacionais · {selected.operationalProperties?.length ?? 0}/32</summary>
              <p style={{ fontSize: 11, color: dark ? '#aebdca' : '#586a75' }}>Definições e valores iniciais pertencem a esta instância. Leituras PI ao vivo, qualidade e timestamp são estado de runtime e não são gravados no projeto.</p>
              {(selected.operationalProperties ?? []).map((property) => <fieldset key={property.id} style={{ margin: '8px 0', padding: 8, border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 5 }}>
                <legend>{property.name || property.id}</legend>
                <label style={ui.field}>Nome<input aria-label={`Nome da propriedade ${property.id}`} style={ui.input} maxLength={120} value={property.name} onChange={(event) => patchOperationalProperty(property.id, { name: event.currentTarget.value.trim() ? event.currentTarget.value : property.id })} /></label>
                <label style={ui.field}>Tipo<select aria-label={`Tipo da propriedade ${property.id}`} style={ui.input} value={property.type} onChange={(event) => changeOperationalPropertyType(property, event.currentTarget.value as OperationalPropertyType)}>{[['number','Número'],['text','Texto'],['boolean','Booleano'],['color','Cor'],['enum','Enumeração'],['vector','Vetor'],['state','Estado operacional']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label style={ui.field}>Descrição<input style={ui.input} maxLength={500} value={property.description} onChange={(event) => patchOperationalProperty(property.id, { description: event.currentTarget.value })} /></label>
                <label style={ui.field}>Origem<select aria-label={`Origem da propriedade ${property.id}`} style={ui.input} value={property.origin === 'fixed' && selectedOperationalPropertyId === property.id ? 'pi' : property.origin} onChange={(event) => {const origin = event.currentTarget.value as OperationalPropertyDocument['origin']; if (origin === 'pi') {setSelectedOperationalPropertyId(property.id); return;} patchOperationalProperty(property.id, { origin, binding: undefined, vectorBindings: undefined }); if (selectedOperationalPropertyId === property.id) {setSelectedOperationalPropertyId('');}}}><option value="fixed">Fixo</option><option value="simulation">Simulação</option><option value="pi">Tag PI · somente leitura</option><option value="expression" disabled>Expressão · futura</option><option value="runtime" disabled>Runtime isolado · futuro</option></select></label>
                {property.type === 'number' && <><label style={ui.field}>Valor inicial<input aria-label={`Valor inicial ${property.name}`} type="number" step="any" style={ui.input} value={property.initialValue as number} onChange={(event) => {const initialValue = Number(event.currentTarget.value); if (Number.isFinite(initialValue)) {patchOperationalProperty(property.id, { initialValue });}}} /></label><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}><label style={ui.field}>Mínimo<input aria-label={`Mínimo ${property.name}`} type="number" step="any" style={ui.input} value={property.minimum ?? ''} onChange={(event) => {const minimum = event.currentTarget.value === '' ? undefined : Number(event.currentTarget.value); if (minimum === undefined || Number.isFinite(minimum)) {patchOperationalProperty(property.id, { minimum, ...(minimum !== undefined && property.maximum !== undefined && minimum > property.maximum ? { maximum: minimum } : {}), ...(minimum !== undefined && (property.initialValue as number) < minimum ? { initialValue: minimum } : {}) });}}} /></label><label style={ui.field}>Máximo<input aria-label={`Máximo ${property.name}`} type="number" step="any" style={ui.input} value={property.maximum ?? ''} onChange={(event) => {const maximum = event.currentTarget.value === '' ? undefined : Number(event.currentTarget.value); if (maximum === undefined || Number.isFinite(maximum)) {patchOperationalProperty(property.id, { maximum, ...(maximum !== undefined && property.minimum !== undefined && maximum < property.minimum ? { minimum: maximum } : {}), ...(maximum !== undefined && (property.initialValue as number) > maximum ? { initialValue: maximum } : {}) });}}} /></label></div></>}
                {property.type === 'boolean' && <label style={ui.rowButton}><input type="checkbox" checked={property.initialValue as boolean} onChange={(event) => patchOperationalProperty(property.id, { initialValue: event.currentTarget.checked })} /> Valor inicial</label>}
                {property.type === 'color' && <label style={ui.field}>Valor inicial<input aria-label={`Cor inicial ${property.name}`} type="color" style={ui.input} value={property.initialValue as string} onChange={(event) => patchOperationalProperty(property.id, { initialValue: event.currentTarget.value })} /></label>}
                {(property.type === 'text' || property.type === 'state') && <label style={ui.field}>Valor inicial<input aria-label={`Valor inicial ${property.name}`} style={ui.input} maxLength={500} value={property.initialValue as string} onChange={(event) => patchOperationalProperty(property.id, { initialValue: event.currentTarget.value })} /></label>}
                {property.type === 'enum' && <><label style={ui.field}>Opções · uma por linha<textarea aria-label={`Opções ${property.name}`} style={{ ...ui.input, minHeight: 60 }} value={(property.options ?? []).join('\n')} onChange={(event) => {const parsedOptions = [...new Set(event.currentTarget.value.split('\n').map((item) => item.trim()).filter(Boolean))].slice(0, 100); const options = parsedOptions.length ? parsedOptions : property.options ?? ['Normal']; patchOperationalProperty(property.id, { options, initialValue: options.includes(property.initialValue as string) ? property.initialValue : options[0] });}} /></label><label style={ui.field}>Valor inicial<select style={ui.input} value={property.initialValue as string} onChange={(event) => patchOperationalProperty(property.id, { initialValue: event.currentTarget.value })}>{(property.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}</select></label></>}
                {property.type === 'vector' && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 5 }}>{(['x','y','z'] as const).map((axis) => <label key={axis} style={ui.field}>{axis.toUpperCase()}<input aria-label={`${property.name} ${axis}`} type="number" step="any" style={ui.input} value={(property.initialValue as Vector3Value)[axis]} onChange={(event) => {const number = Number(event.currentTarget.value); if (Number.isFinite(number)) {patchOperationalProperty(property.id, { initialValue: { ...(property.initialValue as Vector3Value), [axis]: number } });}}} /></label>)}</div>}
                <label style={ui.field}>Unidade<input style={ui.input} maxLength={24} value={property.unit ?? ''} onChange={(event) => patchOperationalProperty(property.id, { unit: event.currentTarget.value || undefined })} /></label>
                {(property.origin === 'pi' || selectedOperationalPropertyId === property.id) && <div style={{ borderTop: `1px solid ${dark ? '#354754' : '#d4dee4'}`, marginTop: 8, paddingTop: 8 }}>
                  <strong>Estado atual</strong>{(() => {const runtime = operationalRuntime[operationalPropertyRuntimeKey(selected.id, property.id)]; return <div role="status" style={{ fontSize: 11, margin: '4px 0 8px' }}>{runtime ? `${typeof runtime.value === 'object' ? `X ${runtime.value.x}, Y ${runtime.value.y}, Z ${runtime.value.z}` : String(runtime.value)}${runtime.unit ? ` ${runtime.unit}` : ''} · ${operationalPropertyStatusLabel(runtime.status)} · qualidade ${runtime.quality} · ${runtime.timestamp ?? 'sem timestamp'}` : 'Aguardando leitura PI'}</div>;})()}
                  {property.type === 'vector' && <label style={ui.field}>Eixo do vetor<select style={ui.input} value={operationalVectorAxis} onChange={(event) => {setOperationalVectorAxis(event.currentTarget.value as 'x'|'y'|'z'); setSelectedOperationalPropertyId(property.id);}}>{(['x','y','z'] as const).map((axis) => <option key={axis} value={axis}>{axis.toUpperCase()}</option>)}</select></label>}
                  {property.type === 'vector' ? (['x','y','z'] as const).map((axis) => {const binding = property.vectorBindings?.[axis]; return binding && <div key={axis} style={{ fontSize: 11, marginBottom: 4 }}>{axis.toUpperCase()} ← {binding.source.pointName} · {binding.source.pointType ?? 'tipo não informado'} · {operationalRuntime[operationalPropertyRuntimeKey(selected.id, property.id)]?.status ?? 'aguardando'} <button type="button" style={ui.button} onClick={() => testOperationalPiBinding(property.id, axis)}>Testar</button><button type="button" style={ui.button} onClick={() => removeOperationalPiBinding(property.id, axis)}>Remover</button></div>;}) : property.binding && <div style={{ fontSize: 11, marginBottom: 6 }}>{property.binding.source.pointName} · {property.binding.source.pointType ?? 'tipo não informado'} · {property.binding.source.serverPath}{property.binding.source.engineeringUnit ? ` · ${property.binding.source.engineeringUnit}` : ''}{property.binding.source.description ? ` · ${property.binding.source.description}` : ''}<button type="button" style={ui.button} onClick={() => testOperationalPiBinding(property.id, 'value')}>Testar leitura</button><button type="button" style={ui.button} onClick={() => removeOperationalPiBinding(property.id, 'value')}>Remover vínculo</button>{operationalTestResult[`test-${selected.id}-${property.id}-value`] && <small style={{ display: 'block' }}>Teste: {operationalTestResult[`test-${selected.id}-${property.id}-value`].value} · {operationalTestResult[`test-${selected.id}-${property.id}-value`].status} · qualidade {operationalTestResult[`test-${selected.id}-${property.id}-value`].quality} · {operationalTestResult[`test-${selected.id}-${property.id}-value`].timestamp}</small>}</div>}
                  {selectedOperationalPropertyId === property.id && <>
                    <label style={ui.field}>Conversão<select style={ui.input} value={operationalOperation} onChange={(event) => setOperationalOperation(event.currentTarget.value as OperationalPropertyPiBinding['operation'])}><option value="direct">Direta</option><option value="linear">Fator e offset</option><option value="multiply">Multiplicar</option><option value="divide">Dividir</option><option value="clamp">Limitar</option><option value="scale">Escala linear</option><option value="map">Mapeamento de estados</option></select></label>
                    {(operationalOperation === 'linear' || operationalOperation === 'multiply' || operationalOperation === 'divide') && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}><label style={ui.field}>Fator<input type="number" step="any" style={ui.input} value={operationalFactor} onChange={(event) => setOperationalFactor(Number(event.currentTarget.value) || 0)} /></label><label style={ui.field}>Offset<input type="number" step="any" style={ui.input} value={operationalOffset} onChange={(event) => setOperationalOffset(Number(event.currentTarget.value) || 0)} /></label></div>}
                    {(operationalOperation === 'scale' || operationalOperation === 'clamp') && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{([['Entrada mín.', operationalInputMin, setOperationalInputMin],['Entrada máx.', operationalInputMax, setOperationalInputMax],['Saída mín.', operationalOutputMin, setOperationalOutputMin],['Saída máx.', operationalOutputMax, setOperationalOutputMax]] as const).map(([label, value, setter]) => <label key={label} style={ui.field}>{label}<input type="number" step="any" style={ui.input} value={value} onChange={(event) => setter(event.currentTarget.value)} /></label>)}</div>}
                    {(property.type === 'boolean' || property.type === 'enum' || property.type === 'state' || property.type === 'color' || operationalOperation === 'map') && <label style={ui.field}>Mapa PI → valor (JSON)<textarea style={{ ...ui.input, minHeight: 55 }} value={operationalStateMapText} onChange={(event) => setOperationalStateMapText(event.currentTarget.value)} placeholder={'{"0":"Parado","1":"Operando"}'} /></label>}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}><label style={ui.field}>Casas decimais<input type="number" min="0" max="8" style={ui.input} value={operationalDecimals} onChange={(event) => setOperationalDecimals(Math.max(0, Math.min(8, Number(event.currentTarget.value) || 0)))} /></label><label style={ui.field}>Atualizar (ms)<select style={ui.input} value={operationalRefreshMs} onChange={(event) => setOperationalRefreshMs(Number(event.currentTarget.value))}>{[5000,10000,30000,60000].map((ms) => <option key={ms} value={ms}>{ms}</option>)}</select></label><label style={ui.field}>Desatualizado após (ms)<input type="number" min="1000" max="3600000" style={ui.input} value={operationalStaleMs} onChange={(event) => setOperationalStaleMs(Math.max(1000, Math.min(3600000, Number(event.currentTarget.value) || 1000)))} /></label><label style={ui.field}>Falha<select style={ui.input} value={operationalFailurePolicy} onChange={(event) => setOperationalFailurePolicy(event.currentTarget.value as OperationalPropertyPiBinding['failurePolicy'])}><option value="hold-last">Manter último (marcar desatualizado)</option><option value="fallback">Usar valor alternativo</option><option value="initial">Voltar ao inicial</option></select></label><label style={ui.field}>Valor alternativo{property.type === 'boolean' ? <select style={ui.input} value={operationalFallbackDraft} onChange={(event) => setOperationalFallbackDraft(event.currentTarget.value)}><option value="false">false</option><option value="true">true</option></select> : property.type === 'enum' ? <select style={ui.input} value={operationalFallbackDraft} onChange={(event) => setOperationalFallbackDraft(event.currentTarget.value)}>{(property.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}</select> : <input type={property.type === 'number' || property.type === 'vector' ? 'number' : property.type === 'color' ? 'color' : 'text'} step="any" style={ui.input} value={operationalFallbackDraft} maxLength={500} onChange={(event) => setOperationalFallbackDraft(event.currentTarget.value)} />}</label></div>
                    {selectedOperationalBinding && <button type="button" style={ui.button} onClick={saveOperationalBindingOptions}>Aplicar conversão e qualidade</button>}
                    <p style={{ fontSize: 11 }}>Escolha a tag PI para criar ou substituir o vínculo desta propriedade{property.type === 'vector' ? ` (${operationalVectorAxis.toUpperCase()})` : ''}.</p>
                    <PiPointSearch enabled={active} onSelect={bindOperationalPiPoint} />
                  </>}
                </div>}
                <button type="button" aria-label={`Remover propriedade ${property.name}`} style={ui.button} onClick={() => removeOperationalProperty(property.id)}>Remover propriedade</button>
              </fieldset>)}
              <button type="button" style={ui.button} disabled={(selected.operationalProperties?.length ?? 0) >= 32} onClick={addOperationalProperty}>＋ Adicionar propriedade</button>
            </details>
            {definitionFor(selected.type).properties.length > 0 && <details style={ui.inspectorSection}><summary>Geometria e propriedades</summary><fieldset style={{ margin: '10px 0', padding: 8, border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 5 }}><legend>Geometria e propriedades</legend>{definitionFor(selected.type).properties.map((property) => <label key={property.id} style={ui.field}>{property.label}{property.unit ? ` (${property.unit})` : ''}<input aria-label={property.label} type="number" min={property.min} max={property.max} step="any" style={ui.input} value={Number(selected.parameters?.[property.id] ?? ((property.min + property.max) / 2))} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= property.min && value <= property.max) {updateSelected({ parameters: { ...selected.parameters, [property.id]: value } });} }} /></label>)}</fieldset></details>}
            {getSceneObjectPorts(selected).length > 0 && <details><summary>Portas de conexão</summary>{getSceneObjectPorts(selected).map((port) => <div key={port.id} style={{ ...ui.field, marginTop: 5 }}>{port.label} · {port.kind} · XYZ {port.position.map((part) => part.toFixed(2)).join(', ')}{port.diameter ? ` · Ø ${port.diameter} m ilustrativo` : ''}</div>)}</details>}
            <label style={ui.field}>Biblioteca de materiais<select aria-label="Material" style={ui.input} value={selected.materialPreset ?? 'painted-steel'} onChange={(event) => updateSelected({ materialPreset: event.currentTarget.value as SceneObjectDocument['materialPreset'] })}>{EQUIPMENT_MATERIALS.map((material) => <option key={material.id} value={material.id}>{material.label}</option>)}</select></label>
            <label style={ui.field}>Cor de base<input aria-label="Cor de base" type="color" style={{ ...ui.input, height: 34, padding: 2 }} value={selected.color} onChange={(event) => updateSelected({ color: event.currentTarget.value })} /></label>
            <details style={ui.inspectorSection}><summary>Transformação</summary>{(['position', 'rotation', 'scale'] as const).map((property) => <fieldset key={property} style={{ margin: '10px 0', padding: '8px 7px', border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 5 }}><legend style={{ color: dark ? '#aebdca' : '#586a75' }}>{property === 'position' ? 'Posição XYZ (m)' : property === 'rotation' ? 'Rotação XYZ (rad)' : 'Escala XYZ'}</legend><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>{(['x', 'y', 'z'] as const).map((axis) => {const key = `${selected.id}:${property}:${axis}`; return <label key={axis} style={ui.field}>{axis.toUpperCase()}<input style={ui.input} type="number" min={property === 'scale' ? 0.05 : undefined} max={property === 'scale' ? 100 : undefined} step="any" value={transformDrafts[key] ?? Number(selected[property][axis].toFixed(3))} onChange={(event) => {const value = event.currentTarget.value; setTransformDrafts((drafts) => ({ ...drafts, [key]: value }));}} onBlur={(event) => commitTransformDraft(property, axis, event.currentTarget.value)} /></label>;})}</div><button type="button" style={{ ...ui.button, marginTop: 5 }} onClick={() => resetSelectedTransform(property)}>Resetar {property === 'position' ? 'posição' : property === 'rotation' ? 'rotação' : 'escala'}</button></fieldset>)}</details>
            <div style={{ display: 'flex', gap: 6 }}><button type="button" style={ui.button} onClick={duplicateSelected}>Duplicar</button><button type="button" style={{ ...ui.button, color: '#ff9e94' }} onClick={deleteSelected}>Excluir</button></div>
            <details style={{ ...ui.inspectorSection, marginTop: 10 }}><summary>Dados PI e animações · {selected.bindings.length}</summary><div style={{ marginTop: 8 }}>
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
            {dataMode === 'simulation' && <><label style={ui.field}>Dado simulado<select style={ui.input} value={bindingField} onChange={(event) => setBindingField(event.currentTarget.value)}>{['lineSpeed','temperature','alarm','liquidLevel','materialLevel','flowRate','flowDirection','flowSpeed','flowVisible','valveOpening','pistonExtension','fanSpeed','pressure','vibration','current','loadWeight','bridgePosition','trolleyPosition','hookHeight','signalState','materialTemperature'].map((field) => <option key={field} value={field}>{field}</option>)}</select></label><button type="button" style={ui.button} onClick={addBinding}>Adicionar vínculo simulado</button></>}</div></details>
          </> : null}
          {selected && dataMode === 'simulation' && <details style={ui.inspectorSection}><summary>Dados da demonstração</summary><div style={{ marginTop: 8 }}>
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
          <div style={{ display: 'flex', gap: 6 }}><button type="button" style={ui.button} onClick={() => setSimulation((current) => ({ ...current, failed: true }))}>Simular falha</button><button type="button" style={ui.button} onClick={() => setSimulation((current) => ({ ...current, failed: false }))}>Normalizar</button></div></div></details>}
        </aside>
      </div>
      <footer style={{ ...ui.status, display: 'flex', alignItems: 'center', gap: 12, overflow: 'hidden', whiteSpace: 'nowrap' }}><span>{editMode ? (showProgramming ? 'Programação 3D' : 'Editor visual') : 'Visualização operacional'}</span><span>{dataMode === 'simulation' ? 'Simulação fictícia' : dataMode === 'online' ? 'Online · somente leitura' : 'Histórico · somente leitura'}</span><span>{metrics.objectCount} objetos</span><span>{selectedIds.length} selecionados</span><span>FPS {metrics.fps}</span><span>{dataError || message || 'Three.js/WebGL'}</span><button type="button" style={{ ...ui.button, marginLeft: 'auto', padding: '3px 7px' }} aria-expanded={showDiagnostics} onClick={() => setShowDiagnostics((current) => !current)}>Diagnóstico</button></footer>
    </div>
  );
}
