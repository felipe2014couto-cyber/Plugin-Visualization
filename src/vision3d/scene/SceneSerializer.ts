import { VISION3D_SCHEMA_VERSION, type EquipmentType, type SceneBinding, type SceneConnection, type SceneDocument, type SceneGroupDocument, type SceneLayerDocument, type SceneObjectDocument, type SceneBindingProperty } from './SceneDocument';
import { COMMON_BINDING_PROPERTIES, EQUIPMENT_DEFINITIONS, EQUIPMENT_REGISTRY } from '../equipment/EquipmentRegistry';
import { evaluatePortCompatibility } from '../equipment/ConnectionRules';
import { isEquipmentMaterialId } from '../equipment/MaterialLibrary';

const EQUIPMENT_TYPES: EquipmentType[] = EQUIPMENT_DEFINITIONS.map((definition) => definition.type);
const BINDING_PROPERTIES: SceneBindingProperty[] = [...new Set(EQUIPMENT_DEFINITIONS.flatMap((definition) => definition.bindings))];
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
    && (value.materialPreset === undefined || isEquipmentMaterialId(value.materialPreset))
    && typeof value.visible === 'boolean'
    && (value.groupId === undefined || isText(value.groupId))
    && (value.layerId === undefined || isText(value.layerId))
    && (value.locked === undefined || typeof value.locked === 'boolean')
    && (value.parameters === undefined || isEquipmentParameters(value.type as EquipmentType, value.parameters))
    && Array.isArray(value.bindings) && value.bindings.length <= 50 && value.bindings.every((binding) => isBinding(binding) && isPropertyAllowed(value.type as EquipmentType, binding.property));
}

function isGroup(value: unknown): value is SceneGroupDocument {
  return isRecord(value) && isText(value.id) && value.id.length > 0 && isText(value.name)
    && (value.parentId === undefined || isText(value.parentId))
    && typeof value.visible === 'boolean' && typeof value.locked === 'boolean';
}

function isLayer(value: unknown): value is SceneLayerDocument {
  return isRecord(value) && isText(value.id) && value.id.length > 0 && isText(value.name)
    && typeof value.visible === 'boolean' && typeof value.locked === 'boolean';
}

function validateStructure(groups: SceneGroupDocument[], layers: SceneLayerDocument[], objects: SceneObjectDocument[]): boolean {
  if (groups.length > 500 || layers.length < 1 || layers.length > 100) {return false;}
  const groupIds = new Set(groups.map((group) => group.id));
  const layerIds = new Set(layers.map((layer) => layer.id));
  if (groupIds.size !== groups.length || layerIds.size !== layers.length) {return false;}
  const byGroupId = new Map(groups.map((group) => [group.id, group]));
  if (groups.some((group) => group.parentId !== undefined && (group.parentId === group.id || !groupIds.has(group.parentId)))) {return false;}
  for (const group of groups) {
    const visited = new Set<string>();
    let current: SceneGroupDocument | undefined = group;
    while (current) {
      if (visited.has(current.id)) {return false;}
      visited.add(current.id);
      current = current.parentId ? byGroupId.get(current.parentId) : undefined;
    }
  }
  return objects.every((object) => (!object.groupId || groupIds.has(object.groupId)) && (!object.layerId || layerIds.has(object.layerId)));
}

function isPropertyAllowed(type: EquipmentType, property: SceneBindingProperty): boolean {
  return COMMON_BINDING_PROPERTIES.includes(property) || Boolean(EQUIPMENT_REGISTRY.get(type)?.bindings.includes(property));
}

function isEquipmentParameters(type: EquipmentType, value: unknown): boolean {
  if (!isRecord(value) || Object.keys(value).length > 40) {return false;}
  const allowed = new Map((EQUIPMENT_REGISTRY.get(type)?.properties ?? []).map((property) => [property.id, property]));
  return Object.entries(value).every(([key, parameter]) => {
    const definition = allowed.get(key);
    return Boolean(definition && typeof parameter === 'number' && Number.isFinite(parameter) && parameter >= definition.min && parameter <= definition.max);
  });
}

function validateConnections(value: unknown, objects: SceneObjectDocument[]): value is SceneConnection[] {
  if (!Array.isArray(value) || value.length > 2000) {return false;}
  const objectById = new Map(objects.map((object) => [object.id, object]));
  const ids = new Set<string>();
  const pairs = new Set<string>();
  for (const item of value) {
    if (!isRecord(item) || !isText(item.id) || !item.id || ids.has(item.id)
      || !isRecord(item.from) || !isText(item.from.objectId) || !isText(item.from.portId)
      || !isRecord(item.to) || !isText(item.to.objectId) || !isText(item.to.portId)
      || (item.label !== undefined && !isText(item.label))) {return false;}
    ids.add(item.id);
    const from = item.from as Record<string, unknown>;
    const to = item.to as Record<string, unknown>;
    const fromObjectId = from.objectId as string;
    const fromPortId = from.portId as string;
    const toObjectId = to.objectId as string;
    const toPortId = to.portId as string;
    if (fromObjectId === toObjectId) {return false;}
    const leftObject = objectById.get(fromObjectId);
    const rightObject = objectById.get(toObjectId);
    if (!leftObject || !rightObject) {return false;}
    const leftPort = EQUIPMENT_REGISTRY.get(leftObject.type)?.ports?.find((port) => port.id === fromPortId);
    const rightPort = EQUIPMENT_REGISTRY.get(rightObject.type)?.ports?.find((port) => port.id === toPortId);
    if (!leftPort || !rightPort || evaluatePortCompatibility(leftPort, rightPort).status === 'incompatible') {return false;}
    const endpoints = [`${fromObjectId}:${fromPortId}`, `${toObjectId}:${toPortId}`].sort();
    const pair = endpoints.join('|');
    if (pairs.has(pair)) {return false;}
    pairs.add(pair);
  }
  return true;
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
  if (value.groups !== undefined && (!Array.isArray(value.groups) || !value.groups.every(isGroup))) {return false;}
  if (value.layers !== undefined && (!Array.isArray(value.layers) || !value.layers.every(isLayer))) {return false;}
  const groups = (value.groups ?? []) as SceneGroupDocument[];
  const layers = (value.layers ?? [{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }]) as SceneLayerDocument[];
  if (!validateStructure(groups, layers, value.objects as SceneObjectDocument[])) {return false;}
  if (value.connections !== undefined && !validateConnections(value.connections, value.objects as SceneObjectDocument[])) {return false;}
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
  if (isRecord(parsed) && (parsed.schemaVersion === 1 || parsed.schemaVersion === 2)) {
    const oldObjects = Array.isArray(parsed.objects) ? parsed.objects.map((object) => isRecord(object) ? { ...object, layerId: 'layer-equipment' } : object) : parsed.objects;
    const migrated = {
      ...parsed,
      schemaVersion: VISION3D_SCHEMA_VERSION,
      dataMode: parsed.dataMode ?? 'simulation',
      showLabels: parsed.showLabels ?? true,
      connections: parsed.connections ?? [],
      objects: oldObjects,
      groups: [],
      layers: [{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }],
    };
    if (!validateSceneDocument(migrated)) {throw new Error('Schema de cena inválido ou não suportado.');}
    return migrated;
  }
  if (isRecord(parsed) && parsed.schemaVersion === VISION3D_SCHEMA_VERSION) {
    const migrated = {
      ...parsed,
      groups: parsed.groups ?? [],
      layers: parsed.layers ?? [{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }],
      objects: Array.isArray(parsed.objects) ? parsed.objects.map((object) => isRecord(object) && object.layerId === undefined ? { ...object, layerId: 'layer-equipment' } : object) : parsed.objects,
    };
    if (!validateSceneDocument(migrated)) {throw new Error('Schema de cena inválido ou não suportado.');}
    return migrated;
  }
  if (!validateSceneDocument(parsed)) {throw new Error('Schema de cena inválido ou não suportado.');}
  return parsed;
}
