import type { SceneDocument, SceneGroupDocument, SceneLayerDocument, SceneObjectDocument } from './SceneDocument';

export function toggleObjectSelection(ids: string[], id: string | undefined, additive = false): string[] {
  if (!additive) {return id ? [id] : [];}
  if (!id) {return [...ids];}
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

export function duplicateSceneObjects(scene: SceneDocument, objectIds: string[], copyBindings: boolean, createId: (oldId: string) => string): { scene: SceneDocument; duplicatedIds: string[] } {
  const selected = new Set(objectIds);
  const originals = scene.objects.filter((object) => selected.has(object.id));
  if (originals.length !== selected.size || originals.some((object) => isObjectLocked(scene, object))) {return { scene, duplicatedIds: [] };}
  const remapped = new Map(originals.map((object) => [object.id, createId(object.id)]));
  if (new Set(remapped.values()).size !== remapped.size || [...remapped.values()].some((id) => scene.objects.some((object) => object.id === id))) {return { scene, duplicatedIds: [] };}
  const clones = originals.map((object) => ({
    ...object,
    id: remapped.get(object.id)!,
    name: `${object.name} cópia`.slice(0, 120),
    position: { ...object.position, x: object.position.x + 0.7 },
    bindings: copyBindings ? object.bindings.map((binding) => ({ ...binding, source: binding.source ? { ...binding.source } : undefined })) : [],
    parameters: object.parameters ? { ...object.parameters } : undefined,
  }));
  const internalConnections = (scene.connections ?? []).filter((connection) => selected.has(connection.from.objectId) && selected.has(connection.to.objectId)).map((connection) => ({
    ...connection,
    id: createId(connection.id),
    from: { ...connection.from, objectId: remapped.get(connection.from.objectId)! },
    to: { ...connection.to, objectId: remapped.get(connection.to.objectId)! },
  }));
  return { scene: { ...scene, objects: [...scene.objects, ...clones], connections: [...(scene.connections ?? []), ...internalConnections] }, duplicatedIds: clones.map((object) => object.id) };
}

export function normalizeSceneStructure(scene: SceneDocument): SceneDocument {
  const defaultLayer: SceneLayerDocument = { id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false };
  return {
    ...scene,
    groups: scene.groups ?? [],
    layers: scene.layers?.length ? scene.layers : [defaultLayer],
    objects: scene.objects.map((object) => ({ ...object, layerId: object.layerId ?? defaultLayer.id })),
  };
}

export function descendantGroupIds(groups: SceneGroupDocument[], rootId: string): Set<string> {
  const descendants = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    groups.forEach((group) => {
      if (group.parentId && descendants.has(group.parentId) && !descendants.has(group.id)) {
        descendants.add(group.id);
        changed = true;
      }
    });
  }
  return descendants;
}

export function descendantObjectIds(scene: SceneDocument, groupId: string): string[] {
  const groups = descendantGroupIds(scene.groups ?? [], groupId);
  return scene.objects.filter((object) => object.groupId && groups.has(object.groupId)).map((object) => object.id);
}

export function isObjectLocked(scene: SceneDocument, object: SceneObjectDocument): boolean {
  const currentObject = scene.objects.find((item) => item.id === object.id) ?? object;
  const layer = scene.layers?.find((item) => item.id === currentObject.layerId);
  if (currentObject.locked || layer?.locked) {return true;}
  const groups = new Map((scene.groups ?? []).map((group) => [group.id, group]));
  let current = currentObject.groupId ? groups.get(currentObject.groupId) : undefined;
  while (current) {
    if (current.locked) {return true;}
    current = current.parentId ? groups.get(current.parentId) : undefined;
  }
  return false;
}

export function isObjectEffectivelyVisible(scene: SceneDocument, object: SceneObjectDocument): boolean {
  const currentObject = scene.objects.find((item) => item.id === object.id) ?? object;
  if (!currentObject.visible || scene.layers?.find((layer) => layer.id === currentObject.layerId)?.visible === false) {return false;}
  const groups = new Map((scene.groups ?? []).map((group) => [group.id, group]));
  let current = currentObject.groupId ? groups.get(currentObject.groupId) : undefined;
  while (current) {
    if (!current.visible) {return false;}
    current = current.parentId ? groups.get(current.parentId) : undefined;
  }
  return true;
}

export function groupObjects(scene: SceneDocument, objectIds: string[], id: string, name: string): SceneDocument {
  const selected = new Set(objectIds);
  if (selected.size < 2 || selected.size !== objectIds.length || scene.groups.some((group) => group.id === id)) {return scene;}
  const found = scene.objects.filter((object) => selected.has(object.id));
  if (found.length !== selected.size || found.some((object) => isObjectLocked(scene, object))) {return scene;}
  return {
    ...scene,
    groups: [...scene.groups, { id, name: name.slice(0, 120), visible: true, locked: false }],
    objects: scene.objects.map((object) => selected.has(object.id) ? { ...object, groupId: id } : object),
  };
}

export function ungroupScene(scene: SceneDocument, groupId: string): SceneDocument {
  const group = scene.groups.find((item) => item.id === groupId);
  if (!group || group.locked) {return scene;}
  return {
    ...scene,
    groups: scene.groups.filter((item) => item.id !== groupId).map((item) => item.parentId === groupId ? { ...item, parentId: group.parentId } : item),
    objects: scene.objects.map((object) => object.groupId === groupId ? { ...object, groupId: group.parentId } : object),
  };
}

export function reparentGroup(scene: SceneDocument, groupId: string, parentId?: string): SceneDocument {
  const group = scene.groups.find((item) => item.id === groupId);
  if (!group || group.locked || parentId === groupId || (parentId && !scene.groups.some((item) => item.id === parentId))) {return scene;}
  if (parentId && descendantGroupIds(scene.groups, groupId).has(parentId)) {return scene;}
  return { ...scene, groups: scene.groups.map((item) => item.id === groupId ? { ...item, parentId } : item) };
}

export function moveObjectsToLayer(scene: SceneDocument, objectIds: string[], layerId: string): SceneDocument {
  if (!scene.layers.some((layer) => layer.id === layerId)) {return scene;}
  const selected = new Set(objectIds);
  return {
    ...scene,
    objects: scene.objects.map((object) => selected.has(object.id) && !isObjectLocked(scene, object) ? { ...object, layerId } : object),
  };
}

export function setGroupState(scene: SceneDocument, groupId: string, patch: Partial<Pick<SceneGroupDocument, 'name' | 'visible' | 'locked'>>): SceneDocument {
  return { ...scene, groups: scene.groups.map((group) => group.id === groupId ? { ...group, ...patch, name: patch.name?.slice(0, 120) ?? group.name } : group) };
}

export function setLayerState(scene: SceneDocument, layerId: string, patch: Partial<Pick<SceneLayerDocument, 'name' | 'visible' | 'locked'>>): SceneDocument {
  return { ...scene, layers: scene.layers.map((layer) => layer.id === layerId ? { ...layer, ...patch, name: patch.name?.slice(0, 120) ?? layer.name } : layer) };
}
