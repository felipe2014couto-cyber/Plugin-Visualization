import { DEFAULT_SCENE_ENVIRONMENT, DEFAULT_SCENE_WORK_PLANE, VISION3D_SCHEMA_VERSION, type EquipmentType, type OperationalPropertyDocument, type OperationalPropertyPiBinding, type OperationalPropertyValue, type SceneBinding, type SceneBindingSource, type SceneConnection, type SceneDocument, type SceneGroupDocument, type SceneLayerDocument, type SceneObjectDocument, type SceneBindingProperty, type ScenePipeRoute, type SceneProgrammingDraft } from './SceneDocument';
import { COMMON_BINDING_PROPERTIES, EQUIPMENT_DEFINITIONS, EQUIPMENT_REGISTRY } from '../equipment/EquipmentRegistry';
import { evaluatePortCompatibility } from '../equipment/ConnectionRules';
import { isEquipmentMaterialId } from '../equipment/MaterialLibrary';
import { validateCustomModel } from '../programming/CustomModel';
import { getSceneObjectPorts } from './ScenePorts';
import { behaviorRuleReferencesAreValid, validateBehaviorRules } from '../behaviors/BehaviorRules';
import { sceneAnimationReferencesAreValid, validateSceneAnimations } from '../behaviors/SceneAnimations';

const EQUIPMENT_TYPES: EquipmentType[] = EQUIPMENT_DEFINITIONS.map((definition) => definition.type);
const BINDING_PROPERTIES: SceneBindingProperty[] = [...new Set(EQUIPMENT_DEFINITIONS.flatMap((definition) => definition.bindings))];
const MAX_OBJECTS = 500;
const MAX_TEXT = 120;
const MAX_PROGRAMMING_HTML_CSS = 64_000;
const MAX_PROGRAMMING_CODE = 32_000;
const MAX_OPERATIONAL_PROPERTIES = 32;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_TEXT;
}

function isProgrammingDraft(value: unknown): value is SceneProgrammingDraft {
  return isRecord(value)
    && value.version === 1 && value.apiVersion === 1
    && (value.mode === 'javascript' || value.mode === 'declarative')
    && typeof value.html === 'string' && value.html.length <= MAX_PROGRAMMING_HTML_CSS
    && typeof value.css === 'string' && value.css.length <= MAX_PROGRAMMING_HTML_CSS
    && typeof value.javascript === 'string' && value.javascript.length <= MAX_PROGRAMMING_CODE
    && typeof value.declarative === 'string' && value.declarative.length <= MAX_PROGRAMMING_CODE
    && (value.constructionMode === undefined || ['existing', 'component', 'scene'].includes(String(value.constructionMode)));
}

function isVector(value: unknown): value is { x: number; y: number; z: number } {
  if (!isRecord(value)) {return false;}
  return ['x', 'y', 'z'].every((axis) => typeof value[axis] === 'number' && Number.isFinite(value[axis]));
}

function isOperationalValue(type: OperationalPropertyDocument['type'], value: unknown, options?: string[]): value is OperationalPropertyValue {
  switch (type) {
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'text': return typeof value === 'string' && value.length <= 500;
    case 'boolean': return typeof value === 'boolean';
    case 'color': return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
    case 'enum': return typeof value === 'string' && Boolean(options?.includes(value));
    case 'state': return typeof value === 'string' && value.length <= 120;
    case 'vector': return isVector(value);
  }
}

function isOperationalProperty(value: unknown): value is OperationalPropertyDocument {
  if (!isRecord(value) || !isText(value.id) || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value.id)
    || !isText(value.name) || !value.name.trim() || typeof value.description !== 'string' || value.description.length > 500
    || !['number', 'text', 'boolean', 'color', 'enum', 'vector', 'state'].includes(String(value.type))
    || !['fixed', 'simulation', 'pi', 'expression', 'runtime'].includes(String(value.origin))) {return false;}
  if (value.unit !== undefined && (typeof value.unit !== 'string' || value.unit.length > 24)) {return false;}
  if (value.minimum !== undefined && (typeof value.minimum !== 'number' || !Number.isFinite(value.minimum))) {return false;}
  if (value.maximum !== undefined && (typeof value.maximum !== 'number' || !Number.isFinite(value.maximum))) {return false;}
  if (value.minimum !== undefined && value.maximum !== undefined && value.minimum > value.maximum) {return false;}
  if (value.options !== undefined && (!Array.isArray(value.options) || value.options.length < 1 || value.options.length > 100
    || !value.options.every((option) => typeof option === 'string' && option.length > 0 && option.length <= 120)
    || new Set(value.options).size !== value.options.length)) {return false;}
  const type = value.type as OperationalPropertyDocument['type'];
  if ((type === 'enum') !== Array.isArray(value.options)) {return false;}
  if (!isOperationalValue(type, value.initialValue, value.options as string[] | undefined)) {return false;}
  return hasValidOperationalBindings(value)
    && (type !== 'number' || ((value.minimum === undefined || (value.initialValue as number) >= value.minimum)
      && (value.maximum === undefined || (value.initialValue as number) <= value.maximum)));
}

function isOperationalProperties(value: unknown): value is OperationalPropertyDocument[] {
  return Array.isArray(value) && value.length <= MAX_OPERATIONAL_PROPERTIES && value.every(isOperationalProperty)
    && new Set(value.map((item) => (item as OperationalPropertyDocument).id)).size === value.length;
}

function isSceneBindingSource(value: unknown): value is SceneBindingSource {
  return isRecord(value)
    && typeof value.dataSourceUid === 'string' && value.dataSourceUid.length > 0 && value.dataSourceUid.length <= 120
    && typeof value.serverPath === 'string' && value.serverPath.length > 0 && value.serverPath.length <= 500
    && typeof value.pointName === 'string' && value.pointName.length > 0 && value.pointName.length <= 500
    && (value.webId === undefined || (typeof value.webId === 'string' && value.webId.length <= 500))
    && (value.pointType === undefined || (typeof value.pointType === 'string' && value.pointType.length <= 120))
    && (value.engineeringUnit === undefined || (typeof value.engineeringUnit === 'string' && value.engineeringUnit.length <= 24))
    && (value.description === undefined || (typeof value.description === 'string' && value.description.length <= 500));
}

function isOperationalPropertyPiBinding(value: unknown, propertyType: OperationalPropertyDocument['type'], axis?: 'x' | 'y' | 'z'): value is OperationalPropertyPiBinding {
  if (!isRecord(value) || !isSceneBindingSource(value.source)
    || !['direct', 'linear', 'multiply', 'divide', 'clamp', 'map', 'scale'].includes(String(value.operation))
    || typeof value.factor !== 'number' || !Number.isFinite(value.factor)
    || typeof value.offset !== 'number' || !Number.isFinite(value.offset)
    || typeof value.staleAfterMs !== 'number' || !Number.isFinite(value.staleAfterMs) || value.staleAfterMs < 0 || value.staleAfterMs > 86_400_000
    || ![5000, 10000, 30000, 60000].includes(Number(value.refreshIntervalMs))
    || !['hold-last', 'fallback', 'initial'].includes(String(value.failurePolicy))) {return false;}
  for (const key of ['inputMinimum', 'inputMaximum', 'outputMinimum', 'outputMaximum'] as const) {
    if (value[key] !== undefined && (typeof value[key] !== 'number' || !Number.isFinite(value[key]))) {return false;}
  }
  if (value.inputMinimum !== undefined && value.inputMaximum !== undefined && Number(value.inputMinimum) >= Number(value.inputMaximum)) {return false;}
  if (value.outputMinimum !== undefined && value.outputMaximum !== undefined && Number(value.outputMinimum) > Number(value.outputMaximum)) {return false;}
  if (value.operation === 'scale' && (value.inputMinimum === undefined || value.inputMaximum === undefined || value.outputMinimum === undefined || value.outputMaximum === undefined)) {return false;}
  if (value.decimals !== undefined && (!Number.isInteger(value.decimals) || Number(value.decimals) < 0 || Number(value.decimals) > 8)) {return false;}
  if (value.fallback !== undefined) {
    if (axis ? typeof value.fallback !== 'number' || !Number.isFinite(value.fallback) : propertyType === 'vector' || !isOperationalValue(propertyType, value.fallback)) {return false;}
  }
  if (value.failurePolicy === 'fallback' && value.fallback === undefined) {return false;}
  return value.stateMap === undefined || (isRecord(value.stateMap) && Object.keys(value.stateMap).length <= 100
    && Object.entries(value.stateMap).every(([key, mapped]) => key.length <= 120
      && ['string', 'number', 'boolean'].includes(typeof mapped)
      && (typeof mapped !== 'number' || Number.isFinite(mapped))
      && (axis ? typeof mapped === 'number' : propertyType !== 'vector' && isOperationalValue(propertyType, mapped))));
}

function hasValidOperationalBindings(value: Record<string, unknown>): boolean {
  const type = value.type as OperationalPropertyDocument['type'];
  if (value.binding !== undefined && (type === 'vector' || !isOperationalPropertyPiBinding(value.binding, type))) {return false;}
  if (value.vectorBindings !== undefined) {
    if (type !== 'vector' || !isRecord(value.vectorBindings) || Object.keys(value.vectorBindings).some((axis) => !['x', 'y', 'z'].includes(axis))
      || Object.entries(value.vectorBindings).some(([axis, binding]) => !isOperationalPropertyPiBinding(binding, type, axis as 'x' | 'y' | 'z'))) {return false;}
  }
  const hasBinding = type === 'vector' ? Object.keys((value.vectorBindings as Record<string, unknown> | undefined) ?? {}).length > 0 : value.binding !== undefined;
  return value.origin === 'pi' ? hasBinding : !hasBinding;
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
    && (value.refreshIntervalMs === undefined || [1000, 5000, 10000, 30000, 60000].includes(Number(value.refreshIntervalMs)))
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
    && (value.operationalProperties === undefined || isOperationalProperties(value.operationalProperties))
    && (value.behaviorRules === undefined || validateBehaviorRules(value.behaviorRules) && behaviorRuleReferencesAreValid(value.behaviorRules, (value.operationalProperties ?? []) as OperationalPropertyDocument[], (isRecord(value.customModel) && Array.isArray(value.customModel.nodes) ? value.customModel.nodes : []) as Array<{ id: string; kind: string }>))
    && (value.animations === undefined || validateSceneAnimations(value.animations) && sceneAnimationReferencesAreValid(value.animations, value as unknown as SceneObjectDocument))
    && (value.customModel === undefined || validateCustomModel(value.customModel))
    && Array.isArray(value.bindings) && value.bindings.length <= 50 && value.bindings.every((binding) => isBinding(binding) && isPropertyAllowed(value.type as EquipmentType, binding.property));
}

function isGroup(value: unknown): value is SceneGroupDocument {
  return isRecord(value) && isText(value.id) && value.id.length > 0 && isText(value.name)
    && (value.parentId === undefined || isText(value.parentId))
    && typeof value.visible === 'boolean' && typeof value.locked === 'boolean'
    && (value.pivot === undefined || isVector(value.pivot));
}

function isEndpoint(value: unknown, objects: SceneObjectDocument[], diameter: number): boolean {
  if (!isRecord(value) || !isText(value.objectId) || !isText(value.portId)) {return false;}
  const object = objects.find((item) => item.id === value.objectId);
  const port = object && getSceneObjectPorts(object).find((item) => item.id === value.portId);
  if (!port || port.kind !== 'fluid') {return false;}
  return Number.isFinite(diameter) && diameter > 0;
}

function isPipe(value: unknown, objects: SceneObjectDocument[]): value is ScenePipeRoute {
  return isRecord(value) && isText(value.id) && value.id.length > 0 && isText(value.name)
    && Array.isArray(value.points) && value.points.length >= 2 && value.points.length <= 100 && value.points.every(isVector)
    && typeof value.diameter === 'number' && Number.isFinite(value.diameter) && value.diameter >= 0.01 && value.diameter <= 10
    && typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color)
    && typeof value.opacity === 'number' && Number.isFinite(value.opacity) && value.opacity >= 0.1 && value.opacity <= 1
    && ['steel', 'stainless', 'copper', 'polymer'].includes(String(value.material))
    && ['manual', 'orthogonal', 'suggested'].includes(String(value.routing))
    && (value.from === undefined || isEndpoint(value.from, objects, value.diameter))
    && (value.to === undefined || isEndpoint(value.to, objects, value.diameter))
    && !(value.from && value.to && isRecord(value.from) && isRecord(value.to) && value.from.objectId === value.to.objectId)
    && (value.fluidType === undefined || isText(value.fluidType))
    && (value.flowDirection === undefined || value.flowDirection === 1 || value.flowDirection === -1)
    && (value.flowSpeed === undefined || (typeof value.flowSpeed === 'number' && Number.isFinite(value.flowSpeed) && Math.abs(value.flowSpeed) <= 100))
    && (value.flowVisible === undefined || typeof value.flowVisible === 'boolean');
}

function hasValidSceneExtensions(value: Record<string, unknown>, objects: SceneObjectDocument[]): boolean {
  const pipes = value.pipes ?? [];
  if (!Array.isArray(pipes) || pipes.length > 200 || objects.length + pipes.length > MAX_OBJECTS || !pipes.every((pipe) => isPipe(pipe, objects))) {return false;}
  if (pipes.reduce((sum, pipe) => sum + (isRecord(pipe) && Array.isArray(pipe.points) ? pipe.points.length : 0), 0) > 2000) {return false;}
  const pipeIds = new Set((pipes as ScenePipeRoute[]).map((pipe) => pipe.id));
  if (objects.some((object) => (object.animations ?? []).some((animation) => animation.type === 'flow' && !pipeIds.has(animation.routeId ?? '')))) {return false;}
  if (value.workPlane !== undefined) {
    const plane = value.workPlane;
    if (!isRecord(plane) || !['horizontal', 'vertical-xy', 'vertical-yz', 'object'].includes(String(plane.kind))
      || typeof plane.height !== 'number' || !Number.isFinite(plane.height) || Math.abs(plane.height) > 10000
      || (plane.kind === 'object' && (!isText(plane.objectId) || !objects.some((object) => object.id === plane.objectId)))) {return false;}
  }
  if (value.environment !== undefined) {
    const env = value.environment;
    if (!isRecord(env) || !['backgroundColor', 'floorColor', 'fogColor'].every((key) => typeof env[key] === 'string' && /^#[0-9a-f]{6}$/i.test(String(env[key])))
      || !['transparentBackground', 'floorVisible', 'fogEnabled'].every((key) => typeof env[key] === 'boolean')
      || !isVector(env.directionalPosition)
      || !['ambientIntensity', 'directionalIntensity', 'fogNear', 'fogFar', 'gridSize', 'gridSpacing'].every((key) => typeof env[key] === 'number' && Number.isFinite(env[key]))
      || Number(env.ambientIntensity) < 0 || Number(env.ambientIntensity) > 10 || Number(env.directionalIntensity) < 0 || Number(env.directionalIntensity) > 20
      || Number(env.gridSize) < 1 || Number(env.gridSize) > 1000 || Number(env.gridSpacing) < 0.05 || Number(env.gridSpacing) > Number(env.gridSize)
      || Number(env.fogNear) < 0 || Number(env.fogNear) >= Number(env.fogFar) || Number(env.fogFar) > 10000) {return false;}
  }
  if (value.cameraViews !== undefined) {
    if (!Array.isArray(value.cameraViews) || value.cameraViews.length > 30) {return false;}
    const ids = new Set<string>();
    if (!value.cameraViews.every((item) => isRecord(item) && isText(item.id) && item.id.length > 0 && !ids.has(item.id) && Boolean(ids.add(item.id))
      && isText(item.name) && item.name.length > 0 && ['perspective', 'orthographic'].includes(String(item.projection))
      && isVector(item.position) && isVector(item.target)
      && (item.zoom === undefined || (typeof item.zoom === 'number' && Number.isFinite(item.zoom) && item.zoom >= 0.1 && item.zoom <= 20)))) {return false;}
  }
  return true;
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
    const leftPort = getSceneObjectPorts(leftObject).find((port) => port.id === fromPortId);
    const rightPort = getSceneObjectPorts(rightObject).find((port) => port.id === toPortId);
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
  if (value.camera.zoom !== undefined && (typeof value.camera.zoom !== 'number' || !Number.isFinite(value.camera.zoom) || value.camera.zoom < 0.1 || value.camera.zoom > 20)) {return false;}
  if (typeof value.showGrid !== 'boolean' || typeof value.showAxes !== 'boolean' || typeof value.shadowsEnabled !== 'boolean') {return false;}
  if (value.dataMode !== undefined && !['simulation', 'online', 'historical'].includes(String(value.dataMode))) {return false;}
  if (value.historicalAt !== undefined && (typeof value.historicalAt !== 'number' || !Number.isFinite(value.historicalAt))) {return false;}
  if (value.pollingIntervalMs !== undefined && (typeof value.pollingIntervalMs !== 'number' || !Number.isFinite(value.pollingIntervalMs) || value.pollingIntervalMs < 1000)) {return false;}
  if (value.showLabels !== undefined && typeof value.showLabels !== 'boolean') {return false;}
  if (value.programming !== undefined && !isProgrammingDraft(value.programming)) {return false;}
  if (!Array.isArray(value.objects) || value.objects.length > MAX_OBJECTS || !value.objects.every(isSceneObject)) {return false;}
  if (value.groups !== undefined && (!Array.isArray(value.groups) || !value.groups.every(isGroup))) {return false;}
  if (value.layers !== undefined && (!Array.isArray(value.layers) || !value.layers.every(isLayer))) {return false;}
  const groups = (value.groups ?? []) as SceneGroupDocument[];
  const layers = (value.layers ?? [{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }]) as SceneLayerDocument[];
  if (!validateStructure(groups, layers, value.objects as SceneObjectDocument[])) {return false;}
  if (value.connections !== undefined && !validateConnections(value.connections, value.objects as SceneObjectDocument[])) {return false;}
  if (!hasValidSceneExtensions(value, value.objects as SceneObjectDocument[])) {return false;}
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
  if (isRecord(parsed) && (parsed.schemaVersion === 1 || parsed.schemaVersion === 2 || parsed.schemaVersion === 3)) {
    const oldObjects = Array.isArray(parsed.objects) ? parsed.objects.map((object) => isRecord(object) ? { ...object, layerId: 'layer-equipment' } : object) : parsed.objects;
    const migrated = {
      ...parsed,
      schemaVersion: VISION3D_SCHEMA_VERSION,
      dataMode: parsed.dataMode ?? 'simulation',
      showLabels: parsed.showLabels ?? true,
      connections: parsed.connections ?? [],
      pipes: parsed.pipes ?? [],
      workPlane: parsed.workPlane ?? { ...DEFAULT_SCENE_WORK_PLANE },
      environment: parsed.environment ?? { ...DEFAULT_SCENE_ENVIRONMENT, directionalPosition: { ...DEFAULT_SCENE_ENVIRONMENT.directionalPosition } },
      cameraViews: parsed.cameraViews ?? [],
      camera: isRecord(parsed.camera) ? { ...parsed.camera, zoom: parsed.camera.zoom ?? 1 } : parsed.camera,
      objects: Array.isArray(oldObjects) ? oldObjects.map((object) => isRecord(object) ? { ...object, ...(object.operationalProperties === undefined ? { operationalProperties: [] } : {}), ...(object.animations === undefined ? { animations: [] } : {}) } : object) : oldObjects,
      groups: [],
      layers: [{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }],
    };
    if (!validateSceneDocument(migrated)) {throw new Error('Schema de cena inválido ou não suportado.');}
    return migrated;
  }
  if (isRecord(parsed) && [4, 5, 6, 7, 8, 9, 10, 11, 12, VISION3D_SCHEMA_VERSION].includes(Number(parsed.schemaVersion))) {
    const migrated = {
      ...parsed,
      schemaVersion: VISION3D_SCHEMA_VERSION,
      groups: parsed.groups ?? [],
      layers: parsed.layers ?? [{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }],
      pipes: parsed.pipes ?? [],
      workPlane: parsed.workPlane ?? { ...DEFAULT_SCENE_WORK_PLANE },
      environment: parsed.environment ?? { ...DEFAULT_SCENE_ENVIRONMENT, directionalPosition: { ...DEFAULT_SCENE_ENVIRONMENT.directionalPosition } },
      cameraViews: parsed.cameraViews ?? [],
      camera: isRecord(parsed.camera) ? { ...parsed.camera, zoom: parsed.camera.zoom ?? 1 } : parsed.camera,
      objects: Array.isArray(parsed.objects) ? parsed.objects.map((object) => isRecord(object) ? { ...object, ...(object.layerId === undefined ? { layerId: 'layer-equipment' } : {}), ...(object.operationalProperties === undefined ? { operationalProperties: [] } : {}), ...(object.animations === undefined ? { animations: [] } : {}) } : object) : parsed.objects,
    };
    if (!validateSceneDocument(migrated)) {throw new Error('Schema de cena inválido ou não suportado.');}
    return migrated;
  }
  if (!validateSceneDocument(parsed)) {throw new Error('Schema de cena inválido ou não suportado.');}
  return parsed;
}
