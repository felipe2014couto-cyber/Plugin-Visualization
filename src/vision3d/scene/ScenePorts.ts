import * as THREE from 'three';
import { EQUIPMENT_REGISTRY, type EquipmentPort } from '../equipment/EquipmentRegistry';
import type { SceneObjectDocument } from './SceneDocument';

/** Returns native ports or validated custom ports expressed in object-local coordinates. */
export function getSceneObjectPorts(object: SceneObjectDocument): EquipmentPort[] {
  if (!object.customModel) {return EQUIPMENT_REGISTRY.get(object.type)?.ports ?? [];}
  const nodes = new Map(object.customModel.nodes.map((node) => [node.id, node]));
  return (object.customModel.ports ?? []).map((port) => {
    const position = new THREE.Vector3(port.position.x, port.position.y, port.position.z);
    const direction = new THREE.Vector3(port.direction.x, port.direction.y, port.direction.z);
    let node = nodes.get(port.nodeId);
    while (node) {
      const scale = new THREE.Vector3(node.scale.x, node.scale.y, node.scale.z);
      const rotation = new THREE.Euler(node.rotation.x, node.rotation.y, node.rotation.z, 'XYZ');
      const translation = new THREE.Vector3(node.position.x, node.position.y, node.position.z);
      const pivot = node.pivot ? new THREE.Vector3(node.pivot.x, node.pivot.y, node.pivot.z) : new THREE.Vector3();
      position.sub(pivot).multiply(scale).applyEuler(rotation).add(translation).add(pivot);
      direction.multiply(scale).applyEuler(rotation);
      node = node.parentId === 'root' ? undefined : nodes.get(node.parentId);
    }
    direction.normalize();
    return {
      id: port.id,
      label: port.name,
      kind: port.kind,
      position: position.toArray() as [number, number, number],
      direction: direction.toArray() as [number, number, number],
      ...(port.diameter !== undefined ? { diameter: port.diameter } : {}),
    };
  });
}
