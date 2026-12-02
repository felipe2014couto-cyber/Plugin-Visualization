import * as THREE from 'three';
import type { EquipmentPort } from './EquipmentRegistry';
import type { SceneObjectDocument } from '../scene/SceneDocument';

export interface PortAlignmentResult {
  position: SceneObjectDocument['position'];
  rotation: SceneObjectDocument['rotation'];
}

/** Computes the transform for the destination object only; inputs are never mutated. */
export function calculatePortAlignment(
  source: SceneObjectDocument,
  sourcePort: EquipmentPort,
  destination: SceneObjectDocument,
  destinationPort: EquipmentPort,
): PortAlignmentResult {
  if (source.id === destination.id) {
    throw new Error('Selecione dois equipamentos diferentes.');
  }
  if (sourcePort.kind !== destinationPort.kind) {
    throw new Error('As portas selecionadas são incompatíveis.');
  }

  const vector = (value: { x: number; y: number; z: number } | [number, number, number]) => Array.isArray(value)
    ? new THREE.Vector3(value[0], value[1], value[2])
    : new THREE.Vector3(value.x, value.y, value.z);
  const scale = (value: { x: number; y: number; z: number }) => new THREE.Vector3(value.x, value.y, value.z);
  const sourceScale = scale(source.scale);
  const targetScale = scale(destination.scale);
  const finite = [...Object.values(source.position), ...Object.values(source.rotation), ...Object.values(source.scale), ...Object.values(destination.position), ...Object.values(destination.rotation), ...Object.values(destination.scale)];
  if (!finite.every(Number.isFinite) || Object.values(destination.scale).some((part) => Math.abs(part) < 1e-8)) {
    throw new Error('Posição, rotação ou escala inválida para alinhar as portas.');
  }
  const sourceRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(source.rotation.x, source.rotation.y, source.rotation.z, 'XYZ'));
  const destinationRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(destination.rotation.x, destination.rotation.y, destination.rotation.z, 'XYZ'));
  const sourcePoint = vector(sourcePort.position).multiply(sourceScale).applyQuaternion(sourceRotation).add(vector(source.position));
  const sourceDirection = vector(sourcePort.direction).multiply(sourceScale).applyQuaternion(sourceRotation);
  const destinationDirection = vector(destinationPort.direction).multiply(targetScale).applyQuaternion(destinationRotation);
  if (sourceDirection.lengthSq() < 1e-12 || destinationDirection.lengthSq() < 1e-12) {
    throw new Error('A direção de uma das portas é inválida.');
  }
  sourceDirection.normalize();
  destinationDirection.normalize();
  const alignmentRotation = new THREE.Quaternion().setFromUnitVectors(destinationDirection, sourceDirection.negate());
  const resultQuaternion = alignmentRotation.multiply(destinationRotation);
  const resultEuler = new THREE.Euler().setFromQuaternion(resultQuaternion, 'XYZ');
  const destinationOffset = vector(destinationPort.position).multiply(targetScale).applyQuaternion(resultQuaternion);
  const resultPosition = sourcePoint.sub(destinationOffset);
  return {
    position: { x: resultPosition.x, y: resultPosition.y, z: resultPosition.z },
    rotation: { x: resultEuler.x, y: resultEuler.y, z: resultEuler.z },
  };
}
