import { VISION3D_SCHEMA_VERSION, type EquipmentType, type SceneBinding, type SceneDocument, type SceneObjectDocument } from './SceneDocument';

const EQUIPMENT_TYPES: EquipmentType[] = ['motor', 'coil', 'roller', 'conveyor', 'furnace', 'sheet'];
const BINDING_PROPERTIES = ['rotationSpeed', 'temperature', 'lineSpeed', 'alarm'];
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
    && BINDING_PROPERTIES.includes(String(value.property))
    && isText(value.field)
    && typeof value.factor === 'number' && Number.isFinite(value.factor)
    && typeof value.offset === 'number' && Number.isFinite(value.offset)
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
    && Array.isArray(value.bindings) && value.bindings.length <= 50 && value.bindings.every(isBinding);
}

export function validateSceneDocument(value: unknown): value is SceneDocument {
  if (!isRecord(value) || value.schemaVersion !== VISION3D_SCHEMA_VERSION || !isText(value.id) || !isText(value.name)) {return false;}
  if (!isRecord(value.camera) || !['perspective', 'orthographic'].includes(String(value.camera.projection))) {return false;}
  if (!isVector(value.camera.position) || !isVector(value.camera.target)) {return false;}
  if (typeof value.showGrid !== 'boolean' || typeof value.showAxes !== 'boolean' || typeof value.shadowsEnabled !== 'boolean') {return false;}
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
  if (!validateSceneDocument(parsed)) {throw new Error('Schema de cena inválido ou não suportado.');}
  return parsed;
}
