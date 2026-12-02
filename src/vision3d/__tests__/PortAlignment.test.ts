import { calculatePortAlignment } from '../equipment/PortAlignment';
import { createSceneObject } from '../scene/SceneDocument';
import { EQUIPMENT_REGISTRY, type EquipmentPort } from '../equipment/EquipmentRegistry';

const port = (type: 'centrifugalPump' | 'straightPipe', id: string) => EQUIPMENT_REGISTRY.get(type)!.ports!.find((item) => item.id === id)!;

describe('calculatePortAlignment', () => {
  it('alinha portas opostas e deixa os documentos de entrada intactos', () => {
    const source = createSceneObject('centrifugalPump', 1);
    const destination = createSceneObject('straightPipe', 2);
    destination.position = { x: 7, y: 3, z: 1 };
    const before = JSON.stringify(destination);
    const result = calculatePortAlignment(source, port('centrifugalPump', 'outlet'), destination, port('straightPipe', 'inlet'));
    const worldPoint = (object: typeof destination, p: EquipmentPort, transform: { position: typeof destination.position; rotation: typeof destination.rotation }) => {
      const THREE = require('three') as typeof import('three');
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(transform.rotation.x, transform.rotation.y, transform.rotation.z));
      return new THREE.Vector3(p.position[0] * object.scale.x, p.position[1] * object.scale.y, p.position[2] * object.scale.z).applyQuaternion(q).add(new THREE.Vector3(transform.position.x, transform.position.y, transform.position.z));
    };
    const sourcePoint = worldPoint(source, port('centrifugalPump', 'outlet'), source);
    const destinationPoint = worldPoint(destination, port('straightPipe', 'inlet'), result);
    expect(destinationPoint.distanceTo(sourcePoint)).toBeLessThan(1e-8);
    expect(JSON.stringify(destination)).toBe(before);
  });

  it('considera rotação e escala não uniforme do equipamento móvel', () => {
    const source = createSceneObject('centrifugalPump', 1);
    source.rotation = { x: 0.3, y: -0.4, z: 0.7 };
    source.scale = { x: 2, y: 0.5, z: 1.5 };
    const destination = createSceneObject('straightPipe', 2);
    destination.rotation = { x: -0.2, y: 0.6, z: -0.4 };
    destination.scale = { x: 0.7, y: 2, z: 1.3 };
    const result = calculatePortAlignment(source, port('centrifugalPump', 'outlet'), destination, port('straightPipe', 'inlet'));
    const THREE = require('three') as typeof import('three');
    const getPointAndDirection = (object: typeof source, p: ReturnType<typeof port>, transform: {position: typeof source.position; rotation: typeof source.rotation}) => {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(transform.rotation.x, transform.rotation.y, transform.rotation.z));
      const pos = new THREE.Vector3(object.scale.x * p.position[0], object.scale.y * p.position[1], object.scale.z * p.position[2]).applyQuaternion(q).add(new THREE.Vector3(transform.position.x, transform.position.y, transform.position.z));
      const dir = new THREE.Vector3(object.scale.x * p.direction[0], object.scale.y * p.direction[1], object.scale.z * p.direction[2]).applyQuaternion(q).normalize();
      return { pos, dir };
    };
    const sourceWorld = getPointAndDirection(source, port('centrifugalPump', 'outlet'), source);
    const targetWorld = getPointAndDirection(destination, port('straightPipe', 'inlet'), result);
    expect(targetWorld.pos.distanceTo(sourceWorld.pos)).toBeLessThan(1e-8);
    expect(targetWorld.dir.dot(sourceWorld.dir)).toBeCloseTo(-1, 8);
  });

  it('rejeita autoalinhamento e escala nula', () => {
    const object = createSceneObject('centrifugalPump', 1);
    expect(() => calculatePortAlignment(object, port('centrifugalPump', 'outlet'), object, port('straightPipe', 'inlet'))).toThrow(/diferentes/);
    const destination = createSceneObject('straightPipe', 2);
    destination.scale.x = 0;
    expect(() => calculatePortAlignment(object, port('centrifugalPump', 'outlet'), destination, port('straightPipe', 'inlet'))).toThrow(/escala inválida/);
  });
});
