import * as THREE from 'three';
import { evaluatePortCompatibility, type PortCompatibility } from '../equipment/ConnectionRules';
import { EQUIPMENT_REGISTRY } from '../equipment/EquipmentRegistry';
import { calculatePortAlignment, type PortAlignmentResult } from '../equipment/PortAlignment';
import type { SceneDocument, SceneObjectDocument, SceneWorkPlane, Vector3Value } from './SceneDocument';
import { isObjectEffectivelyVisible, isObjectLocked } from './SceneStructure';

export type SceneTransformOperation =
  | { kind: 'translate'; value: Vector3Value }
  | { kind: 'rotate'; value: Vector3Value; pivot: Vector3Value | 'individual' }
  | { kind: 'scale'; value: Vector3Value; pivot: Vector3Value | 'individual'; uniform?: boolean };

const SAFE_SCALE = (value: number) => Math.max(0.05, Math.min(100, value));
const vector = (value: Vector3Value) => new THREE.Vector3(value.x, value.y, value.z);
const valueOf = (value: THREE.Vector3): Vector3Value => ({ x: value.x, y: value.y, z: value.z });

/** Applies a relative numeric operation atomically to unlocked scene objects. Angles are radians. */
export function transformSceneObjects(scene: SceneDocument, ids: string[], operation: SceneTransformOperation): SceneDocument {
  const selected = new Set(ids);
  return {
    ...scene,
    objects: scene.objects.map((object) => {
      if (!selected.has(object.id) || isObjectLocked(scene, object)) {return object;}
      if (operation.kind === 'translate') {
        return { ...object, position: valueOf(vector(object.position).add(vector(operation.value))) };
      }
      const position = vector(object.position);
      const pivot = operation.pivot === 'individual' ? position.clone() : vector(operation.pivot);
      if (operation.kind === 'rotate') {
        const delta = new THREE.Quaternion().setFromEuler(new THREE.Euler(operation.value.x, operation.value.y, operation.value.z, 'XYZ'));
        position.sub(pivot).applyQuaternion(delta).add(pivot);
        const orientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(object.rotation.x, object.rotation.y, object.rotation.z, 'XYZ')).premultiply(delta);
        const rotation = new THREE.Euler().setFromQuaternion(orientation, 'XYZ');
        return { ...object, position: valueOf(position), rotation: { x: rotation.x, y: rotation.y, z: rotation.z } };
      }
      const factor = operation.uniform ? operation.value.x : undefined;
      const factors = new THREE.Vector3(factor ?? operation.value.x, factor ?? operation.value.y, factor ?? operation.value.z);
      position.sub(pivot).multiply(factors).add(pivot);
      return { ...object, position: valueOf(position), scale: {
        x: SAFE_SCALE(object.scale.x * factors.x), y: SAFE_SCALE(object.scale.y * factors.y), z: SAFE_SCALE(object.scale.z * factors.z),
      } };
    }),
  };
}

export function getScenePivot(scene: SceneDocument, ids: string[], mode: 'selection' | 'individual' | 'group' | 'custom', custom?: Vector3Value): Vector3Value | undefined {
  if (mode === 'custom') {return custom && [custom.x, custom.y, custom.z].every(Number.isFinite) ? { ...custom } : undefined;}
  const objects = scene.objects.filter((item) => ids.includes(item.id));
  if (!objects.length) {return undefined;}
  if (mode === 'individual') {return { ...objects[0].position };}
  if (mode === 'group') {
    const groupIds = new Set(objects.map((object) => object.groupId).filter((id): id is string => Boolean(id)));
    const group = scene.groups.find((item) => groupIds.has(item.id) && item.pivot);
    if (group?.pivot) {return { ...group.pivot };}
  }
  const center = objects.reduce((sum, item) => ({ x: sum.x + item.position.x / objects.length, y: sum.y + item.position.y / objects.length, z: sum.z + item.position.z / objects.length }), { x: 0, y: 0, z: 0 });
  return center;
}

export interface PipePortCandidate {
  key: string;
  sourceObjectId: string;
  sourcePortId: string;
  targetObjectId: string;
  targetPortId: string;
  distance: number;
  compatibility: PortCompatibility;
  alignment: PortAlignmentResult;
}

/** Tests every source/target fluid-port pair and returns compatible candidates under the snap radius. */
export function findPipePortCandidates(scene: SceneDocument, movingId: string, radius: number): PipePortCandidate[] {
  if (!Number.isFinite(radius) || radius <= 0) {return [];}
  const moving = scene.objects.find((object) => object.id === movingId);
  if (!moving || isObjectLocked(scene, moving)) {return [];}
  const sourcePorts = EQUIPMENT_REGISTRY.get(moving.type)?.ports?.filter((port) => port.kind === 'fluid') ?? [];
  const candidates: PipePortCandidate[] = [];
  for (const target of scene.objects) {
    if (target.id === movingId || !isObjectEffectivelyVisible(scene, target)) {continue;}
    const targetPorts = EQUIPMENT_REGISTRY.get(target.type)?.ports?.filter((port) => port.kind === 'fluid') ?? [];
    for (const sourcePort of sourcePorts) {
      for (const targetPort of targetPorts) {
        const compatibility = evaluatePortCompatibility(sourcePort, targetPort);
        if (compatibility.status === 'incompatible') {continue;}
        try {
          // PortAlignment returns the destination transform. The moving object is the destination here.
          const alignment = calculatePortAlignment(target, targetPort, moving, sourcePort);
          const worldPort = (object: SceneObjectDocument, port: typeof sourcePort) => new THREE.Vector3(...port.position)
            .multiply(vector(object.scale))
            .applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(object.rotation.x, object.rotation.y, object.rotation.z, 'XYZ')))
            .add(vector(object.position));
          const distance = worldPort(moving, sourcePort).distanceTo(worldPort(target, targetPort));
          if (distance <= radius) {candidates.push({
            key: `${movingId}:${sourcePort.id}->${target.id}:${targetPort.id}`,
            sourceObjectId: movingId, sourcePortId: sourcePort.id, targetObjectId: target.id, targetPortId: targetPort.id, distance, alignment, compatibility,
          });}
        } catch { /* portas com metadados inválidos não participam do snap */ }
      }
    }
  }
  return candidates.sort((a, b) => a.distance - b.distance);
}

/** Adds a small retention margin to avoid switching between nearly equidistant port candidates. */
export function chooseStablePortCandidate(candidates: PipePortCandidate[], previousKey?: string, hysteresis = 0.15): PipePortCandidate | undefined {
  const best = candidates[0];
  const previous = previousKey ? candidates.find((candidate) => candidate.key === previousKey) : undefined;
  return previous && best && previous.distance <= best.distance * (1 + Math.max(0, hysteresis)) ? previous : best;
}

export interface OverlapPair { leftId: string; rightId: string; }

export function workPlaneEquation(workPlane: SceneWorkPlane): THREE.Plane | undefined {
  if (!Number.isFinite(workPlane.height) || workPlane.kind === 'object') {return undefined;}
  const normal = workPlane.kind === 'horizontal' ? new THREE.Vector3(0, 1, 0)
    : workPlane.kind === 'vertical-xy' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  const origin = new THREE.Vector3();
  if (workPlane.kind === 'horizontal') {origin.y = workPlane.height;}
  else if (workPlane.kind === 'vertical-xy') {origin.z = workPlane.height;}
  else {origin.x = workPlane.height;}
  return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
}

export function intersectWorkPlaneRay(origin: Vector3Value, direction: Vector3Value, workPlane: SceneWorkPlane): Vector3Value | undefined {
  const plane = workPlaneEquation(workPlane);
  const point = plane && new THREE.Ray(vector(origin), vector(direction)).intersectPlane(plane, new THREE.Vector3());
  return point ? valueOf(point) : undefined;
}

/** Positions the local AABB's lowest support along a surface normal on the ray hit point. */
export function placeBoundsOnSurface(bounds: { min: Vector3Value; max: Vector3Value }, point: Vector3Value, normalValue: Vector3Value): Vector3Value {
  const normal = vector(normalValue).normalize();
  const corners = [
    new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.min.z), new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.max.z),
    new THREE.Vector3(bounds.min.x, bounds.max.y, bounds.min.z), new THREE.Vector3(bounds.min.x, bounds.max.y, bounds.max.z),
    new THREE.Vector3(bounds.max.x, bounds.min.y, bounds.min.z), new THREE.Vector3(bounds.max.x, bounds.min.y, bounds.max.z),
    new THREE.Vector3(bounds.max.x, bounds.max.y, bounds.min.z), new THREE.Vector3(bounds.max.x, bounds.max.y, bounds.max.z),
  ];
  const support = Math.min(...corners.map((corner) => corner.dot(normal)));
  const anchor = vector(point);
  anchor.addScaledVector(normal, -support);
  return valueOf(anchor);
}

/** Broad-phase axis-aligned world bounds; not a physics or industrial-safety collision test. */
export function findSceneOverlaps(bounds: Array<{ id: string; min: Vector3Value; max: Vector3Value; visible?: boolean }>, excludedIds: string[] = []): OverlapPair[] {
  const excluded = new Set(excludedIds);
  const visible = bounds.filter((item) => item.visible !== false && !excluded.has(item.id));
  const pairs: OverlapPair[] = [];
  for (let i = 0; i < visible.length; i++) {
    const left = visible[i];
    for (let j = i + 1; j < visible.length; j++) {
      const right = visible[j];
      if (['x', 'y', 'z'].every((axis) => left.min[axis as keyof Vector3Value] < right.max[axis as keyof Vector3Value] && left.max[axis as keyof Vector3Value] > right.min[axis as keyof Vector3Value])) {
        pairs.push({ leftId: left.id, rightId: right.id });
      }
    }
  }
  return pairs;
}
