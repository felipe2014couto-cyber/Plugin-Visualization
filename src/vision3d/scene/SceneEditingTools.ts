import type { SceneConnection, SceneDocument, SceneGroupDocument, SceneObjectDocument, Vector3Value } from './SceneDocument';
import { isObjectLocked } from './SceneStructure';

export type EditAxis = 'x' | 'y' | 'z';
export type BoundsAlignment = 'start' | 'center' | 'end';
export type DistributionMode = 'centers' | 'edges';
export type DuplicateAxis = EditAxis;

export interface EditableObjectBounds {
  id: string;
  min: Vector3Value;
  max: Vector3Value;
  position: Vector3Value;
  locked?: boolean;
}
export interface PositionEdit {
  id: string;
  position: Vector3Value;
}

export interface DuplicateResult {
  scene: SceneDocument;
  duplicatedIds: string[];
  createdGroupIds: string[];
  createdConnectionIds: string[];
}

export function snapValue(value: number, step: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) {return value;}
  return Math.round(value / step) * step;
}

export function snapPosition(position: Vector3Value, step: number): Vector3Value {
  return { x: snapValue(position.x, step), y: snapValue(position.y, step), z: snapValue(position.z, step) };
}

export function snapRotation(rotationRadians: Vector3Value, stepDegrees: number): Vector3Value {
  const step = stepDegrees * Math.PI / 180;
  return { x: snapValue(rotationRadians.x, step), y: snapValue(rotationRadians.y, step), z: snapValue(rotationRadians.z, step) };
}

export function snapScale(scale: Vector3Value, step: number): Vector3Value {
  const safe = (value: number) => Math.max(0.05, Math.min(100, snapValue(value, step)));
  return { x: safe(scale.x), y: safe(scale.y), z: safe(scale.z) };
}

function edge(bounds: EditableObjectBounds, axis: EditAxis, alignment: BoundsAlignment): number {
  if (alignment === 'start') {return bounds.min[axis];}
  if (alignment === 'end') {return bounds.max[axis];}
  return (bounds.min[axis] + bounds.max[axis]) / 2;
}

export function alignByBounds(objects: EditableObjectBounds[], axis: EditAxis, alignment: BoundsAlignment, referenceId?: string): PositionEdit[] {
  const candidates = objects.filter((object) => !object.locked);
  const reference = referenceId ? objects.find((object) => object.id === referenceId) : undefined;
  if (reference ? candidates.every((object) => object.id === reference.id) : candidates.length < 2) {return [];}
  const target = reference
    ? edge(reference, axis, alignment)
    : alignment === 'start' ? Math.min(...candidates.map((object) => object.min[axis]))
      : alignment === 'end' ? Math.max(...candidates.map((object) => object.max[axis]))
        : (Math.min(...candidates.map((object) => object.min[axis])) + Math.max(...candidates.map((object) => object.max[axis]))) / 2;
  return candidates.filter((object) => object.id !== referenceId).map((object) => {
    const position = { ...object.position, [axis]: object.position[axis] + target - edge(object, axis, alignment) };
    return { id: object.id, position };
  });
}

export function distributeByBounds(objects: EditableObjectBounds[], axis: EditAxis, mode: DistributionMode, spacing?: number): PositionEdit[] {
  const ordered = [...objects].sort((left, right) => left.min[axis] - right.min[axis]);
  if (ordered.length < 3 || (spacing !== undefined && (!Number.isFinite(spacing) || spacing < 0)) || ordered.slice(1, -1).some((object) => object.locked)) {return [];}
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (mode === 'centers') {
    const start = edge(first, axis, 'center');
    const end = edge(last, axis, 'center');
    const interval = (end - start) / (ordered.length - 1);
    return ordered.slice(1, -1).map((object, index) => ({
      id: object.id,
      position: { ...object.position, [axis]: object.position[axis] + (start + interval * (index + 1) - edge(object, axis, 'center')) },
    }));
  }
  const sizes = ordered.map((object) => object.max[axis] - object.min[axis]);
  const totalSize = sizes.reduce((sum, size) => sum + size, 0);
  const gap = spacing !== undefined ? spacing : (last.max[axis] - first.min[axis] - totalSize) / (ordered.length - 1);
  let cursor = first.max[axis] + gap;
  return ordered.slice(1, -1).map((object, index) => {
    const delta = cursor - object.min[axis];
    cursor += sizes[index + 1] + gap;
    return { id: object.id, position: { ...object.position, [axis]: object.position[axis] + delta } };
  });
}

export function duplicateSceneObjectsAt(
  sourceScene: SceneDocument,
  objectIds: string[],
  copies: number,
  axis: DuplicateAxis,
  spacing: number,
  copyBindings: boolean,
  createId: (sourceId: string) => string,
  targetScene: SceneDocument = sourceScene,
): DuplicateResult {
  const selectedIds = new Set(objectIds);
  const originals = sourceScene.objects.filter((object) => selectedIds.has(object.id));
  const safeCopies = Math.floor(copies);
  if (originals.length !== selectedIds.size || !originals.length || originals.some((object) => object.locked)
    || !Number.isFinite(spacing) || safeCopies < 1 || targetScene.objects.length + (targetScene.pipes?.length ?? 0) + originals.length * safeCopies > 500) {
    return { scene: targetScene, duplicatedIds: [], createdGroupIds: [], createdConnectionIds: [] };
  }
  if (originals.some((object) => isObjectLocked(sourceScene, object))) {return { scene: targetScene, duplicatedIds: [], createdGroupIds: [], createdConnectionIds: [] };}

  const selectedGroups = new Set<string>();
  originals.forEach((object) => {if (object.groupId) {selectedGroups.add(object.groupId);}});
  const groupById = new Map(sourceScene.groups.map((group) => [group.id, group]));
  [...selectedGroups].forEach((groupId) => {
    let current = groupById.get(groupId);
    while (current) {
      if (current.locked) {return;}
      if (!selectedGroups.has(current.id)) {selectedGroups.add(current.id);}
      current = current.parentId ? groupById.get(current.parentId) : undefined;
    }
  });
  if ([...selectedGroups].some((id) => groupById.get(id)?.locked)) {return { scene: targetScene, duplicatedIds: [], createdGroupIds: [], createdConnectionIds: [] };}

  const usedIds = new Set([
    ...targetScene.objects.map((object) => object.id),
    ...targetScene.groups.map((group) => group.id),
    ...(targetScene.connections ?? []).map((connection) => connection.id),
  ]);
  const createdObjects: SceneObjectDocument[] = [];
  const createdGroups: SceneGroupDocument[] = [];
  const createdConnections: SceneConnection[] = [];
  const targetLayers = targetScene.layers ?? [];
  const targetLayerIds = new Set(targetLayers.map((layer) => layer.id));
  const fallbackLayerId = targetLayers.find((layer) => !layer.locked)?.id;
  const destinationLayerId = (object: SceneObjectDocument): string | undefined => {
    const matching = targetLayers.find((layer) => layer.id === object.layerId && !layer.locked);
    return matching?.id ?? fallbackLayerId ?? (targetLayers.length ? undefined : 'layer-equipment');
  };
  if (targetLayers.length && originals.some((object) => !destinationLayerId(object))) {return { scene: targetScene, duplicatedIds: [], createdGroupIds: [], createdConnectionIds: [] };}
  for (let copyIndex = 1; copyIndex <= safeCopies; copyIndex += 1) {
    const remap = new Map<string, string>();
    const allocate = (sourceId: string): string | undefined => {
      const id = createId(sourceId);
      if (!id || usedIds.has(id)) {return undefined;}
      usedIds.add(id);
      return id;
    };
    for (const object of originals) {
      const id = allocate(object.id);
      if (!id) {return { scene: targetScene, duplicatedIds: [], createdGroupIds: [], createdConnectionIds: [] };}
      remap.set(object.id, id);
    }
    const groupRemap = new Map<string, string>();
    for (const groupId of selectedGroups) {
      const id = allocate(groupId);
      if (!id) {return { scene: targetScene, duplicatedIds: [], createdGroupIds: [], createdConnectionIds: [] };}
      groupRemap.set(groupId, id);
    }
    const connections = (sourceScene.connections ?? []).filter((connection) => selectedIds.has(connection.from.objectId) && selectedIds.has(connection.to.objectId));
    const connectionRemap = new Map<string, string>();
    for (const connection of connections) {
      const id = allocate(connection.id);
      if (!id) {return { scene: targetScene, duplicatedIds: [], createdGroupIds: [], createdConnectionIds: [] };}
      connectionRemap.set(connection.id, id);
    }
    selectedGroups.forEach((groupId) => {
      const group = groupById.get(groupId);
      if (!group) {return;}
      createdGroups.push({ ...group, id: groupRemap.get(groupId)!, parentId: group.parentId ? groupRemap.get(group.parentId) : undefined, name: `${group.name} cópia`.slice(0, 120) });
    });
    originals.forEach((object) => {
      const id = remap.get(object.id)!;
      createdObjects.push({
        ...object,
        id,
        name: `${object.name} cópia`.slice(0, 120),
        position: { ...object.position, [axis]: object.position[axis] + spacing * copyIndex },
        groupId: object.groupId ? groupRemap.get(object.groupId) : undefined,
        layerId: destinationLayerId(object) ?? (object.layerId && targetLayerIds.has(object.layerId) ? object.layerId : 'layer-equipment'),
        bindings: copyBindings ? object.bindings.map((binding) => ({ ...binding, source: binding.source ? { ...binding.source } : undefined })) : [],
        parameters: object.parameters ? { ...object.parameters } : undefined,
      });
    });
    connections.forEach((connection) => createdConnections.push({
      ...connection,
      id: connectionRemap.get(connection.id)!,
      from: { ...connection.from, objectId: remap.get(connection.from.objectId)! },
      to: { ...connection.to, objectId: remap.get(connection.to.objectId)! },
    }));
  }
  return {
    scene: {
      ...targetScene,
      groups: [...targetScene.groups, ...createdGroups],
      objects: [...targetScene.objects, ...createdObjects],
      connections: [...(targetScene.connections ?? []), ...createdConnections],
    },
    duplicatedIds: createdObjects.map((object) => object.id),
    createdGroupIds: createdGroups.map((group) => group.id),
    createdConnectionIds: createdConnections.map((connection) => connection.id),
  };
}
