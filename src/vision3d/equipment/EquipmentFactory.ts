import * as THREE from 'three';
import type { SceneObjectDocument } from '../scene/SceneDocument';

function material(color: string, metalness = 0.72, roughness = 0.34): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness });
}

function box(group: THREE.Group, color: string, size: [number, number, number], at: [number, number, number], name: string): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material(color));
  mesh.position.set(...at);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function cylinder(
  group: THREE.Group,
  color: string,
  radius: number,
  length: number,
  at: [number, number, number],
  axis: 'x' | 'y' | 'z',
  name: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 32), material(color));
  if (axis === 'x') {mesh.rotation.z = Math.PI / 2;}
  if (axis === 'z') {mesh.rotation.x = Math.PI / 2;}
  mesh.position.set(...at);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function buildMotor(group: THREE.Group, color: string): void {
  const dark = '#263542';
  box(group, dark, [0.5, 0.14, 0.58], [0, 0.07, 0], 'base');
  cylinder(group, color, 0.36, 0.9, [0, 0.51, 0], 'x', 'motor-housing');
  cylinder(group, '#263542', 0.39, 0.13, [0.49, 0.51, 0], 'x', 'fan-cover');
  cylinder(group, '#d0d8df', 0.09, 0.45, [0.77, 0.51, 0], 'x', 'shaft');
  const fins = new THREE.InstancedMesh(new THREE.BoxGeometry(0.035, 0.54, 0.035), material('#90a4b4'), 9);
  fins.name = 'cooling-fins';
  for (let index = 0; index < 9; index += 1) {
    fins.setMatrixAt(index, new THREE.Matrix4().makeTranslation(-0.2 + index * 0.05, 0.51, 0.39));
  }
  fins.instanceMatrix.needsUpdate = true;
  fins.castShadow = true;
  group.add(fins);
  box(group, '#d6a249', [0.35, 0.05, 0.28], [-0.05, 0.9, 0], 'terminal-box');
}

function buildCoil(group: THREE.Group, color: string): void {
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.66, 0.9, 48), material('#27333d'));
  core.rotation.x = Math.PI / 2;
  core.position.y = 1.05;
  core.name = 'coil-core';
  core.castShadow = true;
  group.add(core);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.31, 20, 56), material(color, 0.9, 0.22));
  ring.position.y = 1.05;
  ring.name = 'coil-winding';
  ring.castShadow = true;
  group.add(ring);
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 0.98, 0.08, 48), material('#8794a0'));
    plate.rotation.x = Math.PI / 2;
    plate.position.set(0, 1.05, side * 0.49);
    plate.name = 'coil-flange';
    group.add(plate);
  }
  cylinder(group, '#d2d8dc', 0.11, 1.25, [0, 1.05, 0], 'z', 'coil-spindle');
  box(group, '#384651', [0.28, 0.12, 1.8], [0, 0.12, 0], 'coil-stand');
}

function buildRoller(group: THREE.Group, color: string): void {
  cylinder(group, color, 0.28, 2.25, [0, 0.42, 0], 'z', 'roller-drum');
  cylinder(group, '#253540', 0.07, 2.5, [0, 0.42, 0], 'z', 'roller-shaft');
  for (const x of [-1, 1]) {box(group, '#435462', [0.12, 0.4, 0.13], [x, 0.19, 0], 'roller-bearing');}
}

function buildConveyor(group: THREE.Group, color: string): void {
  box(group, color, [7.2, 0.22, 2.4], [0, 0.54, 0], 'conveyor-frame');
  for (const x of [-3.25, 3.25]) {
    for (const z of [-0.85, 0.85]) {box(group, '#344551', [0.18, 0.95, 0.18], [x, 0, z], 'conveyor-leg');}
  }
  const rollers = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.15, 2.15, 24), material('#aeb9c0'), 13);
  rollers.name = 'conveyor-roller';
  rollers.userData.basePositions = [] as THREE.Vector3[];
  for (let i = 0; i < 13; i += 1) {
    const position = new THREE.Vector3(-3.2 + i * 0.53, 0.76, 0);
    rollers.userData.basePositions.push(position);
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
    rollers.setMatrixAt(i, new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(1, 1, 1)));
  }
  rollers.instanceMatrix.needsUpdate = true;
  rollers.castShadow = true;
  rollers.receiveShadow = true;
  group.add(rollers);
  for (const z of [-1.05, 1.05]) {box(group, '#263844', [7.2, 0.18, 0.12], [0, 0.77, z], 'conveyor-rail');}
}

function buildFurnace(group: THREE.Group, color: string): void {
  const shell = box(group, color, [2.7, 2.5, 3.4], [0, 1.35, 0], 'furnace-shell');
  shell.material = material(color, 0.45, 0.62);
  box(group, '#17232d', [2.35, 1.65, 0.08], [0, 1.25, 1.73], 'furnace-opening');
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 1.15), new THREE.MeshStandardMaterial({ color: '#ff742a', emissive: '#ff3d09', emissiveIntensity: 1.6 }));
  glow.position.set(0, 1.25, 1.68);
  glow.name = 'furnace-glow';
  group.add(glow);
  for (const x of [-0.9, 0.9]) {box(group, '#e6a14d', [0.1, 0.1, 0.12], [x, 2.45, 1.73], 'furnace-indicator');}
}

function buildSheet(group: THREE.Group, color: string): void {
  const sheet = box(group, color, [2.6, 0.035, 1.75], [0, 0.05, 0], 'steel-sheet');
  sheet.material = new THREE.MeshStandardMaterial({ color, metalness: 0.92, roughness: 0.2 });
  const reflections = new THREE.InstancedMesh(new THREE.BoxGeometry(0.01, 0.004, 1.72), material('#f2f5f7', 0.93, 0.17), 8);
  reflections.name = 'sheet-reflections';
  for (let i = 0; i < 8; i += 1) {
    reflections.setMatrixAt(i, new THREE.Matrix4().makeTranslation(-1.1 + i * 0.31, 0.072, 0));
  }
  reflections.instanceMatrix.needsUpdate = true;
  group.add(reflections);
}

export function createEquipmentMesh(document: SceneObjectDocument): THREE.Group {
  const group = new THREE.Group();
  group.name = document.name;
  group.userData.objectId = document.id;
  group.userData.animationBaseX = document.position.x;
  switch (document.type) {
    case 'motor': buildMotor(group, document.color); break;
    case 'coil': buildCoil(group, document.color); break;
    case 'roller': buildRoller(group, document.color); break;
    case 'conveyor': buildConveyor(group, document.color); break;
    case 'furnace': buildFurnace(group, document.color); break;
    case 'sheet': buildSheet(group, document.color); break;
  }
  group.position.set(document.position.x, document.position.y, document.position.z);
  group.rotation.set(document.rotation.x, document.rotation.y, document.rotation.z);
  group.scale.set(document.scale.x, document.scale.y, document.scale.z);
  group.visible = document.visible;
  return group;
}

export function updateEquipmentAnimation(group: THREE.Group, type: SceneObjectDocument['type'], delta: number, speed: number, temperature?: number): void {
  if (type === 'motor') {
    const shaft = group.getObjectByName('shaft');
    if (shaft) {shaft.rotation.x += delta * speed * 3;}
  }
  if (type === 'coil') {
    const winding = group.getObjectByName('coil-winding');
    if (winding) {winding.rotation.z += delta * speed;}
  }
  if (type === 'roller') {
    const drum = group.getObjectByName('roller-drum');
    if (drum) {drum.rotation.z += delta * speed * 2;}
  }
  if (type === 'conveyor') {
    const rollers = group.getObjectByName('conveyor-roller');
    if (rollers instanceof THREE.InstancedMesh) {
      const spinDelta = delta * speed * 2;
      if (spinDelta !== 0) {
        rollers.userData.spinAngle = Number(rollers.userData.spinAngle ?? 0) + spinDelta;
        const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, Number(rollers.userData.spinAngle), 0));
        const bases = rollers.userData.basePositions as THREE.Vector3[];
        bases.forEach((position, index) => rollers.setMatrixAt(index, new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(1, 1, 1))));
        rollers.instanceMatrix.needsUpdate = true;
      }
    }
  }
  if (type === 'sheet') {group.position.x = Number(group.userData.animationBaseX) + (speed === 0 ? 0 : Math.sin(performance.now() / 3500) * 0.45);}
  if (type === 'furnace' && temperature !== undefined && Number.isFinite(temperature)) {
    const glow = group.getObjectByName('furnace-glow');
    if (glow && glow instanceof THREE.Mesh && glow.material instanceof THREE.MeshStandardMaterial) {
      glow.material.emissiveIntensity = Math.min(2.8, Math.max(0.35, temperature / 420));
    }
  }
}

export function updateEquipmentAlarm(group: THREE.Group, alarm: boolean | undefined): void {
  if (Object.prototype.hasOwnProperty.call(group.userData, 'alarmState') && group.userData.alarmState === alarm) {return;}
  group.userData.alarmState = alarm;
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object.name === 'furnace-glow') {return;}
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((item) => {
      if (!(item instanceof THREE.MeshStandardMaterial)) {return;}
      if (item.userData.baseEmissive === undefined) {
        item.userData.baseEmissive = item.emissive.getHex();
        item.userData.baseEmissiveIntensity = item.emissiveIntensity;
      }
      item.emissive.set(alarm === true ? '#ab1e22' : alarm === false ? item.userData.baseEmissive as number : '#77705a');
      item.emissiveIntensity = alarm === true ? 0.38 : alarm === false ? Number(item.userData.baseEmissiveIntensity ?? 0) : 0.18;
    });
  });
}
