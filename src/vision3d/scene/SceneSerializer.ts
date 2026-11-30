import { VISION3D_SCHEMA_VERSION, type EquipmentType, type SceneBinding, type SceneDocument, type SceneObjectDocument, type SceneBindingProperty } from './SceneDocument';

const EQUIPMENT_TYPES: EquipmentType[] = ['motor', 'coil', 'roller', 'conveyor', 'furnace', 'sheet'];
const BINDING_PROPERTIES: SceneBindingProperty[] = ['rotationSpeed', 'temperature', 'lineSpeed', 'alarm', 'operatingState', 'label', 'position.x', 'position.y', 'position.z', 'rotation.x', 'rotation.y', 'rotation.z', 'scale.x', 'scale.y', 'scale.z', 'visible', 'color', 'opacity', 'material.emissiveIntensity'];
const MAX_OBJECTS = 500;
const MAX_TEXT = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_TEXT;
}

function isVector(value: unknown): value is { x: number; y: number; z: number } {
  if (!isRecord(value)) {return false;}
  return ['x', 'y', 'z'].every((axis) => typeof value[axis] === 'number' && Number.isFinite(value[axis]));
}

function isBinding(value: unknown): value is SceneBinding {
  return isRecord(value)
    && typeof value.property === 'string' && BINDING_PROPERTIES.includes(value.property as SceneBindingProperty)
    && isText(value.field)
    && typeof value.factor === 'number' && Number.isFinite(value.factor)
    && typeof value.offset === 'number' && Number.isFinite(value.offset)
    && (value.minimum === undefined || (typeof value.minimum === 'number' && Number.isFinite(value.minimum)))
    && (value.maximum === undefined || (typeof value.maximum === 'number' && Number.isFinite(value.maximum)))
    && (value.staleAfterMs === undefined || (typeof value.staleAfterMs === 'number' && Number.isFinite(value.staleAfterMs) && value.staleAfterMs >= 0))
    && (value.operation === undefined || ['direct', 'multiply', 'divide', 'linear', 'clamp', 'map'].includes(String(value.operation)))
    && (value.source === undefined || (isRecord(value.source)
      && typeof value.source.dataSourceUid === 'string' && typeof value.source.serverPath === 'string'
      && typeof value.source.pointName === 'string'
      && (value.source.webId === undefined || typeof value.source.webId === 'string')
      && (value.source.pointType === undefined || typeof value.source.pointType === 'string')
      && (value.source.engineeringUnit === undefined || typeof value.source.engineeringUnit === 'string')
      && (value.source.description === undefined || typeof value.source.description === 'string')))
    && (value.stateMap === undefined || (isRecord(value.stateMap) && Object.keys(value.stateMap).length <= 100 && Object.values(value.stateMap).every((item) => ['string', 'number', 'boolean'].includes(typeof item) && (typeof item !== 'number' || Number.isFinite(item)))))
    && (value.compare === undefined || (isRecord(value.compare)
      && ['lt', 'lte', 'gt', 'gte', 'eq', 'between'].includes(String(value.compare.operator))
      && ['string', 'number', 'boolean'].includes(typeof value.compare.value)
      && (typeof value.compare.value !== 'number' || Number.isFinite(value.compare.value))
      && (value.compare.upper === undefined || (typeof value.compare.upper === 'number' && Number.isFinite(value.compare.upper)))))
    && (value.onInvalid === 'stop' || value.onInvalid === 'hold');
}

function isSceneObject(value: unknown): value is SceneObjectDocument {
  return isRecord(value)
    && isText(value.id) && value.id.length > 0
    && isText(value.name)
    && EQUIPMENT_TYPES.includes(value.type as EquipmentType)
    && isVector(value.position) && isVector(value.rotation) && isVector(value.scale)
    && typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color)
    && typeof value.visible === 'boolean'
    && Array.isArray(value.bindings) && value.bindings.length <= 50 && value.bindings.every((binding) => isBinding(binding) && isPropertyAllowed(value.type as EquipmentType, binding.property));
}

const COMMON_EQUIPMENT_PROPERTIES: SceneBindingProperty[] = ['alarm', 'operatingState', 'label', 'position.x', 'position.y', 'position.z', 'rotation.x', 'rotation.y', 'rotation.z', 'scale.x', 'scale.y', 'scale.z', 'color', 'opacity', 'visible', 'material.emissiveIntensity'];
const EQUIPMENT_PROPERTIES: Record<EquipmentType, SceneBindingProperty[]> = {
  motor: ['rotationSpeed', 'temperature'],
  coil: ['rotationSpeed'],
  roller: ['rotationSpeed', 'lineSpeed'],
  conveyor: ['lineSpeed'],
  furnace: ['temperature'],
  sheet: ['lineSpeed', 'temperature'],
};

function isPropertyAllowed(type: EquipmentType, property: SceneBindingProperty): boolean {
  return COMMON_EQUIPMENT_PROPERTIES.includes(property) || EQUIPMENT_PROPERTIES[type].includes(property);
}

export function validateSceneDocument(value: unknown): value is SceneDocument {
  if (!isRecord(value) || value.schemaVersion !== VISION3D_SCHEMA_VERSION || !isText(value.id) || !isText(value.name)) {return false;}
  if (!isRecord(value.camera) || !['perspective', 'orthographic'].includes(String(value.camera.projection))) {return false;}
  if (!isVector(value.camera.position) || !isVector(value.camera.target)) {return false;}
  if (typeof value.showGrid !== 'boolean' || typeof value.showAxes !== 'boolean' || typeof value.shadowsEnabled !== 'boolean') {return false;}
  if (value.dataMode !== undefined && !['simulation', 'online', 'historical'].includes(String(value.dataMode))) {return false;}
  if (value.historicalAt !== undefined && (typeof value.historicalAt !== 'number' || !Number.isFinite(value.historicalAt))) {return false;}
  if (value.pollingIntervalMs !== undefined && (typeof value.pollingIntervalMs !== 'number' || !Number.isFinite(value.pollingIntervalMs) || value.pollingIntervalMs < 1000)) {return false;}
  if (value.showLabels !== undefined && typeof value.showLabels !== 'boolean') {return false;}
  if (!Array.isArray(value.objects) || value.objects.length > MAX_OBJECTS || !value.objects.every(isSceneObject)) {return false;}
  const ids = value.objects.map((object) => (object as SceneObjectDocument).id);
  return new Set(ids).size === ids.length;
}

export function serializeScene(scene: SceneDocument): string {
  if (!validateSceneDocument(scene)) {throw new Error('A cena contém dados inválidos.');}
  return JSON.stringify(scene, null, 2);
}

export function deserializeScene(json: string): SceneDocument {
  if (json.length > 5_000_000) {throw new Error('O arquivo excede o limite de 5 MB.');}
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch {
    throw new Error('O arquivo não contém JSON válido.');
  }
  if (isRecord(parsed) && parsed.schemaVersion === 1) {
    const migrated = {
      ...parsed,
      schemaVersion: VISION3D_SCHEMA_VERSION,
      dataMode: 'simulation',
      showLabels: true,
    };
    if (!validateSceneDocument(migrated)) {throw new Error('Schema de cena inválido ou não suportado.');}
    return migrated;
  }
  if (!validateSceneDocument(parsed)) {throw new Error('Schema de cena inválido ou não suportado.');}
  return parsed;
}
