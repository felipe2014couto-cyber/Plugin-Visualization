import { EQUIPMENT_REGISTRY } from '../equipment/EquipmentRegistry';
import type { EquipmentMaterialId } from '../equipment/MaterialLibrary';

export const VISION3D_SCHEMA_VERSION = 11 as const;

export interface SceneProgrammingDraft {
  version: 1;
  apiVersion: 1;
  mode: 'javascript' | 'declarative';
  html: string;
  css: string;
  javascript: string;
  declarative: string;
  constructionMode?: 'existing' | 'component' | 'scene';
}

export type EquipmentType = 'motor' | 'coil' | 'roller' | 'conveyor' | 'furnace' | 'sheet' | 'centrifugalPump' | 'verticalPump' | 'butterflyValve' | 'gateValve' | 'ballValve' | 'straightPipe' | 'elbow90' | 'tee' | 'flange' | 'verticalTank' | 'horizontalTank' | 'rectangularReservoir' | 'silo' | 'industrialFan' | 'coolingTower' | 'heatExchanger' | 'hydraulicCylinder' | 'beltConveyor' | 'bridgeCrane' | 'hoist' | 'fourHighMill' | 'uncoiler' | 'recoiler' | 'signalTower';
export type DataQuality = 'good' | 'bad' | 'uncertain' | 'unknown';
export type OperationalPropertyType = 'number' | 'text' | 'boolean' | 'color' | 'enum' | 'vector' | 'state';
export type OperationalPropertyValue = number | string | boolean | Vector3Value;
export interface OperationalPropertyDocument {
  id: string;
  name: string;
  description: string;
  type: OperationalPropertyType;
  initialValue: OperationalPropertyValue;
  unit?: string;
  minimum?: number;
  maximum?: number;
  options?: string[];
  origin: 'fixed' | 'simulation' | 'pi' | 'expression' | 'runtime';
  binding?: OperationalPropertyPiBinding;
  vectorBindings?: Partial<Record<'x' | 'y' | 'z', OperationalPropertyPiBinding>>;
}

export interface SceneBindingSource {
  dataSourceUid: string;
  serverPath: string;
  pointName: string;
  webId?: string;
  pointType?: string;
  engineeringUnit?: string;
  description?: string;
}

export interface OperationalPropertyPiBinding {
  source: SceneBindingSource;
  operation: 'direct' | 'linear' | 'multiply' | 'divide' | 'clamp' | 'map' | 'scale';
  factor: number;
  offset: number;
  inputMinimum?: number;
  inputMaximum?: number;
  outputMinimum?: number;
  outputMaximum?: number;
  decimals?: number;
  staleAfterMs: number;
  refreshIntervalMs: number;
  failurePolicy: 'hold-last' | 'fallback' | 'initial';
  fallback?: number | string | boolean;
  stateMap?: Record<string, number | string | boolean>;
}
export type SceneBindingProperty = 'rotationSpeed' | 'temperature' | 'lineSpeed' | 'alarm' | 'operatingState' | 'label' | 'position.x' | 'position.y' | 'position.z' | 'rotation.x' | 'rotation.y' | 'rotation.z' | 'scale.x' | 'scale.y' | 'scale.z' | 'visible' | 'color' | 'opacity' | 'material.emissiveIntensity' | 'liquidLevel' | 'materialLevel' | 'flowRate' | 'flowDirection' | 'flowSpeed' | 'flowVisible' | 'valveOpening' | 'pistonExtension' | 'fanSpeed' | 'pressure' | 'current' | 'vibration' | 'loadWeight' | 'bridgePosition' | 'trolleyPosition' | 'hookHeight' | 'signalState' | 'materialTemperature';

export interface Vector3Value {
  x: number;
  y: number;
  z: number;
}

export interface DataSample {
  id: string;
  value: number | string | boolean | null;
  valueType: 'number' | 'string' | 'boolean' | 'null';
  unit?: string;
  timestamp: string | null;
  queriedAt?: string;
  contextTimestamp?: string;
  quality: DataQuality;
  updateState: 'current' | 'stale' | 'no-data' | 'error';
  source: 'mock' | 'grafana' | 'pi';
  sourceId?: string;
  tagId?: string;
  originalValue?: unknown;
  error?: string;
  /** Server-provided retry delay, transient and never persisted in a scene. */
  retryAfterMs?: number;
}

export interface DataReadBinding {
  field: string;
  source?: SceneBindingSource;
  staleAfterMs?: number;
  refreshIntervalMs?: number;
}

export interface SceneBinding extends DataReadBinding {
  property: SceneBindingProperty;
  factor: number;
  offset: number;
  onInvalid: 'stop' | 'hold';
  operation?: 'direct' | 'multiply' | 'divide' | 'linear' | 'clamp' | 'map';
  minimum?: number;
  maximum?: number;
  stateMap?: Record<string, number | boolean | string>;
  compare?: { operator: 'lt' | 'lte' | 'gt' | 'gte' | 'eq' | 'between'; value: number | string | boolean; upper?: number };
}

export type SceneDataMode = 'simulation' | 'online' | 'historical';

export interface SceneObjectDocument {
  id: string;
  name: string;
  type: EquipmentType;
  position: Vector3Value;
  rotation: Vector3Value;
  scale: Vector3Value;
  color: string;
  materialPreset?: EquipmentMaterialId;
  visible: boolean;
  bindings: SceneBinding[];
  /** Ilustrative, bounded equipment-specific values; never industrial control setpoints. */
  parameters?: Record<string, number | string | boolean>;
  /** Definitions and fallback values belong to this equipment instance. Live samples are never persisted here. */
  operationalProperties?: OperationalPropertyDocument[];
  /** Persisted declarative rules; runtime values and visual overrides remain transient. */
  behaviorRules?: Array<import('../behaviors/BehaviorRules').SceneBehaviorRule>;
  /** Data-driven visual animation definitions; clock and transforms remain transient. */
  animations?: Array<import('../behaviors/SceneAnimations').SceneAnimationDefinition>;
  /** Inert declarative geometry. It is validated before Three.js builds it. */
  customModel?: import('../programming/CustomModel').CustomModelDescription;
  groupId?: string;
  layerId?: string;
  locked?: boolean;
}

export interface SceneGroupDocument {
  id: string;
  name: string;
  parentId?: string;
  visible: boolean;
  locked: boolean;
  pivot?: Vector3Value;
}

export interface SceneLayerDocument {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
}

export interface SceneConnectionEndpoint {
  objectId: string;
  portId: string;
}

/** A visual/document link only; it does not propagate physical values or issue commands. */
export interface SceneConnection {
  id: string;
  from: SceneConnectionEndpoint;
  to: SceneConnectionEndpoint;
  label?: string;
}

export interface ScenePipeRoute {
  id: string;
  name: string;
  points: Vector3Value[];
  diameter: number;
  color: string;
  opacity: number;
  material: 'steel' | 'stainless' | 'copper' | 'polymer';
  routing: 'manual' | 'orthogonal' | 'suggested';
  from?: SceneConnectionEndpoint;
  to?: SceneConnectionEndpoint;
  fluidType?: string;
  flowDirection?: 1 | -1;
  flowSpeed?: number;
  flowVisible?: boolean;
}

export interface SceneWorkPlane {
  kind: 'horizontal' | 'vertical-xy' | 'vertical-yz' | 'object';
  height: number;
  objectId?: string;
}

export interface SceneEnvironment {
  backgroundColor: string;
  transparentBackground: boolean;
  floorVisible: boolean;
  floorColor: string;
  ambientIntensity: number;
  directionalIntensity: number;
  directionalPosition: Vector3Value;
  gridSize: number;
  gridSpacing: number;
  fogEnabled: boolean;
  fogColor: string;
  fogNear: number;
  fogFar: number;
}

export interface SceneCameraView {
  id: string;
  name: string;
  projection: 'perspective' | 'orthographic';
  position: Vector3Value;
  target: Vector3Value;
  zoom?: number;
}

export interface SceneDocument {
  schemaVersion: typeof VISION3D_SCHEMA_VERSION;
  id: string;
  name: string;
  camera: {
    projection: 'perspective' | 'orthographic';
    position: Vector3Value;
    target: Vector3Value;
    zoom?: number;
  };
  showGrid: boolean;
  showAxes: boolean;
  shadowsEnabled: boolean;
  dataMode?: SceneDataMode;
  historicalAt?: number;
  pollingIntervalMs?: number;
  showLabels?: boolean;
  objects: SceneObjectDocument[];
  connections?: SceneConnection[];
  groups: SceneGroupDocument[];
  layers: SceneLayerDocument[];
  pipes?: ScenePipeRoute[];
  workPlane?: SceneWorkPlane;
  environment?: SceneEnvironment;
  cameraViews?: SceneCameraView[];
  /** Saved code is inert data. Importing or opening a scene never executes it. */
  programming?: SceneProgrammingDraft;
}

export const DEFAULT_SCENE_ENVIRONMENT: SceneEnvironment = {
  backgroundColor: '#101a23', transparentBackground: false, floorVisible: true, floorColor: '#29343d',
  ambientIntensity: 2.2, directionalIntensity: 3.1, directionalPosition: { x: -6, y: 12, z: 8 }, gridSize: 32, gridSpacing: 1,
  fogEnabled: true, fogColor: '#101a23', fogNear: 25, fogFar: 75,
};

export const DEFAULT_SCENE_WORK_PLANE: SceneWorkPlane = { kind: 'horizontal', height: 0 };

export function createSceneObject(type: EquipmentType, index: number): SceneObjectDocument {
  const label: Record<EquipmentType, string> = {
    motor: 'Motor elétrico', coil: 'Bobina de aço', roller: 'Rolo industrial', conveyor: 'Mesa transportadora', furnace: 'Forno industrial', sheet: 'Chapa de aço',
    centrifugalPump: 'Bomba centrífuga', verticalPump: 'Bomba vertical', butterflyValve: 'Válvula borboleta', gateValve: 'Válvula gaveta', ballValve: 'Válvula esfera', straightPipe: 'Tubo reto', elbow90: 'Curva de 90°', tee: 'Conexão T', flange: 'Flange', verticalTank: 'Tanque vertical', horizontalTank: 'Tanque horizontal', rectangularReservoir: 'Reservatório retangular', silo: 'Silo', industrialFan: 'Ventilador industrial', coolingTower: 'Torre de resfriamento', heatExchanger: 'Trocador de calor', hydraulicCylinder: 'Cilindro hidráulico', beltConveyor: 'Esteira transportadora', bridgeCrane: 'Ponte rolante', hoist: 'Talha', fourHighMill: 'Laminador de quatro cilindros', uncoiler: 'Desbobinador', recoiler: 'Bobinador', signalTower: 'Torre de sinalização',
  };
  const color: Record<EquipmentType, string> = {
    motor: '#416b8a', coil: '#9ca8b4', roller: '#aab4bd', conveyor: '#40505f', furnace: '#bb6544', sheet: '#d0d8df',
    centrifugalPump: '#2585a0', verticalPump: '#21829a', butterflyValve: '#df9d43', gateValve: '#ce8744', ballValve: '#c9813e', straightPipe: '#9aa9b2', elbow90: '#93a4af', tee: '#93a4af', flange: '#bbc5ca', verticalTank: '#57869b', horizontalTank: '#64899a', rectangularReservoir: '#548a9a', silo: '#87969d', industrialFan: '#487c99', coolingTower: '#648d87', heatExchanger: '#a07a55', hydraulicCylinder: '#82939d', beltConveyor: '#3f525c', bridgeCrane: '#d5a147', hoist: '#cc9a48', fourHighMill: '#6d8493', uncoiler: '#718392', recoiler: '#748897', signalTower: '#34434d',
  };
  const bindings: SceneBinding[] = [];
  const bind = (property: SceneBindingProperty, field = property, factor = 1) => bindings.push({ property, field, factor, offset: 0, onInvalid: 'hold' });
  if (['motor','coil','roller','conveyor','beltConveyor','sheet','centrifugalPump','verticalPump','industrialFan','fourHighMill','uncoiler','recoiler'].includes(type)) {
    bind(type === 'sheet' || type === 'conveyor' || type === 'beltConveyor' ? 'lineSpeed' : 'rotationSpeed', 'lineSpeed', type === 'roller' ? 0.12 : 0.04);
  }
  if (type === 'coolingTower') {bind('fanSpeed');}
  if (type === 'furnace' || type === 'heatExchanger') {bind('temperature');}
  if (type === 'sheet') {bind('materialTemperature');}
  if (['verticalTank','horizontalTank','rectangularReservoir'].includes(type)) {bind('liquidLevel');}
  if (type === 'silo') {bind('materialLevel');}
  if (['centrifugalPump','verticalPump','straightPipe','elbow90','tee'].includes(type)) {bind('flowRate');}
  if (type === 'centrifugalPump' || type === 'verticalPump') {bind('pressure');}
  if (['butterflyValve','gateValve','ballValve'].includes(type)) {bind('valveOpening');}
  if (type === 'hydraulicCylinder') {bind('pistonExtension');}
  if (type === 'bridgeCrane') {bind('bridgePosition'); bind('trolleyPosition'); bind('hookHeight'); bind('loadWeight');}
  if (type === 'hoist') {bind('hookHeight'); bind('loadWeight');}
  if (type === 'signalTower') {bind('signalState');}
  if (['furnace','motor','centrifugalPump','verticalPump','butterflyValve','gateValve','ballValve'].includes(type)) {bind('alarm');}
  const parameters: Record<string, number | string | boolean> = Object.fromEntries((EQUIPMENT_REGISTRY.get(type)?.properties ?? []).map((property) => [property.id, property.defaultValue]));
  return {
    id: `${type}-${index}-${Math.random().toString(36).slice(2, 8)}`,
    name: `${label[type]} ${String(index).padStart(2, '0')}`,
    type,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: color[type],
    materialPreset: 'painted-steel',
    visible: true,
    layerId: 'layer-equipment',
    bindings,
    parameters,
    operationalProperties: [],
    animations: [],
  };
}

export function createDefaultScene(): SceneDocument {
  const objects = [
    createSceneObject('conveyor', 1), createSceneObject('motor', 1), createSceneObject('motor', 2),
    createSceneObject('roller', 1), createSceneObject('roller', 2), createSceneObject('roller', 3), createSceneObject('roller', 4),
    createSceneObject('furnace', 1), createSceneObject('sheet', 1), createSceneObject('coil', 1), createSceneObject('coil', 2),
  ];
  objects[0].position = { x: 0, y: 0.35, z: 0 };
  objects[1].position = { x: -3.7, y: 0.12, z: 1.55 };
  objects[2].position = { x: 3.7, y: 0.12, z: 1.55 };
  objects[3].position = { x: -3.4, y: 0, z: 0 };
  objects[4].position = { x: -2.5, y: 0, z: 0 };
  objects[5].position = { x: 2.5, y: 0, z: 0 };
  objects[6].position = { x: 3.4, y: 0, z: 0 };
  objects[7].position = { x: 0, y: 1.1, z: 0 };
  objects[8].position = { x: 0, y: 0.94, z: 0 };
  objects[9].position = { x: -5.1, y: 0, z: 0 };
  objects[10].position = { x: 5.1, y: 0, z: 0 };
  return {
    schemaVersion: VISION3D_SCHEMA_VERSION,
    id: 'steel-line-demo',
    name: 'Linha Industrial 3D — Demonstração',
    camera: { projection: 'perspective', position: { x: 8, y: 7, z: 10 }, target: { x: 0, y: 0.7, z: 0 }, zoom: 1 },
    showGrid: true,
    showAxes: true,
    shadowsEnabled: false,
    dataMode: 'simulation',
    pollingIntervalMs: 10_000,
    showLabels: true,
    connections: [],
    objects,
    groups: [],
    layers: [{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }],
    pipes: [], workPlane: { ...DEFAULT_SCENE_WORK_PLANE }, environment: { ...DEFAULT_SCENE_ENVIRONMENT, directionalPosition: { ...DEFAULT_SCENE_ENVIRONMENT.directionalPosition } }, cameraViews: [],
  };
}

export function createEmptyScene(): SceneDocument {
  const template = createDefaultScene();
  return {
    ...template,
    id: `scene-${Date.now().toString(36)}`,
    name: 'Nova cena 3D',
    connections: [],
    objects: [],
    groups: [],
    layers: [{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }],
    pipes: [], workPlane: { ...DEFAULT_SCENE_WORK_PLANE }, environment: { ...DEFAULT_SCENE_ENVIRONMENT, directionalPosition: { ...DEFAULT_SCENE_ENVIRONMENT.directionalPosition } }, cameraViews: [],
  };
}
