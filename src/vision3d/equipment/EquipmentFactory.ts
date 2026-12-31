import * as THREE from 'three';
import type { EquipmentType, SceneObjectDocument } from '../scene/SceneDocument';
import { EQUIPMENT_ANIMATION_SUBPARTS, EQUIPMENT_REGISTRY } from './EquipmentRegistry';
import { EQUIPMENT_MATERIALS } from './MaterialLibrary';
import { acquireSharedGeometry, acquireSharedMaterial, acquireSharedMaterialVariant, isolateMaterial, releaseSharedMaterial } from './SharedResourceCache';
import type { CustomModelDescription, CustomModelNode, ModelAnimation, ModelGeometry } from '../programming/CustomModel';

const motorColdColor = new THREE.Color('#416b8a');
const motorHotColor = new THREE.Color('#de5636');
const thermalColdColor = new THREE.Color('#268fbf');
const thermalHotColor = new THREE.Color('#e85434');
const exchangerColdColor = new THREE.Color('#9ba9ae');
const exchangerHotColor = new THREE.Color('#d96b35');
const conveyorEuler = new THREE.Euler(Math.PI / 2, 0, 0);
const conveyorQuaternion = new THREE.Quaternion();
const conveyorScale = new THREE.Vector3(1, 1, 1);
const conveyorPosition = new THREE.Vector3();
const conveyorMatrix = new THREE.Matrix4();

function geometry<T extends THREE.BufferGeometry>(type: string, parameters: unknown[], create: () => T): T {
  return acquireSharedGeometry(`${type}:${JSON.stringify(parameters)}`, create);
}

function boxGeometry(width: number, height: number, depth: number, widthSegments = 1, heightSegments = 1, depthSegments = 1): THREE.BoxGeometry {
  const parameters = [width, height, depth, widthSegments, heightSegments, depthSegments];
  return geometry('box', parameters, () => new THREE.BoxGeometry(width, height, depth, widthSegments, heightSegments, depthSegments));
}

function cylinderGeometry(radiusTop: number, radiusBottom: number, height: number, radialSegments = 32, heightSegments = 1, openEnded = false): THREE.CylinderGeometry {
  const parameters = [radiusTop, radiusBottom, height, radialSegments, heightSegments, openEnded];
  return geometry('cylinder', parameters, () => new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments, heightSegments, openEnded));
}

function sphereGeometry(radius: number, widthSegments = 32, heightSegments = 16, phiStart = 0, phiLength = Math.PI * 2, thetaStart = 0, thetaLength = Math.PI): THREE.SphereGeometry {
  const parameters = [radius, widthSegments, heightSegments, phiStart, phiLength, thetaStart, thetaLength];
  return geometry('sphere', parameters, () => new THREE.SphereGeometry(radius, widthSegments, heightSegments, phiStart, phiLength, thetaStart, thetaLength));
}

function torusGeometry(radius: number, tube: number, radialSegments = 16, tubularSegments = 100, arc = Math.PI * 2): THREE.TorusGeometry {
  const parameters = [radius, tube, radialSegments, tubularSegments, arc];
  return geometry('torus', parameters, () => new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments, arc));
}

function planeGeometry(width: number, height: number, widthSegments = 1, heightSegments = 1): THREE.PlaneGeometry {
  const parameters = [width, height, widthSegments, heightSegments];
  return geometry('plane', parameters, () => new THREE.PlaneGeometry(width, height, widthSegments, heightSegments));
}

function standardMaterial(options: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  const key = `standard:${JSON.stringify(options)}`;
  return acquireSharedMaterial(key, () => new THREE.MeshStandardMaterial(options)) as THREE.MeshStandardMaterial;
}

function material(color: string, metalness = 0.72, roughness = 0.34): THREE.MeshStandardMaterial {
  return standardMaterial({ color, metalness, roughness });
}

function replaceMaterial(mesh: THREE.Mesh, next: THREE.Material): void {
  const current = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  current.forEach((item) => { if (!releaseSharedMaterial(item)) {item.dispose();} });
  mesh.material = next;
}

function isolateMaterials(group: THREE.Group, shouldIsolate: (mesh: THREE.Mesh) => boolean = () => true): void {
  const clones = new Map<THREE.Material, THREE.Material>();
  group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !shouldIsolate(mesh)) {return;}
    const source = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const isolated = source.map((item) => {
      let clone = clones.get(item);
      if (!clone) {
        clone = isolateMaterial(item);
        clones.set(item, clone);
      } else {
        releaseSharedMaterial(item);
      }
      return clone;
    });
    mesh.material = Array.isArray(mesh.material) ? isolated : isolated[0];
  });
}

export function isolateEquipmentMaterials(group: THREE.Group): void {
  if (group.userData.materialsIsolated) {return;}
  isolateMaterials(group);
  group.userData.materialsIsolated = true;
}

function isolateDynamicMaterials(group: THREE.Group): void {
  isolateMaterials(group, (mesh) => mesh.name.includes('glow')
    || mesh.name === 'motor-housing'
    || mesh.name === 'tank-liquid'
    || mesh.name === 'exchanger-shell'
    || mesh.name.startsWith('signal-lamp-'));
}

export function getEquipmentPart<T extends THREE.Object3D = THREE.Object3D>(group: THREE.Group, name: string): T | undefined {
  const parts = group.userData.partsByName as Map<string, THREE.Object3D> | undefined;
  return (parts?.get(name) ?? group.getObjectByName(name)) as T | undefined;
}

function indexEquipmentParts(group: THREE.Group): void {
  const parts = new Map<string, THREE.Object3D>();
  group.traverse((object) => { if (object.name && !parts.has(object.name)) {parts.set(object.name, object);} });
  group.userData.partsByName = parts;
}

function indexAnimatableNativeSubparts(group: THREE.Group, type: SceneObjectDocument['type']): void {
  const definitions = EQUIPMENT_ANIMATION_SUBPARTS[type] ?? [];
  const byName = new Map<string, THREE.Object3D[]>();
  group.traverse((object) => {
    if (!object.name) {return;}
    const targets = byName.get(object.name) ?? [];
    targets.push(object);
    byName.set(object.name, targets);
  });
  definitions.forEach((definition) => {
    const object = byName.get(definition.objectName)?.[0];
    if (object) {object.userData.nativeAnimationPartId = definition.id; object.userData.nativeAnimationCapability = definition.capability;}
  });
}

function box(group: THREE.Group, color: string, size: [number, number, number], at: [number, number, number], name: string): THREE.Mesh {
  const mesh = new THREE.Mesh(boxGeometry(...size), material(color));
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
  const mesh = new THREE.Mesh(cylinderGeometry(radius, radius, length, 32), material(color));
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
  const fins = new THREE.InstancedMesh(boxGeometry(0.035, 0.54, 0.035), material('#90a4b4'), 9);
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
  const core = new THREE.Mesh(cylinderGeometry(0.66, 0.66, 0.9, 48), material('#27333d'));
  core.rotation.x = Math.PI / 2;
  core.position.y = 1.05;
  core.name = 'coil-core';
  core.castShadow = true;
  group.add(core);
  const ring = new THREE.Mesh(torusGeometry(0.62, 0.31, 20, 56), material(color, 0.9, 0.22));
  ring.position.y = 1.05;
  ring.name = 'coil-winding';
  ring.castShadow = true;
  group.add(ring);
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(cylinderGeometry(0.98, 0.98, 0.08, 48), material('#8794a0'));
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
  const rollers = new THREE.InstancedMesh(cylinderGeometry(0.15, 0.15, 2.15, 24), material('#aeb9c0'), 13);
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

function buildBeltConveyor(group: THREE.Group, color: string): void {
  box(group,'#344650',[7.2,0.22,2.25],[0,0.62,0],'belt-frame');
  box(group,color,[6.85,0.09,1.82],[0,0.78,0],'conveyor-belt');
  for(const x of [-3.4,3.4]) {
    cylinder(group,'#aebbc2',0.16,1.88,[x,0.78,0],'z','belt-drum');
    cylinder(group,'#394a53',0.06,2.15,[x,0.78,0],'z','belt-drum-shaft');
  }
  for(let x=-2.9;x<=2.91;x+=0.72) {
    cylinder(group,'#8799a2',0.07,1.95,[x,0.44,0],'z','belt-return-roller');
  }
  for(const x of [-3,3]) {
    for(const z of [-0.82,0.82]) {box(group,'#52636c',[0.15,0.9,0.15],[x,0.1,z],'belt-leg');}
  }
  for(const z of [-1,1]) {box(group,'#263842',[7.2,0.18,0.12],[0,0.98,z],'belt-rail');}
  const flow=new THREE.Group();flow.name='flow-indicators';
  for(let i=0;i<6;i+=1){const pellet=new THREE.Mesh(sphereGeometry(0.12,10,8),material('#d9a74d',0.5,0.5));pellet.position.set(-2.8+i*1.12,1.0,0);pellet.name='flow-bead';flow.add(pellet);}
  flow.visible=false;group.add(flow);
}

function buildFurnace(group: THREE.Group, color: string): void {
  const shell = box(group, color, [2.7, 2.5, 3.4], [0, 1.35, 0], 'furnace-shell');
  replaceMaterial(shell, material(color, 0.45, 0.62));
  box(group, '#17232d', [2.35, 1.65, 0.08], [0, 1.25, 1.73], 'furnace-opening');
  const glow = new THREE.Mesh(planeGeometry(1.85, 1.15), standardMaterial({ color: '#ff742a', emissive: '#ff3d09', emissiveIntensity: 1.6 }));
  glow.position.set(0, 1.25, 1.68);
  glow.name = 'furnace-glow';
  group.add(glow);
  for (const x of [-0.9, 0.9]) {box(group, '#e6a14d', [0.1, 0.1, 0.12], [x, 2.45, 1.73], 'furnace-indicator');}
}

function buildSheet(group: THREE.Group, color: string): void {
  const sheet = box(group, color, [2.6, 0.035, 1.75], [0, 0.05, 0], 'steel-sheet');
  replaceMaterial(sheet, standardMaterial({ color, metalness: 0.92, roughness: 0.2 }));
  const reflections = new THREE.InstancedMesh(boxGeometry(0.01, 0.004, 1.72), material('#f2f5f7', 0.93, 0.17), 8);
  reflections.name = 'sheet-reflections';
  for (let i = 0; i < 8; i += 1) {
    reflections.setMatrixAt(i, new THREE.Matrix4().makeTranslation(-1.1 + i * 0.31, 0.072, 0));
  }
  reflections.instanceMatrix.needsUpdate = true;
  group.add(reflections);
}

function buildPump(group: THREE.Group, color: string, vertical: boolean): void {
  box(group, '#344550', [1.8, 0.16, 0.85], [0, 0.08, 0], 'pump-base');
  const casing = new THREE.Mesh(sphereGeometry(0.58, 24, 16), material(color));
  casing.scale.set(1.15, 0.82, 0.9); casing.position.set(vertical ? 0 : 0.05, vertical ? 1.15 : 0.72, 0); casing.name = 'pump-volute'; casing.castShadow = true; group.add(casing);
  cylinder(group, '#bac5cb', 0.12, 0.68, [0, 0.9, 0], vertical ? 'y' : 'x', 'pump-shaft');
  cylinder(group, '#536875', 0.31, 0.48, [0, vertical ? 1.85 : 0.72, 0], vertical ? 'y' : 'x', 'pump-motor');
  cylinder(group, '#b8c4ca', 0.21, 0.12, [vertical ? 0 : 0.67, 0.72, 0], 'x', 'pump-inlet');
  cylinder(group, '#b8c4ca', 0.2, 0.65, [0, vertical ? 1.55 : 1.15, 0], 'y', 'pump-outlet');
  const gauge = new THREE.Mesh(cylinderGeometry(0.23,0.23,0.07,24),material('#e5e9e9',0.12,0.3));gauge.rotation.x=Math.PI/2;gauge.position.set(0.3,vertical?2.35:1.42,0.48);gauge.name='pressure-gauge';group.add(gauge);
  const needle = box(group,'#b34236',[0.025,0.16,0.025],[0.3,vertical?2.35:1.42,0.54],'pressure-needle');
  needle.rotation.z=-0.7;
  needle.visible=false;
  const flow = new THREE.Group();flow.name='flow-indicators';
  for(let i=0;i<4;i+=1){const bead=new THREE.Mesh(sphereGeometry(0.07,8,6),standardMaterial({color:'#50d1ee',emissive:'#34c6e6',emissiveIntensity:0.8}));bead.position.set(0,1.45+i*0.28,0);bead.name='flow-bead';flow.add(bead);}
  flow.visible=false;group.add(flow);
  for (const x of [-0.65, 0.65]) {cylinder(group, '#d3a047', 0.055, 0.1, [x, 0.2, 0.43], 'y', 'pump-anchor');}
}

function buildValve(group: THREE.Group, color: string, type: string): void {
  cylinder(group, color, 0.43, 0.75, [0, 0.48, 0], 'x', 'valve-body');
  cylinder(group, '#c1ccd1', 0.55, 0.09, [-0.43, 0.48, 0], 'x', 'valve-flange');
  cylinder(group, '#c1ccd1', 0.55, 0.09, [0.43, 0.48, 0], 'x', 'valve-flange');
  cylinder(group, '#455966', 0.1, 0.46, [0, 0.92, 0], 'y', 'valve-stem');
  if (type === 'butterflyValve') {
    const disk = new THREE.Mesh(cylinderGeometry(0.34, 0.34, 0.07, 32), material('#d7dde0'));
    disk.rotation.x = Math.PI / 2; disk.position.set(0, 0.48, 0); disk.name = 'valve-disc'; group.add(disk);
  } else if (type === 'ballValve') {
    const ball = new THREE.Mesh(sphereGeometry(0.29, 20, 14), material('#e1b45d'));
    ball.position.set(0, 0.48, 0); ball.name = 'valve-ball'; group.add(ball);
  } else {
    cylinder(group, '#dfb459', 0.34, 0.14, [0, 1.17, 0], 'y', 'valve-handwheel');
    box(group, '#e0bb64', [0.58, 0.12, 0.58], [0, 0.53, 0], 'valve-gate');
  }
}

function buildPipe(group: THREE.Group, color: string, type: string): void {
  const pipe = new THREE.Mesh(cylinderGeometry(0.29, 0.29, 2.8, 24, 1, true), standardMaterial({ color, metalness: 0.72, roughness: 0.31, side: THREE.DoubleSide }));
  pipe.rotation.z = Math.PI / 2; pipe.position.y = 0.42; pipe.name = 'pipe-body'; pipe.castShadow = true; group.add(pipe);
  if (type === 'elbow90') {
    const elbow = new THREE.Mesh(torusGeometry(0.7, 0.29, 16, 28, Math.PI / 2), material(color));
    elbow.rotation.x = Math.PI / 2; elbow.position.set(0.65, 1.1, 0); elbow.name = 'pipe-elbow'; group.add(elbow);
  }
  if (type === 'tee') {cylinder(group, color, 0.29, 1.15, [0, 0.92, 0], 'y', 'pipe-branch');}
  for (const x of [-1.25, 1.25]) {
    cylinder(group, '#c3cbd0', 0.42, 0.13, [x, 0.42, 0], 'x', 'pipe-flange');
    const bolts = new THREE.InstancedMesh(sphereGeometry(0.045, 8, 6), material('#424d53'), 8);
    bolts.name = 'pipe-bolts';
    for (let i=0; i<8; i+=1) {const a=i*Math.PI/4; bolts.setMatrixAt(i,new THREE.Matrix4().makeTranslation(x,0.42+Math.cos(a)*0.34,Math.sin(a)*0.34));}
    bolts.instanceMatrix.needsUpdate=true; group.add(bolts);
  }
  if (type === 'flange') {cylinder(group, '#c3cbd0', 0.58, 0.18, [0, 0.42, 0], 'x', 'pipe-central-flange');}
  const flow = new THREE.Group(); flow.name = 'flow-indicators';
  for (let i=0;i<5;i+=1) {const bead=new THREE.Mesh(sphereGeometry(0.075,10,8),standardMaterial({color:'#54d4ef',emissive:'#25bfe4',emissiveIntensity:0.8}));bead.position.set(-1.1+i*0.55,0.42,0);bead.name='flow-bead';flow.add(bead);}
  flow.visible=false; group.add(flow);
}

function buildTank(group: THREE.Group, color: string, type: string): void {
  if (type === 'rectangularReservoir') {
    box(group, color, [2.4, 1.9, 1.8], [0, 0.98, 0], 'tank-shell');
    const liquid = new THREE.Mesh(boxGeometry(2.12, 0.85, 1.55), standardMaterial({ color: '#3c9fbe', transparent: true, opacity: 0.62, roughness: 0.2 }));
    liquid.position.set(0, 0.5, 0); liquid.name = 'tank-liquid'; group.add(liquid);
    for (const x of [-0.95,0.95]) {box(group, '#d4dcdf', [0.08,1.75,0.08], [x,1,0.94], 'tank-post');}
  } else {
    const horizontal = type === 'horizontalTank';
    const body = new THREE.Mesh(cylinderGeometry(0.88,0.88,2.5,40,1,true),standardMaterial({color,metalness:0.62,roughness:0.3,side:THREE.DoubleSide}));
    body.rotation.z = horizontal ? Math.PI/2 : 0; body.position.set(0,horizontal?1:1.25,0); body.name='tank-shell'; body.castShadow=true; group.add(body);
    const capGeom = sphereGeometry(0.88,32,16,0,Math.PI*2,0,Math.PI/2);
    const top = new THREE.Mesh(capGeom,material(color)); top.position.y=2.5; top.name='tank-roof'; group.add(top);
    cylinder(group,'#667982',0.12,0.35,[0,0.16,0],'y','tank-drain');
    const liquid = new THREE.Mesh(cylinderGeometry(0.81,0.81,0.6,32),standardMaterial({color:'#328ba8',transparent:true,opacity:0.64,roughness:0.18}));
    liquid.position.y=0.45; liquid.name='tank-liquid'; group.add(liquid);
    for (const x of [-0.55,0.55]) {box(group,'#445761',[0.13,0.7,0.13],[x,0.35,0.75],'tank-leg');}
  }
}

function buildFan(group: THREE.Group, color: string, tower: boolean): void {
  if (tower) {
    for (const x of [-1.1,1.1]) {box(group,color,[0.15,3.2,0.15],[x,1.6,0],'tower-leg');}
    for (let y=0.5;y<2.9;y+=0.5) {box(group,'#78969a',[2.3,0.07,1.3],[0,y,0],'tower-louver');}
    box(group,'#3b6976',[2.5,0.25,1.5],[0,0.1,0],'tower-basin');
    cylinder(group,'#3d555e',0.76,0.16,[0,3.24,0],'y','tower-fan-ring');
    const fan = new THREE.Group(); fan.name='fan-blades'; fan.position.y=3.35;
    cylinder(fan,'#d0d9dd',0.16,0.2,[0,0,0],'y','tower-fan-hub');
    for(let i=0;i<5;i+=1){const blade=box(fan,color,[1.1,0.08,0.22],[0.48,0,0],'tower-fan-blade');blade.rotation.y=i*Math.PI*2/5;}
    group.add(fan);
  } else {
    cylinder(group,'#384e5a',1.05,0.35,[0,1.1,0],'z','fan-housing');
    const blades=new THREE.Group(); blades.name='fan-blades'; blades.position.y=1.1;
    cylinder(blades,'#d3dce1',0.13,0.2,[0,0,0],'z','fan-hub');
    for(let i=0;i<5;i+=1){const blade=box(blades,color,[0.16,0.77,0.08],[0,0.45,0],'fan-blade'); blade.rotation.z=i*Math.PI*2/5;}
    group.add(blades);
    for(let i=0;i<12;i+=1){const a=i*Math.PI/6;box(group,'#b3c0c6',[0.04,1.85,0.04],[Math.cos(a)*0.91,1.1+Math.sin(a)*0.91,0],'fan-guard');}
  }
}

function buildHeatExchanger(group: THREE.Group, color: string): void {
  cylinder(group,color,0.78,2.4,[0,1.15,0],'x','exchanger-shell');
  for(const x of [-1.28,1.28]) {cylinder(group,'#c5ced3',0.81,0.12,[x,1.15,0],'x','exchanger-head');}
  for(const y of [0.35,0.68,1,1.32,1.65,1.98]) {cylinder(group,'#d6a75d',0.055,2.0,[0,y,0],'x','exchanger-tube');}
  for(const x of [-0.65,0.65]) {box(group,'#4e626c',[0.17,0.48,0.17],[x,0.24,0],'exchanger-saddle');}
  for(const x of [-0.85,0.85]) {cylinder(group,'#d9e0e3',0.16,0.55,[x,1.72,0],'y','exchanger-nozzle');}
}

function buildCylinder(group: THREE.Group, color: string): void {
  cylinder(group,'#384b57',0.52,2.2,[0,0.55,0],'x','cylinder-barrel');
  cylinder(group,'#aab9c2',0.4,0.17,[-1.1,0.55,0],'x','cylinder-cap');
  const rod=cylinder(group,'#d2d9dd',0.16,1.3,[0.15,0.55,0],'x','piston-rod');
  rod.userData.basePosition=rod.position.x;
  cylinder(group,'#6b7b84',0.3,0.14,[1.1,0.55,0],'x','cylinder-gland');
  for(const x of [-1.05,1.05]) {const lug=new THREE.Mesh(torusGeometry(0.28,0.08,8,20),material('#657783')); lug.position.set(x,0.55,0); lug.name='cylinder-eye'; group.add(lug);}
}

function buildCrane(group: THREE.Group, hoistOnly: boolean): void {
  if (!hoistOnly) {
    box(group,'#d7a544',[7,0.32,0.48],[0,2.8,0],'crane-bridge');
    for(const z of [-2.7,2.7]) {box(group,'#b98432',[0.38,0.28,6],[0,2.55,z],'crane-end-carriage');}
  }
  else {box(group,'#5d6e76',[2.8,0.22,0.45],[0,3.02,0],'hoist-support');}
  const trolley=new THREE.Group(); trolley.name='crane-trolley';
  box(trolley,'#344751',[1.1,0.3,0.9],[0,2.55,0],'crane-trolley-body');
  box(trolley,'#c8973f',[0.14,0.12,0.14],[-0.4,2.75,-0.3],'crane-wheel');
  const cables=new THREE.Group(); cables.name='crane-cables';
  for(const x of [-0.24,0.24]) {cylinder(cables,'#303c42',0.025,1.35,[x,1.78,0],'y','crane-cable');}
  const hook=new THREE.Mesh(torusGeometry(0.28,0.07,10,20,Math.PI*1.65),material('#e4ab45')); hook.position.set(0,1.06,0); hook.rotation.z=-Math.PI/2; hook.name='crane-hook'; cables.add(hook);
  const load=box(cables,'#9aa6ad',[0.9,0.45,1.0],[0,0.45,0],'crane-load');load.visible=false;
  trolley.add(cables); group.add(trolley);
}

function buildSignalTower(group: THREE.Group, color: string): void {
  cylinder(group,'#53636b',0.12,0.5,[0,0.25,0],'y','signal-base');
  const colors=['#36ad68','#e1b73f','#df5549'];
  colors.forEach((lamp,i)=>{const lens=new THREE.Mesh(sphereGeometry(0.23,16,12),standardMaterial({color:lamp,emissive:lamp,emissiveIntensity:0.08,transparent:true,opacity:0.72}));lens.position.y=0.62+i*0.48;lens.name=`signal-lamp-${i}`;group.add(lens);});
  cylinder(group,color,0.28,0.08,[0,1.82,0],'y','signal-cap');
}

function buildFourHighMill(group: THREE.Group, color: string): void {
  for (const z of [-0.72, 0.72]) {
    for (const y of [0.72, 1.85]) {
      cylinder(group, y < 1 ? color : '#647682', y < 1 ? 0.34 : 0.46, 2.25, [0, y, z], 'z', y < 1 ? 'mill-work-roll' : 'mill-backup-roll');
      for (const x of [-1.22, 1.22]) {box(group,'#3f515c',[0.22,0.22,0.22],[x,y,z],'mill-bearing');}
    }
  }
  for (const x of [-1.42,1.42]) {box(group,'#52646e',[0.22,2.75,0.38],[x,1.34,0],'mill-housing');}
  box(group,'#384a54',[3.3,0.24,2.4],[0,0.12,0],'mill-base');
}

export function updateEquipmentParameters(group: THREE.Group, document: SceneObjectDocument): void {
  if (document.customModel) {
    group.userData.animationBaseY = document.position.y;
    group.scale.set(document.scale.x, document.scale.y, document.scale.z);
    return;
  }
  group.userData.animationBaseY = document.position.y;
  const parameters = document.parameters ?? {};
  Object.entries(parameters).forEach(([key, value]) => {
    if (typeof value === 'number' && Number.isFinite(value)) {group.userData[key] = value;}
  });
  const liquid = getEquipmentPart(group, 'tank-liquid');
  if (liquid && typeof group.userData.liquidLevel !== 'number' && typeof group.userData.materialLevel !== 'number') {liquid.visible = false;}
  const definition = EQUIPMENT_REGISTRY.get(document.type);
  const defaultFor = (id: string) => definition?.properties.find((property) => property.id === id)?.defaultValue;
  const ratio = (id: string) => {
    const configured = parameters[id];
    const baseline = defaultFor(id);
    return typeof configured === 'number' && baseline && baseline > 0 ? Math.max(0.1, Math.min(5, configured / baseline)) : 1;
  };
  let x = ratio('length');
  if (document.type === 'bridgeCrane') {x = ratio('span');}
  let y = ratio('height');
  let z = ratio('width');
  if (['coil','uncoiler','recoiler'].includes(document.type)) {
    const diameter = ratio('diameter');
    x *= diameter; y *= diameter; z *= ratio('width');
  } else if (['verticalTank','horizontalTank','silo'].includes(document.type)) {
    const diameter = ratio('diameter');
    if (document.type === 'horizontalTank') {y *= diameter; z *= diameter;}
    else {x *= diameter; z *= diameter;}
  }
  group.scale.set(document.scale.x * x, document.scale.y * y, document.scale.z * z);
  const preset = EQUIPMENT_MATERIALS.find((item) => item.id === document.materialPreset) ?? EQUIPMENT_MATERIALS[0];
  if (group.userData.materialPreset !== preset.id) {
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || mesh.name.startsWith('connection-port:')) {return;}
      const source = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const variants = source.map((item) => acquireSharedMaterialVariant(item, preset.id, (variant) => {
        if (variant instanceof THREE.MeshStandardMaterial) {
          variant.metalness = preset.metalness;
          variant.roughness = preset.roughness;
        }
      }));
      source.forEach((item) => { if (!releaseSharedMaterial(item)) {item.dispose();} });
      mesh.material = Array.isArray(mesh.material) ? variants : variants[0];
    });
    group.userData.materialPreset = preset.id;
    group.userData.materialsIsolated = false;
  }
  isolateDynamicMaterials(group);
}

function createCustomGeometry(input: ModelGeometry): THREE.BufferGeometry {
  const key = `custom-model:${JSON.stringify(input)}`;
  return acquireSharedGeometry(key, () => {
    const segments = input.segments ?? 16;
    const radial = input.radialSegments ?? 16;
    switch (input.kind) {
      case 'box': return new THREE.BoxGeometry(input.width!, input.height!, input.depth!);
      case 'plane': return new THREE.PlaneGeometry(input.width!, input.height!, segments, segments);
      case 'cylinder': return new THREE.CylinderGeometry(input.radiusTop!, input.radiusBottom!, input.height!, radial, 1);
      case 'cone': return new THREE.ConeGeometry(input.radius!, input.height!, radial);
      case 'sphere': return new THREE.SphereGeometry(input.radius!, radial, segments);
      case 'hemisphere': return new THREE.SphereGeometry(input.radius!, radial, segments, 0, Math.PI * 2, 0, Math.PI / 2);
      case 'torus': return new THREE.TorusGeometry(input.radius!, input.tube!, radial, segments);
      case 'ring': return new THREE.RingGeometry(Math.max(0.001, input.radius! - input.tube!), input.radius!, radial, segments);
      case 'capsule': return new THREE.CapsuleGeometry(input.radius!, input.height!, Math.max(2, Math.floor(segments / 2)), radial);
      case 'circle': return new THREE.CircleGeometry(input.radius!, segments);
      case 'tube': {
        const points = input.points!.map(({ x, y, z }) => new THREE.Vector3(x, y, z));
        const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
        return new THREE.TubeGeometry(curve, Math.max(8, (points.length - 1) * segments), input.radius!, radial, false);
      }
      case 'polygon': {
        const points = input.points!;
        const shape = new THREE.Shape(); shape.moveTo(points[0].x, points[0].y);
        points.slice(1).forEach((point) => shape.lineTo(point.x, point.y)); shape.closePath();
        return new THREE.ShapeGeometry(shape, segments);
      }
      case 'extrude': {
        const points = input.points!;
        const shape = new THREE.Shape(); shape.moveTo(points[0].x, points[0].y);
        points.slice(1).forEach((point) => shape.lineTo(point.x, point.y)); shape.closePath();
        return new THREE.ExtrudeGeometry(shape, { depth: input.depth!, bevelEnabled: false, curveSegments: segments });
      }
      case 'revolve': {
        const profile = input.points!.map(({ x, y }) => new THREE.Vector2(x, y));
        return new THREE.LatheGeometry(profile, radial);
      }
      case 'line': {
        const geometry = new THREE.BufferGeometry();
        geometry.setFromPoints(input.points!.map(({ x, y, z }) => new THREE.Vector3(x, y, z)));
        return geometry;
      }
    }
  });
}

function createCustomModelChild(node: CustomModelNode): THREE.Object3D {
  const content: THREE.Object3D = node.kind === 'group'
    ? new THREE.Group()
    : (() => {
      const material = node.material!;
      const geometry = createCustomGeometry(node.geometry!);
      if (node.geometry!.kind === 'line') {
        return new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: material.color, transparent: material.opacity < 1, opacity: material.opacity }));
      }
      const options: THREE.MeshStandardMaterialParameters = {
        color: material.color, metalness: material.metalness, roughness: material.roughness,
        transparent: material.opacity < 1, opacity: material.opacity, depthWrite: material.opacity === 1,
        ...(material.emissive ? { emissive: material.emissive, emissiveIntensity: material.emissiveIntensity ?? 1 } : {}),
      };
      const cachedMaterial = standardMaterial(options);
      return new THREE.Mesh(geometry, cachedMaterial);
    })();
  content.name = `${node.name} · conteúdo`;
  content.userData.customNodeId = node.id;
  content.userData.customNodeContainerChild = true;
  if (content instanceof THREE.Mesh || content instanceof THREE.Line) {content.castShadow = true; content.receiveShadow = true;}
  const pivot = node.pivot ?? { x: 0, y: 0, z: 0 };
  content.position.set(-pivot.x, -pivot.y, -pivot.z);
  const object = new THREE.Group();
  object.name = node.name;
  object.userData.customNodeId = node.id;
  object.userData.customNodeContainer = content;
  object.position.set(node.position.x + pivot.x, node.position.y + pivot.y, node.position.z + pivot.z);
  object.rotation.set(node.rotation.x, node.rotation.y, node.rotation.z);
  object.scale.set(node.scale.x, node.scale.y, node.scale.z);
  object.visible = node.visible;
  object.add(content);
  if (node.animation) {
    object.userData.modelAnimation = { ...node.animation, elapsedMs: 0 } as ModelAnimation & { elapsedMs: number };
    object[node.animation.property][node.animation.axis] = node.animation.from;
  }
  return object;
}

export function updateCustomModelAnimations(root: THREE.Object3D, deltaSeconds: number): void {
  root.traverse((object) => {
    const animation = object.userData.modelAnimation as (ModelAnimation & { elapsedMs: number }) | undefined;
    if (!animation) {return;}
    animation.elapsedMs += Math.max(0, deltaSeconds) * 1000;
    if (animation.repeat === 'loop' && animation.elapsedMs >= animation.durationMs) {animation.elapsedMs %= animation.durationMs;}
    if (animation.repeat === 'yoyo' && animation.elapsedMs >= animation.durationMs * 2) {animation.elapsedMs %= animation.durationMs * 2;}
    const cycles = animation.elapsedMs / animation.durationMs;
    const cycle = Math.floor(cycles);
    let progress = cycles - cycle;
    if (animation.repeat === 'none') {progress = Math.min(1, cycles);}
    if (animation.repeat === 'yoyo' && cycle % 2 === 1) {progress = 1 - progress;}
    const value = animation.from + (animation.to - animation.from) * progress;
    object[animation.property][animation.axis] = value;
  });
}

export function createCustomModelGroup(description: CustomModelDescription): THREE.Group {
  const root = new THREE.Group();
  root.name = description.name;
  const groups = new Map<string, THREE.Object3D>([['root', root]]);
  description.nodes.forEach((node) => {
    const object = createCustomModelChild(node);
    const parent = groups.get(node.parentId)!;
    ((parent.userData.customNodeContainer as THREE.Object3D | undefined) ?? parent).add(object);
    groups.set(node.id, object);
    if (object instanceof THREE.Mesh || object instanceof THREE.Line) {object.castShadow = true; object.receiveShadow = true;}
  });
  description.ports?.forEach((port) => {
    const target = groups.get(port.nodeId);
    if (!target) {return;}
    const marker = new THREE.Mesh(sphereGeometry(0.12, 12, 8), standardMaterial({ color: '#f2b544', emissive: '#a66c17', emissiveIntensity: 0.35 }));
    marker.position.set(port.position.x, port.position.y, port.position.z);
    marker.name = `connection-port:${port.id}`;
    marker.userData.connectionPort = { id: port.id, label: port.name, kind: port.kind, diameter: port.diameter };
    ((target.userData.customNodeContainer as THREE.Object3D | undefined) ?? target).add(marker);
  });
  root.userData.customModelV1 = true;
  return root;
}

export function createEquipmentMesh(document: SceneObjectDocument): THREE.Group {
  const group = new THREE.Group();
  group.name = document.name;
  group.userData.objectId = document.id;
  group.userData.animationBaseX = document.position.x;
  const definition = EQUIPMENT_REGISTRY.get(document.type);
  if (document.customModel) {
    group.add(createCustomModelGroup(document.customModel));
    group.userData.customModelV1 = true;
  } else {
    switch (definition?.geometry) {
    case 'motor': buildMotor(group, document.color); break;
    case 'coil': buildCoil(group, document.color); break;
    case 'roller': document.type === 'fourHighMill' ? buildFourHighMill(group, document.color) : buildRoller(group, document.color); break;
    case 'conveyor': document.type === 'beltConveyor' ? buildBeltConveyor(group, document.color) : buildConveyor(group, document.color); break;
    case 'furnace': buildFurnace(group, document.color); break;
    case 'sheet': buildSheet(group, document.color); break;
    case 'pump': buildPump(group, document.color, document.type === 'verticalPump'); break;
    case 'valve': buildValve(group, document.color, document.type); break;
    case 'pipe': buildPipe(group, document.color, document.type); break;
    case 'tank': buildTank(group, document.color, document.type); break;
    case 'fan': buildFan(group, document.color, document.type === 'coolingTower'); break;
    case 'heat-exchanger': buildHeatExchanger(group, document.color); break;
    case 'cylinder': buildCylinder(group, document.color); break;
    case 'crane': buildCrane(group, document.type === 'hoist'); break;
    case 'signal-tower': buildSignalTower(group, document.color); break;
    }
  }
  if (!document.customModel) {definition?.ports?.forEach((port) => {
    const marker = new THREE.Mesh(sphereGeometry(0.12, 12, 8), standardMaterial({ color: '#f2b544', emissive: '#a66c17', emissiveIntensity: 0.35 }));
    marker.position.set(...port.position); marker.name = `connection-port:${port.id}`;
    marker.userData.connectionPort = { ...port };
    group.add(marker);
  });}
  group.position.set(document.position.x, document.position.y, document.position.z);
  group.rotation.set(document.rotation.x, document.rotation.y, document.rotation.z);
  indexEquipmentParts(group);
  if (!document.customModel) {indexAnimatableNativeSubparts(group, document.type);}
  updateEquipmentParameters(group, document);
  if (!document.customModel) {isolateDynamicMaterials(group);}
  group.visible = document.visible;
  return group;
}

export function updateEquipmentAnimation(group: THREE.Group, type: EquipmentType, delta: number, speed: number, temperature?: number): void {
  if (group.userData.customModelV1) {updateCustomModelAnimations(group, delta); return;}
  if (type === 'motor') {
    const shaft = getEquipmentPart(group, 'shaft');
    if (shaft) {shaft.rotation.x += delta * speed * 3;}
  }
  if (type === 'coil') {
    const winding = getEquipmentPart(group, 'coil-winding');
    if (winding) {winding.rotation.z += delta * speed;}
  }
  if (type === 'roller') {
    const drum = getEquipmentPart(group, 'roller-drum');
    if (drum) {drum.rotation.z += delta * speed * 2;}
  }
  if (type === 'conveyor') {
    const rollers = getEquipmentPart(group, 'conveyor-roller');
    if (rollers instanceof THREE.InstancedMesh) {
      const spinDelta = delta * speed * 2;
      if (spinDelta !== 0) {
        rollers.userData.spinAngle = Number(rollers.userData.spinAngle ?? 0) + spinDelta;
        conveyorEuler.y = Number(rollers.userData.spinAngle);
        conveyorQuaternion.setFromEuler(conveyorEuler);
        const bases = rollers.userData.basePositions as THREE.Vector3[];
        bases.forEach((position, index) => {
          conveyorPosition.copy(position);
          rollers.setMatrixAt(index, conveyorMatrix.compose(conveyorPosition, conveyorQuaternion, conveyorScale));
        });
        rollers.instanceMatrix.needsUpdate = true;
      }
    }
  }
  if (type === 'beltConveyor') {
    const drum = getEquipmentPart(group, 'belt-drum');
    if (drum) {drum.rotation.z += delta * speed;}
  }
  if (type === 'sheet') {group.position.x = Number(group.userData.animationBaseX) + (speed === 0 ? 0 : Math.sin(performance.now() / 3500) * 0.45);}
  if (type === 'furnace' && temperature !== undefined && Number.isFinite(temperature)) {
    const glow = getEquipmentPart(group, 'furnace-glow');
    if (glow && glow instanceof THREE.Mesh && glow.material instanceof THREE.MeshStandardMaterial) {
      glow.material.emissiveIntensity = Math.min(2.8, Math.max(0.35, temperature / 420));
    }
  }
  const definition = EQUIPMENT_REGISTRY.get(type);
  if (['centrifugalPump','verticalPump','butterflyValve','ballValve','industrialFan','coolingTower','fourHighMill','uncoiler','recoiler'].includes(type)) {
    const rotating = getEquipmentPart(group, type === 'industrialFan' || type === 'coolingTower' ? 'fan-blades' : type === 'centrifugalPump' || type === 'verticalPump' ? 'pump-shaft' : type === 'butterflyValve' ? 'valve-disc' : type === 'ballValve' ? 'valve-ball' : type === 'uncoiler' || type === 'recoiler' ? 'coil-winding' : type === 'fourHighMill' ? 'mill-work-roll' : type === 'coil' ? 'coil-winding' : type === 'roller' ? 'roller-drum' : 'shaft');
    if (rotating) {
      const axis = type === 'centrifugalPump' ? 'x' : type === 'verticalPump' || type === 'coolingTower' ? 'y' : 'z';
      rotating.rotation[axis] += delta * speed;
    }
    if (type === 'fourHighMill') {group.children.filter((child) => child.name === 'mill-backup-roll').forEach((child) => {child.rotation.y += delta * speed * 0.65;});}
  }
  if (definition?.animations.includes('linear')) {
    const baseX = Number(group.userData.animationBaseX ?? group.position.x);
    const trolley = getEquipmentPart(group, 'crane-trolley');
    if (trolley && type === 'bridgeCrane') {trolley.position.x = Math.max(-3, Math.min(3, Number(group.userData.bridgePosition ?? group.userData.travel ?? 0))); trolley.position.z = Math.max(-2.5, Math.min(2.5, Number(group.userData.trolleyPosition ?? group.userData.trolley ?? 0)));}
    const cables = getEquipmentPart(group, 'crane-cables');
    if (cables && (type === 'bridgeCrane' || type === 'hoist')) {cables.position.y = -Math.max(0, Math.min(1.5, Number(group.userData.hookHeight ?? 0)));}
    if (type === 'hydraulicCylinder') {
      const rod = getEquipmentPart(group, 'piston-rod');
      if (rod) {rod.position.x = Number(rod.userData.basePosition ?? 0) + Math.max(0, Math.min(Number(group.userData.stroke ?? 1.4), Number(group.userData.pistonExtension ?? 0)));}
    }
    if (type === 'sheet') {group.position.x = baseX + (speed === 0 ? 0 : Math.sin(performance.now() / 3500) * 0.45);}
  }
  if (type === 'motor') {
    const vibration = Math.max(0,Math.min(100,Number(group.userData.vibration ?? 0)));
    group.userData.vibrationPhase = Number(group.userData.vibrationPhase ?? 0) + delta * 40;
    group.position.y = Number(group.userData.animationBaseY ?? group.position.y) + Math.sin(Number(group.userData.vibrationPhase)) * vibration * 0.0005;
    const housing = getEquipmentPart<THREE.Mesh>(group, 'motor-housing');
    if (housing?.material instanceof THREE.MeshStandardMaterial && typeof temperature === 'number' && group.userData.lastAnimationTemperature !== temperature) {
      const heat = Math.max(0,Math.min(1,(temperature-30)/900));
      housing.material.color.lerpColors(motorColdColor, motorHotColor, heat);
      housing.material.emissive.set('#8e2e1e'); housing.material.emissiveIntensity=heat*0.5;
    }
  }
  if (type === 'bridgeCrane' || type === 'hoist') {
    const load = getEquipmentPart(group, 'crane-load');
    if (load) {load.visible = typeof group.userData.loadWeight === 'number' && group.userData.loadWeight > 0;}
  }
  if (definition?.animations.includes('level')) {
    const liquid = getEquipmentPart(group, 'tank-liquid');
    const level = group.userData.liquidLevel ?? group.userData.materialLevel;
    if (liquid && typeof level === 'number' && Number.isFinite(level)) {
      liquid.visible = true;
      const percent = Math.max(0, Math.min(100, level)) / 100;
      liquid.scale.y = percent;
      liquid.position.y = type === 'horizontalTank' ? 0.2 + percent * 0.5 : 0.15 + percent * (type === 'rectangularReservoir' ? 1.25 : 1.2);
    }
  }
  if (definition?.animations.includes('flow')) {
    const flow = getEquipmentPart(group, 'flow-indicators');
    const visible = group.userData.flowVisible === true || (typeof group.userData.flowRate === 'number' && Math.abs(group.userData.flowRate) > 0);
    if (flow) {
      flow.visible = visible;
      const flowSpeed = Math.max(0, Math.min(20, Math.abs(Number(group.userData.flowSpeed ?? speed))));
      flow.userData.phase = Number(flow.userData.phase ?? 0) + delta * flowSpeed * 1.5;
      flow.children.forEach((bead) => {
        const halfLength = type === 'beltConveyor' ? 2.8 : 1.1;
        const phase = Number(flow.userData.phase) % (2 * halfLength);
        if (type === 'centrifugalPump' || type === 'verticalPump') {bead.position.y = 1.2 + phase / (2 * halfLength) * 0.9;}
        else {bead.position.x = Number(group.userData.flowDirection ?? 1) < 0 ? halfLength - phase : -halfLength + phase;}
      });
    }
  }
  const pressureNeedle = getEquipmentPart(group, 'pressure-needle');
  if (pressureNeedle) {
    const available = typeof group.userData.pressure === 'number' && Number.isFinite(group.userData.pressure);
    pressureNeedle.visible = available;
    if (available) {pressureNeedle.rotation.z = -1.1 + Math.max(0,Math.min(10,Number(group.userData.pressure)))/10*2.2;}
  }
  if (definition?.animations.includes('valve')) {
    const openness = Math.max(0, Math.min(100, Number(group.userData.valveOpening ?? 0))) / 100;
    const disc = getEquipmentPart(group, type === 'butterflyValve' ? 'valve-disc' : type === 'ballValve' ? 'valve-ball' : 'valve-handwheel');
    if (disc) {disc.rotation.x = Math.PI / 2 * (1 - openness);}
    const gate = getEquipmentPart(group, 'valve-gate');
    if (gate) {gate.position.y = 0.18 + openness * 0.72;}
  }
  if (definition?.animations.includes('temperature') && temperature !== undefined && group.userData.lastAnimationTemperature !== temperature) {
    const normalized = Math.max(0, Math.min(1, (temperature + 100) / 1200));
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) {return;}
      (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((mat) => {
        if (mat instanceof THREE.MeshStandardMaterial && object.name.includes('glow')) {mat.emissiveIntensity = 0.3 + normalized * 2;}
        if (mat instanceof THREE.MeshStandardMaterial && object.name === 'tank-liquid') {mat.color.lerpColors(thermalColdColor, thermalHotColor, normalized);}
        if (mat instanceof THREE.MeshStandardMaterial && object.name === 'exchanger-shell') {
          mat.color.lerpColors(exchangerColdColor, exchangerHotColor, normalized);
          mat.emissive.set('#9b3518');mat.emissiveIntensity=normalized*0.22;
        }
      });
    });
  }
  if (temperature !== undefined) {group.userData.lastAnimationTemperature = temperature;}
}

export function updateEquipmentAlarm(group: THREE.Group, alarm: boolean | undefined): void {
  if (Object.prototype.hasOwnProperty.call(group.userData, 'alarmState') && group.userData.alarmState === alarm) {return;}
  if (alarm === undefined) {return;}
  isolateEquipmentMaterials(group);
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
