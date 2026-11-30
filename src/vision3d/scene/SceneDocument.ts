export const VISION3D_SCHEMA_VERSION = 2 as const;

export type EquipmentType = 'motor' | 'coil' | 'roller' | 'conveyor' | 'furnace' | 'sheet';
export type DataQuality = 'good' | 'bad' | 'uncertain' | 'unknown';
export type SceneBindingProperty = 'rotationSpeed' | 'temperature' | 'lineSpeed' | 'alarm' | 'operatingState' | 'label' | 'position.x' | 'position.y' | 'position.z' | 'rotation.x' | 'rotation.y' | 'rotation.z' | 'scale.x' | 'scale.y' | 'scale.z' | 'visible' | 'color' | 'opacity' | 'material.emissiveIntensity';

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
}

export interface SceneBinding {
  property: SceneBindingProperty;
  field: string;
  factor: number;
  offset: number;
  onInvalid: 'stop' | 'hold';
  source?: { dataSourceUid: string; serverPath: string; pointName: string; webId?: string; pointType?: string; engineeringUnit?: string; description?: string };
  operation?: 'direct' | 'multiply' | 'divide' | 'linear' | 'clamp' | 'map';
  minimum?: number;
  maximum?: number;
  staleAfterMs?: number;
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
  visible: boolean;
  bindings: SceneBinding[];
}

export interface SceneDocument {
  schemaVersion: typeof VISION3D_SCHEMA_VERSION;
  id: string;
  name: string;
  camera: {
    projection: 'perspective' | 'orthographic';
    position: Vector3Value;
    target: Vector3Value;
  };
  showGrid: boolean;
  showAxes: boolean;
  shadowsEnabled: boolean;
  dataMode?: SceneDataMode;
  historicalAt?: number;
  pollingIntervalMs?: number;
  showLabels?: boolean;
  objects: SceneObjectDocument[];
}

export function createSceneObject(type: EquipmentType, index: number): SceneObjectDocument {
  const label: Record<EquipmentType, string> = {
    motor: 'Motor', coil: 'Bobina', roller: 'Rolo', conveyor: 'Mesa transportadora', furnace: 'Forno', sheet: 'Chapa',
  };
  const color: Record<EquipmentType, string> = {
    motor: '#416b8a', coil: '#9ca8b4', roller: '#aab4bd', conveyor: '#40505f', furnace: '#bb6544', sheet: '#d0d8df',
  };
  const bindings: SceneBinding[] = type === 'furnace'
    ? [{ property: 'temperature', field: 'temperature', factor: 1, offset: 0, onInvalid: 'hold' }, { property: 'alarm', field: 'alarm', factor: 1, offset: 0, onInvalid: 'hold' }]
    : type === 'sheet' || type === 'conveyor' || type === 'roller' || type === 'motor' || type === 'coil'
      ? [{ property: type === 'sheet' || type === 'conveyor' ? 'lineSpeed' : 'rotationSpeed', field: 'lineSpeed', factor: type === 'roller' ? 0.12 : 0.04, offset: 0, onInvalid: 'stop' }, { property: 'alarm', field: 'alarm', factor: 1, offset: 0, onInvalid: 'hold' }]
      : [];
  return {
    id: `${type}-${index}-${Math.random().toString(36).slice(2, 8)}`,
    name: `${label[type]} ${String(index).padStart(2, '0')}`,
    type,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: color[type],
    visible: true,
    bindings,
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
    camera: { projection: 'perspective', position: { x: 8, y: 7, z: 10 }, target: { x: 0, y: 0.7, z: 0 } },
    showGrid: true,
    showAxes: true,
    shadowsEnabled: false,
    dataMode: 'simulation',
    pollingIntervalMs: 10_000,
    showLabels: true,
    objects,
  };
}

export function createEmptyScene(): SceneDocument {
  const template = createDefaultScene();
  return {
    ...template,
    id: `scene-${Date.now().toString(36)}`,
    name: 'Nova cena 3D',
    objects: [],
  };
}
