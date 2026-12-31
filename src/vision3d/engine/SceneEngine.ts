import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { createCustomModelGroup, createEquipmentMesh, isolateEquipmentMaterials, updateCustomModelAnimations, updateEquipmentAlarm, updateEquipmentAnimation, updateEquipmentParameters } from '../equipment/EquipmentFactory';
import { DEFAULT_SCENE_ENVIRONMENT, VISION3D_SCHEMA_VERSION, type DataSample, type SceneCameraView, type SceneConnection, type SceneConnectionEndpoint, type SceneDocument, type SceneEnvironment, type SceneGroupDocument, type SceneLayerDocument, type SceneObjectDocument, type ScenePipeRoute, type SceneWorkPlane } from '../scene/SceneDocument';
import { isObjectEffectivelyVisible, isObjectLocked, toggleObjectSelection } from '../scene/SceneStructure';
import { snapPosition } from '../scene/SceneEditingTools';
import { chooseStablePortCandidate, findPipePortCandidates, placeBoundsOnSurface, workPlaneEquation, type PipePortCandidate } from '../scene/ScenePrecisionTools';
import { resolveBindingSample } from '../bindings/BindingEngine';
import { disposeSceneResources } from './ResourceManager';
import { collectExternalMaterials, RuntimeMaterialScope } from './RuntimeMaterialScope';
import { GRAPHICS_QUALITY_PROFILES, type GraphicsQualityProfile } from './GraphicsQuality';
import type { RuntimePatch } from '../programming/ProgrammingRuntime';
import type { CustomModelDescription } from '../programming/CustomModel';
import { stepSceneAnimations, type SceneAnimationRuntimeStates } from '../behaviors/SceneAnimations';
import { stepSceneMotions, type SceneMotionStates } from '../behaviors/SceneMotions';
import type { OperationalPropertyRuntimeState } from '../data/OperationalPropertyRuntime';

export type TransformMode = 'translate' | 'rotate' | 'scale';
const clampScale = (value: number): number => Math.max(0.05, Math.min(100, value));

export interface EngineMetrics {
  fps: number;
  frameTimeMs: number;
  objectCount: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  materials: number;
  heapBytes?: number;
  firstRenderMs?: number;
  visibleObjectCount?: number;
  renderer?: string;
  qualityProfile?: GraphicsQualityProfile;
  activeMotionPaths?: number;
  transportAnimations?: number;
  flowAnimations?: number;
  transientProducts?: number;
  flowMarkers?: number;
  invalidMotionReferences?: number;
  motionLimitsReached?: number;
  pausedMotions?: number;
}

export interface SceneEngineCallbacks {
  onSelect: (id: string | undefined) => void;
  onCustomNodeSelect?: (objectId: string, nodeId: string) => void;
  onCustomNodeTransform?: (objectId: string, nodeId: string, position: { x: number; y: number; z: number }, rotation: { x: number; y: number; z: number }, scale: { x: number; y: number; z: number }, commit: boolean) => void;
  onSelectionChange?: (ids: string[], primaryId: string | undefined) => void;
  onTransform: (id: string, position: SceneObjectDocument['position'], rotation: SceneObjectDocument['rotation'], scale: SceneObjectDocument['scale']) => void;
  onTransformBatch?: (transforms: Array<{ id: string; position: SceneObjectDocument['position']; rotation: SceneObjectDocument['rotation']; scale: SceneObjectDocument['scale'] }>) => void;
  onTransformStart?: () => void;
  onTransformEnd?: () => void;
  onMetrics: (metrics: EngineMetrics) => void;
  onCamera: (position: SceneDocument['camera']['position'], target: SceneDocument['camera']['target'], projection: SceneDocument['camera']['projection'], zoom: number, settled?: boolean) => void;
  onPortSnap?: (candidate?: Pick<PipePortCandidate, 'sourcePortId' | 'targetObjectId' | 'targetPortId' | 'compatibility'>) => void;
}

export interface SceneDisposeTimings {
  totalMs: number;
  resourceDisposeMs: number;
  rendererDisposeMs: number;
  contextLossMs: number;
  canvasRemoveMs: number;
}

interface EngineObject {
  document: SceneObjectDocument;
  group: THREE.Group;
}

interface BehaviorTargetSnapshot {
  target: THREE.Object3D;
  position: THREE.Vector3;
  rotation: THREE.Euler;
  scale: THREE.Vector3;
  visible: boolean;
  materialScope?: RuntimeMaterialScope;
}

interface AnimationTransformSnapshot {
  target: THREE.Object3D;
  attribute: 'rotation' | 'position' | 'scale';
  value: THREE.Vector3;
}

export class SceneEngine {
  readonly scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly renderer: THREE.WebGLRenderer;

  private readonly orbit: OrbitControls;
  private readonly transform: TransformControls;
  private readonly objects = new Map<string, EngineObject>();
  private readonly pipeMeshes = new Map<string, THREE.Mesh>();
  private readonly connectionLines = new Map<string, THREE.Line>();
  private pipePreview?: THREE.Line;
  private portSnapEnabled = false;
  private portSnapRadius = 0.35;
  private previousPortSnapKey?: string;
  private structure: Pick<SceneDocument, 'groups' | 'layers'>;
  private scenePipes: ScenePipeRoute[] = [];
  private readonly bindingValues = new Map<string, Map<SceneObjectDocument['bindings'][number]['property'], number | boolean | string>>();
  private readonly runtimeOverrides = new Map<string, RuntimePatch>();
  private behaviorOverrides = new Map<string, string>();
  private behaviorTargetSignatures = new Map<string, string>();
  private behaviorTargetSnapshots = new Map<string, BehaviorTargetSnapshot>();
  private behaviorPatches = new Map<string, RuntimePatch>();
  private behaviorTargetPatches = new Map<string, Record<string, RuntimePatch>>();
  private operationalRuntime: OperationalPropertyRuntimeState = {};
  private animationRuntimeStates: SceneAnimationRuntimeStates = {};
  private motionRuntimeStates: SceneMotionStates = {};
  private readonly motionObjects = new Map<string, THREE.Group>();
  private readonly motionPool: THREE.Group[] = [];
  private readonly motionGeometry = new Map<string, THREE.BufferGeometry>();
  private readonly motionMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private motionDiagnostics: Pick<EngineMetrics, 'activeMotionPaths' | 'transportAnimations' | 'flowAnimations' | 'transientProducts' | 'flowMarkers' | 'invalidMotionReferences' | 'motionLimitsReached' | 'pausedMotions'> = {};
  private animationTransformSnapshots = new Map<string, AnimationTransformSnapshot>();
  private animationMaterialScopes = new Map<string, RuntimeMaterialScope>();
  private animationVisibilitySnapshots = new Map<string, { target: THREE.Object3D; visible: boolean }>();
  private animationPreviewMode: 'running' | 'paused' | 'stopped' = 'running';
  private readonly runtimeScaleFactors = new Map<string, THREE.Vector3>();
  private readonly runtimeMaterialScopes = new Map<string, RuntimeMaterialScope>();
  private readonly runtimeLabelSnapshots = new Map<string, unknown>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly resizeObserver: ResizeObserver;
  private readonly host: HTMLElement;
  private grid: THREE.GridHelper;
  private readonly axes: THREE.AxesHelper;
  private readonly floor: THREE.Mesh;
  private readonly ambientLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private gridSize = 32;
  private gridSpacing = 1;
  private orthoFrustum = 9;
  private readonly callbacks: SceneEngineCallbacks;
  private selectedId?: string;
  private customTransformTarget?: { objectId: string; nodeId: string; target: THREE.Object3D };
  private selectedIds: string[] = [];
  private operationalSelectionEnabled = false;
  private placement?: { document: SceneObjectDocument; group: THREE.Group; snapStep?: number; workPlane: SceneWorkPlane };
  private areaSelectionEnabled = false;
  private pipeToolActive = false;
  private areaSelectionMode: 'center' | 'intersect' | 'contain' = 'center';
  private areaSelectionStart?: THREE.Vector2;
  private areaSelectionOverlay?: HTMLDivElement;
  private selectionOutline?: THREE.BoxHelper;
  private multiSelectionOutline?: THREE.Box3Helper;
  private selectionPivot?: THREE.Group;
  private customModelPreview?: THREE.Group;
  private customNodeOutline?: THREE.BoxHelper;
  private multiTransformBaseline?: Map<string, { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 }>;
  private readonly pivotStartInverse = new THREE.Matrix4();
  private readonly multiDelta = new THREE.Matrix4();
  private readonly baselineMatrix = new THREE.Matrix4();
  private readonly transformedMatrix = new THREE.Matrix4();
  private readonly transformedEuler = new THREE.Euler();
  private frameId = 0;
  private lastFrame = 0;
  private fpsFrames = 0;
  private fpsStartedAt = 0;
  private frameTimeTotal = 0;
  private firstRenderMs?: number;
  private readonly createdAt = performance.now();
  private running = false;
  private active = true;
  private viewportVisible = true;
  private transformDragging = false;
  private lastCameraUpdate = 0;
  private simulationSpeed = 1;
  private simulationTemperature: number | undefined = 840;
  private simulationPlaying = true;
  private editMode = true;
  private samples: Record<string, DataSample> = {};
  private disposeTimings?: SceneDisposeTimings;
  private qualityProfile: GraphicsQualityProfile = 'automatic';
  private minimumFrameIntervalMs = 0;
  private automaticPixelRatio = 1;
  private rendererName = 'WebGL';
  private onVisibility = () => {
    if (document.hidden || !this.viewportVisible || !this.active) {
      cancelAnimationFrame(this.frameId);
    } else if (this.running) {
      this.lastFrame = 0;
      this.scheduleFrame();
    }
  };
  private onPointerUp = (event: PointerEvent) => this.selectFromPointer(event);
  private onAreaPointerDown = (event: PointerEvent) => this.beginAreaSelection(event);
  private onAreaPointerMove = (event: PointerEvent) => this.updateAreaSelection(event);
  private onAreaPointerUp = (event: PointerEvent) => this.finishAreaSelection(event);
  private onPlacementPointerMove = (event: PointerEvent) => { if (this.placement) {this.updatePlacementAt(event.clientX, event.clientY);} };
  private onContextLost = (event: Event) => event.preventDefault();
  private onContextRestored = () => {
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  };

  private constructor(container: HTMLElement, sceneDocument: SceneDocument, callbacks: SceneEngineCallbacks) {
    this.host = container;
    this.callbacks = callbacks;
    this.structure = { groups: sceneDocument.groups ?? [], layers: sceneDocument.layers ?? [] };
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    if (sceneDocument.camera.projection === 'orthographic') {
      const frustum = 9;
      this.camera = new THREE.OrthographicCamera(-frustum * width / height, frustum * width / height, frustum, -frustum, 0.1, 500);
    } else {
      this.camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 500);
    }
    this.camera.position.set(sceneDocument.camera.position.x, sceneDocument.camera.position.y, sceneDocument.camera.position.z);
    this.camera.zoom = sceneDocument.camera.zoom ?? 1;
    this.camera.updateProjectionMatrix();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.rendererName = this.readRendererName();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height);
    this.renderer.setClearColor('#101a23', 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = false;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.setAttribute('aria-label', 'Cena industrial 3D');
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.addEventListener('pointerdown', this.onAreaPointerDown);
    this.renderer.domElement.addEventListener('pointermove', this.onAreaPointerMove);
    this.renderer.domElement.addEventListener('pointerup', this.onAreaPointerUp);
    this.renderer.domElement.addEventListener('pointermove', this.onPlacementPointerMove);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);

    this.scene.background = new THREE.Color('#101a23');
    this.scene.fog = new THREE.Fog('#101a23', 25, 75);
    this.ambientLight = new THREE.HemisphereLight('#d9e7f1', '#27313a', 2.2);
    this.scene.add(this.ambientLight);
    this.keyLight = new THREE.DirectionalLight('#fff3dc', 3.1);
    this.keyLight.position.set(-6, 12, 8);
    this.keyLight.castShadow = true;
    this.scene.add(this.keyLight);
    const fill = new THREE.DirectionalLight('#9ccfff', 1.2);
    fill.position.set(8, 7, -8);
    this.scene.add(fill);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(32, 18), new THREE.MeshStandardMaterial({ color: '#29343d', metalness: 0.18, roughness: 0.86 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.08;
    this.floor.receiveShadow = true;
    this.floor.name = 'industrial-floor';
    this.scene.add(this.floor);

    this.grid = new THREE.GridHelper(this.gridSize, this.gridSize / this.gridSpacing, '#4d6477', '#2a3d4d');
    this.grid.position.y = -0.04;
    this.grid.visible = sceneDocument.showGrid;
    this.scene.add(this.grid);
    this.axes = new THREE.AxesHelper(2.5);
    this.axes.visible = sceneDocument.showAxes;
    this.scene.add(this.axes);

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.075;
    this.orbit.target.set(sceneDocument.camera.target.x, sceneDocument.camera.target.y, sceneDocument.camera.target.z);
    this.orbit.addEventListener('change', () => this.emitCamera());
    this.orbit.addEventListener('end', () => this.emitCamera(true));
    this.transform = new TransformControls(this.camera, this.renderer.domElement);
    this.scene.add(this.transform);
    this.transform.addEventListener('dragging-changed', (event: { value: unknown }) => {
      this.transformDragging = Boolean(event.value);
      this.orbit.enabled = !this.transformDragging;
    });
    this.transform.addEventListener('objectChange', () => this.emitTransform());
    this.transform.addEventListener('mouseDown', () => { this.beginMultiTransform(); this.callbacks.onTransformStart?.(); });
    this.transform.addEventListener('mouseUp', () => {
      this.multiTransformBaseline = undefined;
      const customTransform = Boolean(this.customTransformTarget);
      this.emitCustomNodeTransform(true);
      if (!customTransform) {this.callbacks.onTransformEnd?.();}
    });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.setScene(sceneDocument);
    this.running = true;
    this.scheduleFrame();
  }

  static create(container: HTMLElement, sceneDocument: SceneDocument, callbacks: SceneEngineCallbacks): SceneEngine {
    return new SceneEngine(container, sceneDocument, callbacks);
  }

  private frame = (time: number) => {
    if (!this.running || !this.active || document.hidden || !this.viewportVisible) {return;}
    if (this.lastFrame !== 0 && this.minimumFrameIntervalMs > 0 && time - this.lastFrame < this.minimumFrameIntervalMs) {
      this.scheduleFrame();
      return;
    }
    const delta = this.lastFrame === 0 ? 0 : Math.min((time - this.lastFrame) / 1000, 0.05);
    if (this.lastFrame !== 0) {this.frameTimeTotal += time - this.lastFrame;}
    this.lastFrame = time;
    this.orbit.update();
    this.customNodeOutline?.update();
    this.restoreAllRuntimeMaterials();
    if (this.customModelPreview && this.simulationPlaying) {updateCustomModelAnimations(this.customModelPreview, delta * this.simulationSpeed);}
    for (const { document: objectDocument, group } of this.objects.values()) {
      let speed = this.simulationPlaying ? this.simulationSpeed : 0;
      let temperature = this.simulationTemperature;
      let alarm: boolean | undefined;
      const lastValues = this.bindingValues.get(objectDocument.id) ?? new Map<SceneObjectDocument['bindings'][number]['property'], number | boolean | string>();
      for (const binding of objectDocument.bindings) {
        let value = resolveBindingSample(binding, this.samples[binding.field]);
        if (value === undefined) {
          if (binding.onInvalid === 'stop') {speed = 0;}
          else {value = lastValues.get(binding.property);}
          if (value === undefined) {continue;}
        }
        const previousValue = lastValues.get(binding.property);
        lastValues.set(binding.property, value);
        if (binding.property === 'rotationSpeed' || binding.property === 'lineSpeed' || binding.property === 'fanSpeed') {speed = Math.max(-20, Math.min(20, value as number));}
        if (binding.property === 'temperature' || binding.property === 'materialTemperature') {temperature = Math.max(-100, Math.min(2000, value as number));}
        if (binding.property === 'alarm') {alarm = value === true;}
        if (previousValue !== value) {this.applyBoundProperty(group, binding.property, value);}
      }
      const operatingState = String(group.userData.operatingState ?? '').toLocaleLowerCase();
      if (['stopped','stop','off','parado','desligado','0'].includes(operatingState)) {speed = 0;}
      if (!this.simulationPlaying) {speed = 0;}
      updateEquipmentAlarm(group, alarm);
      const hasNativeDeclarativeAnimation = objectDocument.animations?.some((animation) => animation.enabled && animation.target === 'native-part');
      updateEquipmentAnimation(group, objectDocument.type, delta * (this.simulationPlaying ? 1 : 0), hasNativeDeclarativeAnimation ? 0 : speed, temperature);
      this.bindingValues.set(objectDocument.id, lastValues);
    }
    this.applyRuntimeOverrides();
    this.applyDeclarativeAnimations(delta);
    if (this.selectionOutline && this.selectedId) {
      const selected = this.objects.get(this.selectedId)?.group;
      if (selected) {this.selectionOutline.update(selected);}
    }
    if (this.multiSelectionOutline) {
      const bounds = new THREE.Box3();
      this.selectedIds.forEach((id) => { const group = this.objects.get(id)?.group; if (group?.visible) {bounds.expandByObject(group);} });
      if (!bounds.isEmpty()) {this.multiSelectionOutline.box.copy(bounds); this.multiSelectionOutline.updateMatrixWorld(true);}
    }
    this.renderer.render(this.scene, this.camera);
    // RAF timestamps share performance.now()'s monotonic origin in browsers,
    // but using the same clock explicitly also keeps tests and embedded hosts consistent.
    if (this.firstRenderMs === undefined) {this.firstRenderMs = Math.max(0, performance.now() - this.createdAt);}
    this.fpsFrames += 1;
    if (time - this.fpsStartedAt >= 1000) {
      const materials = new Set<THREE.Material>();
      this.scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) {(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => materials.add(material));}
      });
      const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      const measuredFps = Math.round(this.fpsFrames * 1000 / Math.max(1, time - this.fpsStartedAt));
      this.callbacks.onMetrics({
        fps: measuredFps,
        frameTimeMs: this.frameTimeTotal / Math.max(1, this.fpsFrames - 1),
        objectCount: this.objects.size,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        geometries: this.renderer.info.memory.geometries,
        materials: materials.size,
        visibleObjectCount: Array.from(this.objects.values()).filter(({ group }) => group.visible).length,
        renderer: this.getRendererName(),
        qualityProfile: this.qualityProfile,
        ...this.motionDiagnostics,
        ...(memory ? { heapBytes: memory.usedJSHeapSize } : {}),
        ...(this.firstRenderMs !== undefined ? { firstRenderMs: this.firstRenderMs } : {}),
      });
      this.fpsFrames = 0;
      this.fpsStartedAt = time;
      this.frameTimeTotal = 0;
      if (this.qualityProfile === 'automatic') {
        const previousRatio = this.automaticPixelRatio;
        if (measuredFps < 24) {this.automaticPixelRatio = Math.max(0.65, previousRatio - 0.15);}
        else if (measuredFps > 54) {this.automaticPixelRatio = Math.min(Math.min(window.devicePixelRatio || 1, 1.5), previousRatio + 0.1);}
        if (this.automaticPixelRatio !== previousRatio) {
          this.renderer.setPixelRatio(this.automaticPixelRatio);
          this.renderer.setSize(Math.max(1, this.host.clientWidth), Math.max(1, this.host.clientHeight), false);
        }
      }
    }
    this.scheduleFrame();
  };

  setScene(document: SceneDocument): void {
    this.clearCustomNodeHighlight();
    this.setCustomModelPreview(undefined);
    this.clearRuntimeOverrides();
    this.restoreAnimationTransforms();
    this.restoreAnimationMaterials(true);
    this.restoreAnimationVisibility();
    this.animationRuntimeStates = {};
    this.motionRuntimeStates = {};
    this.clearMotionObjects();
    this.animationPreviewMode = 'running';
    this.cancelPlacement();
    this.cancelAreaSelection();
    this.structure = { groups: document.groups ?? [], layers: document.layers ?? [] };
    this.scenePipes = document.pipes ?? [];
    this.select(undefined);
    this.objects.forEach(({ group }) => {
      this.scene.remove(group);
      disposeSceneResources(group);
    });
    this.objects.clear();
    this.bindingValues.clear();
    for (const object of document.objects) {this.add(object);}
    this.setProjection(document.camera.projection);
    this.camera.position.set(document.camera.position.x, document.camera.position.y, document.camera.position.z);
    this.camera.zoom = document.camera.zoom ?? 1;
    this.camera.updateProjectionMatrix();
    this.orbit.target.set(document.camera.target.x, document.camera.target.y, document.camera.target.z);
    this.orbit.update();
    this.setGridSettings(document.showGrid, document.environment?.gridSize, document.environment?.gridSpacing);
    this.axes.visible = document.showAxes;
    this.setShadows(document.shadowsEnabled);
    this.setEnvironment(document.environment ?? DEFAULT_SCENE_ENVIRONMENT);
    this.setPipes(document.pipes ?? []);
    this.setConnections(document.connections ?? []);
  }

  setConnections(connections: SceneConnection[]): void {
    const ids = new Set(connections.map((connection) => connection.id));
    this.connectionLines.forEach((line, id) => {
      if (ids.has(id)) {return;}
      this.scene.remove(line);
      line.geometry.dispose();
      (Array.isArray(line.material) ? line.material : [line.material]).forEach((material) => material.dispose());
      this.connectionLines.delete(id);
    });
    connections.forEach((connection) => {
      const fromGroup = this.objects.get(connection.from.objectId)?.group;
      const toGroup = this.objects.get(connection.to.objectId)?.group;
      const fromPort = fromGroup?.getObjectByName(`connection-port:${connection.from.portId}`);
      const toPort = toGroup?.getObjectByName(`connection-port:${connection.to.portId}`);
      if (!fromGroup || !toGroup || !fromPort || !toPort) {return;}
      fromGroup.updateMatrixWorld(true);
      toGroup.updateMatrixWorld(true);
      const points = [fromPort.getWorldPosition(new THREE.Vector3()), toPort.getWorldPosition(new THREE.Vector3())];
      const existing = this.connectionLines.get(connection.id);
      if (existing && JSON.stringify(existing.userData.connection) === JSON.stringify(connection)) {
        existing.geometry.setFromPoints(points);
        return;
      }
      if (existing) {
        this.scene.remove(existing);
        existing.geometry.dispose();
        (Array.isArray(existing.material) ? existing.material : [existing.material]).forEach((material) => material.dispose());
      }
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: '#72b9d8', transparent: true, opacity: 0.9, depthTest: true }));
      line.name = `scene-connection:${connection.id}`;
      line.userData.connection = connection;
      line.renderOrder = 2;
      this.scene.add(line);
      this.connectionLines.set(connection.id, line);
    });
  }

  highlightCustomNode(objectId?: string, nodeId?: string): void {
    this.clearCustomNodeHighlight();
    if (!objectId || !nodeId) {return;}
    const entry = this.objects.get(objectId);
    if (!entry?.document.customModel) {return;}
    let target: THREE.Object3D | undefined;
    entry.group.traverse((object) => {if (object.userData.customNodeId === nodeId && !object.userData.customNodeContainerChild) {target = object;}});
    if (!target) {return;}
    this.customNodeOutline = new THREE.BoxHelper(target, 0xd82b91);
    this.customNodeOutline.userData.customNodeHighlight = true;
    this.scene.add(this.customNodeOutline);
  }

  setCustomNodeTransformTarget(objectId?: string, nodeId?: string): void {
    this.customTransformTarget = undefined;
    if (!objectId || !nodeId || !this.editMode) {return;}
    const entry = this.objects.get(objectId);
    const nodeDocument = entry?.document.customModel?.nodes.find((node) => node.id === nodeId);
    if (!entry || !nodeDocument || nodeDocument.locked || isObjectLocked({ ...this.structure, objects: [entry.document] } as SceneDocument, entry.document)) {return;}
    let target: THREE.Object3D | undefined;
    entry.group.traverse((object) => {if (object.userData.customNodeId === nodeId && !object.userData.customNodeContainerChild) {target = object;}});
    if (target) {
      this.customTransformTarget = { objectId, nodeId, target };
      this.transform.attach(target);
    }
  }

  private emitCustomNodeTransform(commit: boolean): void {
    const selected = this.customTransformTarget;
    if (!selected) {return;}
    const { position, rotation, scale } = selected.target;
    const pivot = this.objects.get(selected.objectId)?.document.customModel?.nodes.find((node) => node.id === selected.nodeId)?.pivot ?? { x: 0, y: 0, z: 0 };
    this.callbacks.onCustomNodeTransform?.(selected.objectId, selected.nodeId,
      { x: position.x - pivot.x, y: position.y - pivot.y, z: position.z - pivot.z },
      { x: rotation.x, y: rotation.y, z: rotation.z },
      { x: scale.x, y: scale.y, z: scale.z }, commit);
  }

  private clearCustomNodeHighlight(): void {
    if (!this.customNodeOutline) {return;}
    this.scene.remove(this.customNodeOutline);
    this.customNodeOutline.geometry.dispose();
    const materials = Array.isArray(this.customNodeOutline.material) ? this.customNodeOutline.material : [this.customNodeOutline.material];
    materials.forEach((material) => material.dispose());
    this.customNodeOutline = undefined;
  }

  setCustomModelPreview(description?: CustomModelDescription): void {
    if (this.customModelPreview) {
      this.scene.remove(this.customModelPreview);
      disposeSceneResources(this.customModelPreview);
      this.customModelPreview = undefined;
    }
    if (!description) {return;}
    const preview = createCustomModelGroup(description);
    preview.position.set(0, 0, 0);
    this.customModelPreview = preview;
    this.scene.add(preview);
  }

  add(document: SceneObjectDocument): void {
    const group = createEquipmentMesh(document);
    group.scale.set(document.scale.x, document.scale.y, document.scale.z);
    group.traverse((object) => { object.userData.objectId = document.id; });
    group.traverse((object) => { if (object.name.startsWith('connection-port:')) {object.visible = this.editMode;} });
    group.visible = isObjectEffectivelyVisible({ ...this.structure, objects: [document] } as SceneDocument, document);
    this.objects.set(document.id, { document, group });
    this.bindingValues.set(document.id, new Map());
    this.scene.add(group);
  }

  update(document: SceneObjectDocument): void {
    this.resetAnimationsForObject(document.id);
    this.clearRuntimeOverride(document.id);
    const current = this.objects.get(document.id);
    if (!current || current.document.type !== document.type || current.document.color !== document.color
      || JSON.stringify(current.document.customModel) !== JSON.stringify(document.customModel)) {
      if (this.customTransformTarget?.objectId === document.id) {this.transform.detach(); this.customTransformTarget = undefined;}
      if (current) {
        this.scene.remove(current.group);
        disposeSceneResources(current.group);
        this.objects.delete(document.id);
        this.bindingValues.delete(document.id);
      }
      this.add(document);
      if (this.selectedIds.includes(document.id)) {this.selectMany(this.selectedIds, this.selectedId);}
      return;
    }
    current.document = document;
    this.bindingValues.delete(document.id);
    current.group.name = document.name;
    current.group.position.set(document.position.x, document.position.y, document.position.z);
    current.group.rotation.set(document.rotation.x, document.rotation.y, document.rotation.z);
    current.group.scale.set(document.scale.x, document.scale.y, document.scale.z);
    updateEquipmentParameters(current.group, document);
    current.group.visible = isObjectEffectivelyVisible({ ...this.structure, objects: [document] } as SceneDocument, document);
    if (document.type === 'sheet') {current.group.userData.animationBaseX = document.position.x;}
  }

  remove(id: string): void {
    this.resetAnimationsForObject(id);
    this.clearRuntimeOverride(id);
    const current = this.objects.get(id);
    if (!current) {return;}
    this.scene.remove(current.group);
    disposeSceneResources(current.group);
    this.objects.delete(id);
    this.bindingValues.delete(id);
    if (this.selectedIds.includes(id)) {this.selectMany(this.selectedIds.filter((item) => item !== id));}
  }

  applyRuntimeOverride(id: string, patch: RuntimePatch): void {
    const entry = this.objects.get(id);
    if (!entry) {return;}
    this.restoreRuntimeMaterials(id);
    const current = this.runtimeOverrides.get(id) ?? {};
    const next = { ...current, ...patch };
    this.runtimeOverrides.set(id, next);
    if (patch.label !== undefined && !this.runtimeLabelSnapshots.has(id)) {this.runtimeLabelSnapshots.set(id, entry.group.userData.operatingLabel);}
    if (patch.scale && !this.runtimeScaleFactors.has(id)) {
      const base = entry.document.scale;
      this.runtimeScaleFactors.set(id, new THREE.Vector3(
        entry.group.scale.x / base.x,
        entry.group.scale.y / base.y,
        entry.group.scale.z / base.z,
      ));
    }
    this.applyRuntimeOverrideToGroup(id, entry, next);
  }

  /** Applies declarative visual state only when the resolved state changes. */
  setBehaviorOverrides(overrides: Record<string, RuntimePatch>): void {
    this.behaviorPatches = new Map(Object.entries(overrides));
    const behaviorOverrides = this.behaviorOverrides ?? new Map<string, string>();
    this.behaviorOverrides = behaviorOverrides;
    const ids = new Set([...behaviorOverrides.keys(), ...Object.keys(overrides)]);
    ids.forEach((id) => {
      const next = overrides[id];
      const signature = next ? JSON.stringify(next) : '';
      if (behaviorOverrides.get(id) === signature) {return;}
      behaviorOverrides.set(id, signature);
      this.clearRuntimeOverride(id);
      if (next && Object.keys(next).length) {this.applyRuntimeOverride(id, next);}
      behaviorOverrides.set(id, signature);
    });
  }

  setBehaviorTargetOverrides(overrides: Record<string, Record<string, RuntimePatch>>): void {
    this.behaviorTargetPatches = new Map(Object.entries(overrides));
    const signatures = this.behaviorTargetSignatures ?? new Map<string, string>();
    const snapshots = this.behaviorTargetSnapshots ?? new Map<string, BehaviorTargetSnapshot>();
    this.behaviorTargetSignatures = signatures;
    this.behaviorTargetSnapshots = snapshots;
    const desired = new Map<string, { objectId: string; nodeId: string; patch: RuntimePatch }>();
    Object.entries(overrides).forEach(([objectId, targets]) => Object.entries(targets).forEach(([nodeId, patch]) => desired.set(`${objectId}\u0000${nodeId}`, { objectId, nodeId, patch })));
    const keys = new Set([...signatures.keys(), ...desired.keys()]);
    keys.forEach((key) => {
      const next = desired.get(key);
      const signature = next ? JSON.stringify(next.patch) : '';
      if (signatures.get(key) === signature) {return;}
      this.restoreBehaviorTarget(key);
      signatures.set(key, signature);
      if (!next) {signatures.delete(key); return;}
      const entry = this.objects.get(next.objectId);
      let target: THREE.Object3D | undefined;
      entry?.group.traverse((item) => {if (item.userData.customNodeId === next.nodeId && !item.userData.customNodeContainerChild) {target = item;}});
      if (!entry || !target) {signatures.delete(key); return;}
      const selectedTarget = target;
      const snapshot: BehaviorTargetSnapshot = { target: selectedTarget, position: selectedTarget.position.clone(), rotation: selectedTarget.rotation.clone(), scale: selectedTarget.scale.clone(), visible: selectedTarget.visible };
      snapshots.set(key, snapshot);
      const patch = next.patch;
      if (patch.position) {selectedTarget.position.set(patch.position.x, patch.position.y, patch.position.z);}
      if (patch.rotation) {selectedTarget.rotation.set(patch.rotation.x, patch.rotation.y, patch.rotation.z);}
      if (patch.scale) {selectedTarget.scale.set(patch.scale.x, patch.scale.y, patch.scale.z);}
      if (patch.visible !== undefined) {selectedTarget.visible = patch.visible;}
      if (patch.color || patch.emissive || patch.emissiveIntensity !== undefined || patch.opacity !== undefined) {
        const materialScope = new RuntimeMaterialScope(selectedTarget as THREE.Group);
        materialScope.apply(patch, () => collectExternalMaterials(this.scene, selectedTarget as THREE.Group));
        snapshot.materialScope = materialScope;
      }
    });
  }

  private restoreBehaviorTarget(key: string): void {
    const snapshot = this.behaviorTargetSnapshots?.get(key);
    if (!snapshot) {return;}
    snapshot.materialScope?.restoreReferences();
    snapshot.target.position.copy(snapshot.position);
    snapshot.target.rotation.copy(snapshot.rotation);
    snapshot.target.scale.copy(snapshot.scale);
    snapshot.target.visible = snapshot.visible;
    this.behaviorTargetSnapshots?.delete(key);
  }

  private clearBehaviorTargetsForObject(objectId: string): void {
    for (const key of this.behaviorTargetSignatures?.keys() ?? []) {
      if (key.startsWith(`${objectId}\u0000`)) {this.restoreBehaviorTarget(key); this.behaviorTargetSignatures?.delete(key);}
    }
  }

  clearRuntimeOverride(id: string): void {
    this.clearBehaviorTargetsForObject(id);
    const entry = this.objects.get(id);
    this.restoreRuntimeMaterials(id);
    this.runtimeMaterialScopes.get(id)?.restoreReferences();
    this.runtimeMaterialScopes.delete(id);
    this.runtimeOverrides.delete(id);
    this.behaviorOverrides?.delete(id);
    const scaleFactor = this.runtimeScaleFactors.get(id);
    this.runtimeScaleFactors.delete(id);
    if (!entry) {return;}
    const originalLabel = this.runtimeLabelSnapshots.get(id);
    this.runtimeLabelSnapshots.delete(id);
    if (originalLabel === undefined) {delete entry.group.userData.operatingLabel;}
    else {entry.group.userData.operatingLabel = originalLabel;}
    entry.group.name = entry.document.name;
    entry.group.position.set(entry.document.position.x, entry.document.position.y, entry.document.position.z);
    entry.group.rotation.set(entry.document.rotation.x, entry.document.rotation.y, entry.document.rotation.z);
    if (scaleFactor) {entry.group.scale.set(scaleFactor.x * entry.document.scale.x, scaleFactor.y * entry.document.scale.y, scaleFactor.z * entry.document.scale.z);}
    entry.group.visible = isObjectEffectivelyVisible({ ...this.structure, objects: [entry.document] } as SceneDocument, entry.document);
    // Restore the latest valid binding outputs immediately. Their cache remains
    // intact, so replaying them here avoids an extra poll or cache invalidation.
    this.bindingValues.get(id)?.forEach((value, property) => this.applyBoundProperty(entry.group, property, value));
    const currentBindings = this.bindingValues.get(id);
    const alarm = currentBindings?.get('alarm');
    if (typeof alarm === 'boolean') {
      delete entry.group.userData.alarmState;
      updateEquipmentAlarm(entry.group, alarm);
    }
    const boundTemperature = currentBindings?.get('temperature');
    const materialTemperature = currentBindings?.get('materialTemperature');
    const temperature = typeof boundTemperature === 'number' ? boundTemperature
      : typeof materialTemperature === 'number' ? materialTemperature : this.simulationTemperature;
    delete entry.group.userData.lastAnimationTemperature;
    updateEquipmentAnimation(entry.group, entry.document.type, 0, 0, temperature);
  }

  clearRuntimeOverrides(): void {
    for (const id of this.runtimeOverrides.keys()) {this.clearRuntimeOverride(id);}
    this.behaviorOverrides?.clear();
    for (const key of this.behaviorTargetSignatures?.keys() ?? []) {this.restoreBehaviorTarget(key);}
    this.behaviorTargetSignatures?.clear();
    this.behaviorPatches?.clear();
    this.behaviorTargetPatches?.clear();
  }

  setOperationalRuntime(values: OperationalPropertyRuntimeState): void {this.operationalRuntime = values;}

  setDeclarativeAnimationPreview(mode: 'running' | 'paused' | 'stopped'): void {
    if (mode === this.animationPreviewMode) {return;}
    if (mode === 'stopped') {
      this.restoreAnimationTransforms();
      this.restoreAnimationMaterials(true);
      this.restoreAnimationVisibility();
      this.animationRuntimeStates = {};
      this.motionRuntimeStates = {};
      this.motionObjects.forEach((group) => {group.visible = false;});
    } else if (mode === 'running' && this.animationPreviewMode === 'stopped') {
      this.animationRuntimeStates = {};
    }
    this.animationPreviewMode = mode;
  }

  private restoreAnimationTransforms(): void {
    this.animationTransformSnapshots.forEach(({ target, attribute, value }) => {
      if (attribute === 'position') {target.position.copy(value);}
      else if (attribute === 'rotation') {target.rotation.set(value.x, value.y, value.z);}
      else {target.scale.copy(value);}
    });
    this.animationTransformSnapshots.clear();
  }

  private restoreAnimationMaterials(release = false): void {
    this.animationMaterialScopes.forEach((scope) => release ? scope.restoreReferences() : scope.restoreProperties());
    if (release) {this.animationMaterialScopes.clear();}
  }

  private restoreAnimationVisibility(): void {
    this.animationVisibilitySnapshots.forEach(({ target, visible }) => {target.visible = visible;});
    this.animationVisibilitySnapshots.clear();
  }

  private resetAnimationsForObject(objectId: string): void {
    const prefix = `${objectId}\u0000`;
    this.animationTransformSnapshots.forEach((snapshot, key) => {
      if (!key.startsWith(prefix)) {return;}
      if (snapshot.attribute === 'position') {snapshot.target.position.copy(snapshot.value);}
      else if (snapshot.attribute === 'rotation') {snapshot.target.rotation.set(snapshot.value.x, snapshot.value.y, snapshot.value.z);}
      else {snapshot.target.scale.copy(snapshot.value);}
      this.animationTransformSnapshots.delete(key);
    });
    this.animationRuntimeStates = Object.fromEntries(Object.entries(this.animationRuntimeStates).filter(([key]) => !key.startsWith(prefix)));
    for (const [key, scope] of this.animationMaterialScopes) {
      if (key.startsWith(prefix)) {scope.restoreReferences(); this.animationMaterialScopes.delete(key);}
    }
    for (const [key, snapshot] of this.animationVisibilitySnapshots) {
      if (key.startsWith(prefix)) {snapshot.target.visible = snapshot.visible; this.animationVisibilitySnapshots.delete(key);}
    }
  }

  private applyDeclarativeAnimations(deltaSeconds: number): void {
    if (this.animationPreviewMode !== 'running') {return;}
    this.restoreAnimationTransforms();
    this.restoreAnimationMaterials();
    this.restoreAnimationVisibility();
    const frame = stepSceneAnimations(Array.from(this.objects.values(), ({ document }) => document), this.operationalRuntime, this.simulationPlaying ? deltaSeconds : 0, this.animationRuntimeStates);
    this.animationRuntimeStates = frame.states;
    const apply = (objectId: string, targetId: string | undefined, attribute: 'rotation' | 'position' | 'scale', value: { x: number; y: number; z: number }, staticPatch?: RuntimePatch) => {
      const entry = this.objects.get(objectId);
      let target: THREE.Object3D | undefined = targetId ? undefined : entry?.group;
      if (targetId) {entry?.group.traverse((item) => {if ((item.userData.customNodeId === targetId && !item.userData.customNodeContainerChild) || item.userData.nativeAnimationPartId === targetId) {target = item;}});}
      if (!target) {return;}
      const staticValue = staticPatch?.[attribute];
      if (staticValue && typeof staticValue === 'object' && 'x' in staticValue && 'y' in staticValue && 'z' in staticValue) {
        if (attribute === 'position') {target.position.set(staticValue.x, staticValue.y, staticValue.z);}
        else if (attribute === 'rotation') {target.rotation.set(staticValue.x, staticValue.y, staticValue.z);}
        else {target.scale.set(staticValue.x, staticValue.y, staticValue.z);}
        return;
      }
      const key = `${objectId}\u0000${targetId ?? ''}\u0000${attribute}`;
      const snapshot = target as THREE.Object3D;
      const vector = attribute === 'position' ? snapshot.position : attribute === 'scale' ? snapshot.scale : new THREE.Vector3(snapshot.rotation.x, snapshot.rotation.y, snapshot.rotation.z);
      this.animationTransformSnapshots.set(key, { target: snapshot, attribute, value: vector.clone() });
      const nativePart = Boolean(targetId && snapshot.userData.nativeAnimationPartId === targetId);
      if (attribute === 'position') {snapshot.position.set(nativePart ? vector.x + value.x : value.x, nativePart ? vector.y + value.y : value.y, nativePart ? vector.z + value.z : value.z);}
      else if (attribute === 'rotation') {snapshot.rotation.set(nativePart ? vector.x + value.x : value.x, nativePart ? vector.y + value.y : value.y, nativePart ? vector.z + value.z : value.z);}
      else {snapshot.scale.set(nativePart ? vector.x * value.x : value.x, nativePart ? vector.y * value.y : value.y, nativePart ? vector.z * value.z : value.z);}
    };
    const applyVisual = (objectId: string, targetId: string | undefined, patch: { color?: string; emissive?: string; emissiveIntensity?: number; opacity?: number; visible?: boolean }, staticPatch?: RuntimePatch) => {
      const entry = this.objects.get(objectId);
      let target: THREE.Object3D | undefined = targetId ? undefined : entry?.group;
      if (targetId) {entry?.group.traverse((item) => {if ((item.userData.customNodeId === targetId && !item.userData.customNodeContainerChild) || item.userData.nativeAnimationPartId === targetId) {target = item;}});}
      if (!target) {return;}
      const safePatch = {
        ...(patch.color !== undefined && staticPatch?.color === undefined ? { color: patch.color } : {}),
        ...(patch.emissive !== undefined && staticPatch?.emissive === undefined ? { emissive: patch.emissive } : {}),
        ...(patch.emissiveIntensity !== undefined && staticPatch?.emissiveIntensity === undefined ? { emissiveIntensity: patch.emissiveIntensity } : {}),
        ...(patch.opacity !== undefined && staticPatch?.opacity === undefined ? { opacity: patch.opacity } : {}),
      };
      if (patch.visible !== undefined && staticPatch?.visible === undefined) {
        const key = `${objectId}\u0000${targetId ?? ''}\u0000visible`;
        this.animationVisibilitySnapshots.set(key, { target, visible: target.visible });
        target.visible = patch.visible && (targetId !== undefined || isObjectEffectivelyVisible({ ...this.structure, objects: [entry!.document] } as SceneDocument, entry!.document));
      }
      if (Object.keys(safePatch).length) {
        const key = `${objectId}\u0000${targetId ?? ''}`;
        let scope = this.animationMaterialScopes.get(key);
        if (!scope) {scope = new RuntimeMaterialScope(target); this.animationMaterialScopes.set(key, scope);}
        scope.apply(safePatch, () => collectExternalMaterials(this.scene, target!));
      }
    };
    Object.entries(frame.byObject).forEach(([objectId, patch]) => {
      const staticPatch = this.behaviorPatches.get(objectId) ?? this.runtimeOverrides.get(objectId);
      for (const attribute of ['position', 'rotation', 'scale'] as const) {const value = patch[attribute]; if (value) {apply(objectId, undefined, attribute, value, staticPatch);}}
      applyVisual(objectId, undefined, patch, staticPatch);
    });
    Object.entries(frame.byTarget).forEach(([objectId, targets]) => Object.entries(targets).forEach(([targetId, patch]) => {
      const staticPatch = this.behaviorTargetPatches.get(objectId)?.[targetId];
      for (const attribute of ['position', 'rotation', 'scale'] as const) {const value = patch[attribute]; if (value) {apply(objectId, targetId, attribute, value, staticPatch);}}
      applyVisual(objectId, targetId, patch, staticPatch);
    }));
    this.applySceneMotions(deltaSeconds);
  }

  private motionMesh(kind: string, size: number, color: string, opacity: number): THREE.Group {
    const key = `${kind}:${size}:${color}:${opacity}`;
    let geometry = this.motionGeometry.get(`${kind}:${size}`);
    if (!geometry) {
      if (kind === 'coil') {geometry = new THREE.TorusGeometry(size * 0.55, size * 0.22, 8, 20); geometry.rotateY(Math.PI / 2);}
      else if (kind === 'cylinder') {geometry = new THREE.CylinderGeometry(size * 0.5, size * 0.5, size, 12);}
      else if (kind === 'marker') {geometry = new THREE.SphereGeometry(size * 0.45, 10, 8);}
      else if (kind === 'arrow') {geometry = new THREE.ConeGeometry(size * 0.45, size, 8);}
      else if (kind === 'plate') {geometry = new THREE.BoxGeometry(size * 2, size * 0.16, size);}
      else {geometry = new THREE.BoxGeometry(size, size * (kind === 'metal-block' ? 0.65 : 0.8), size * 0.75);}
      this.motionGeometry.set(`${kind}:${size}`, geometry);
    }
    let material = this.motionMaterials.get(key);
    if (!material) {material = new THREE.MeshStandardMaterial({ color, roughness: 0.52, metalness: kind === 'metal-block' || kind === 'plate' ? 0.72 : 0.15, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 }); this.motionMaterials.set(key, material);}
    const group = new THREE.Group(); const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh); group.name = 'scene-motion-item';
    return group;
  }

  private applySceneMotions(deltaSeconds: number): void {
    const frame = stepSceneMotions(Array.from(this.objects.values(), ({ document }) => document), this.scenePipes, this.operationalRuntime, this.simulationPlaying ? deltaSeconds : 0, this.motionRuntimeStates);
    this.motionRuntimeStates = frame.states;
    this.motionDiagnostics = { activeMotionPaths: frame.activePaths, transportAnimations: frame.transportAnimations, flowAnimations: frame.flowAnimations, transientProducts: frame.products, flowMarkers: frame.markers, invalidMotionReferences: frame.invalid, motionLimitsReached: frame.limited, pausedMotions: frame.paused };
    const visible = new Set<string>();
    for (const item of frame.items) {
      const key = item.key; visible.add(key);
      let group = this.motionObjects.get(key);
      const color = ['valid', 'fixed', 'simulated', 'initial'].includes(item.quality) ? item.color : '#ffc857';
      const opacity = ['valid', 'fixed', 'simulated', 'initial'].includes(item.quality) ? item.opacity : Math.min(0.55, item.opacity);
      if (!group || group.userData.resourceKey !== `${item.productKind}:${item.size}:${color}:${opacity}`) {
        if (group) {this.retireMotionObject(key, group);}
        group = this.motionPool.pop();
        if (group) {group.clear();}
        else {group = new THREE.Group();}
        const meshGroup = this.motionMesh(item.productKind, item.size, color, opacity);
        const mesh = meshGroup.children[0];
        if (mesh) {meshGroup.remove(mesh); group.add(mesh);}
        group.name = 'scene-motion-item';
        group.userData.resourceKey = `${item.productKind}:${item.size}:${color}:${opacity}`;
        this.motionObjects.set(key, group); this.scene.add(group);
      }
      let position = new THREE.Vector3(item.position.x, item.position.y, item.position.z);
      let tangent = new THREE.Vector3(item.tangent.x, item.tangent.y, item.tangent.z);
      if (item.type === 'transport') {
        const owner = this.objects.get(item.objectId)?.group;
        if (!owner || !owner.visible) {group.visible = false; continue;}
        owner.updateMatrixWorld(true); position = owner.localToWorld(position); tangent.transformDirection(owner.matrixWorld);
      }
      group.position.copy(position);
      group.quaternion.setFromUnitVectors(item.productKind === 'arrow' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0), tangent.normalize());
      group.visible = true;
      group.userData.motionQuality = item.quality;
      group.userData.motionSpeed = item.speed;
      group.userData.motionDirection = item.direction;
    }
    this.motionObjects.forEach((group, key) => {if (!visible.has(key)) {this.retireMotionObject(key, group);}});
    this.pruneMotionResources();
  }

  private retireMotionObject(key: string, group: THREE.Group): void {
    this.scene.remove(group); group.visible = false; this.motionObjects.delete(key); this.motionPool.push(group);
    while (this.motionPool.length > 128) {this.motionPool.shift()?.clear();}
  }

  private pruneMotionResources(): void {
    const geometries = new Set<THREE.BufferGeometry>(); const materials = new Set<THREE.Material>();
    [...this.motionPool, ...this.motionObjects.values()].forEach((group) => group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {geometries.add(mesh.geometry); (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => materials.add(material));}
    }));
    this.motionGeometry.forEach((geometry, key) => {if (!geometries.has(geometry)) {geometry.dispose(); this.motionGeometry.delete(key);}});
    this.motionMaterials.forEach((material, key) => {if (!materials.has(material)) {material.dispose(); this.motionMaterials.delete(key);}});
  }

  private clearMotionObjects(): void {
    this.motionObjects.forEach((group) => this.scene.remove(group));
    this.motionPool.forEach((group) => this.scene.remove(group));
    this.motionObjects.clear();
    this.motionPool.length = 0;
    this.motionGeometry.forEach((geometry) => geometry.dispose());
    this.motionGeometry.clear();
    this.motionMaterials.forEach((material) => material.dispose());
    this.motionMaterials.clear();
  }

  private applyRuntimeOverrides(): void {
    this.runtimeOverrides.forEach((patch, id) => {
      const entry = this.objects.get(id);
      if (entry) {this.applyRuntimeOverrideToGroup(id, entry, patch);}
    });
  }

  private applyRuntimeOverrideToGroup(id: string, entry: EngineObject, patch: RuntimePatch): void {
    const { group, document } = entry;
    if (patch.name !== undefined) {group.name = patch.name;}
    if (patch.label !== undefined) {group.userData.operatingLabel = patch.label;}
    if (patch.position) {group.position.set(patch.position.x, patch.position.y, patch.position.z);}
    if (patch.rotation) {group.rotation.set(patch.rotation.x, patch.rotation.y, patch.rotation.z);}
    if (patch.scale) {
      const factor = this.runtimeScaleFactors.get(id);
      if (factor) {group.scale.set(factor.x * patch.scale.x, factor.y * patch.scale.y, factor.z * patch.scale.z);}
    }
    if (patch.visible !== undefined) {
      group.visible = patch.visible && isObjectEffectivelyVisible({ ...this.structure, objects: [document] } as SceneDocument, document);
    }
    if (patch.color || patch.emissive || patch.emissiveIntensity !== undefined || patch.opacity !== undefined) {
      let scope = this.runtimeMaterialScopes.get(id);
      if (!scope) {
        scope = new RuntimeMaterialScope(group);
        this.runtimeMaterialScopes.set(id, scope);
      }
      scope.apply(patch, () => collectExternalMaterials(this.scene, group));
    }
  }

  private restoreRuntimeMaterials(id: string): void {
    this.runtimeMaterialScopes.get(id)?.restoreProperties();
  }

  private restoreAllRuntimeMaterials(): void {
    for (const id of this.runtimeMaterialScopes.keys()) {this.restoreRuntimeMaterials(id);}
  }

  setPipes(routes: ScenePipeRoute[]): void {
    this.scenePipes = routes;
    const routeIds = new Set(routes.map((route) => route.id));
    this.pipeMeshes.forEach((mesh, id) => {if (!routeIds.has(id)) {this.disposePipeMesh(id, mesh);}});
    routes.forEach((route) => {
      const current = this.pipeMeshes.get(route.id);
      if (current?.userData.routeSignature === JSON.stringify(route)) {return;}
      if (current) {this.disposePipeMesh(route.id, current);}
      if (route.points.length < 2) {return;}
      const curve = new THREE.CatmullRomCurve3(route.points.map((point) => new THREE.Vector3(point.x, point.y, point.z)), false, 'centripetal');
      const geometry = new THREE.TubeGeometry(curve, Math.max(8, (route.points.length - 1) * 12), Math.max(0.005, route.diameter / 2), 8, false);
      const material = new THREE.MeshStandardMaterial({ color: route.color, transparent: route.opacity < 1, opacity: route.opacity, metalness: route.material === 'steel' || route.material === 'stainless' ? 0.72 : 0.25, roughness: route.material === 'polymer' ? 0.62 : 0.34 });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `pipe-route:${route.id}`;
      mesh.userData.pipeRouteId = route.id;
      mesh.userData.routeSignature = JSON.stringify(route);
      this.pipeMeshes.set(route.id, mesh);
      this.scene.add(mesh);
    });
  }

  private disposePipeMesh(id: string, mesh: THREE.Mesh): void {
    this.scene.remove(mesh);
    mesh.geometry.dispose();
    (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => material.dispose());
    this.pipeMeshes.delete(id);
  }

  setPipePreview(points: Array<{ x: number; y: number; z: number }>, diameter: number, color: string): void {
    this.clearPipePreview();
    if (points.length < 2) {return;}
    const geometry = new THREE.BufferGeometry().setFromPoints(points.map((point) => new THREE.Vector3(point.x, point.y, point.z)));
    const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85, linewidth: Math.max(1, diameter * 6) });
    this.pipePreview = new THREE.Line(geometry, material);
    this.pipePreview.name = 'pipe-route-preview';
    this.scene.add(this.pipePreview);
  }

  clearPipePreview(): void {
    if (!this.pipePreview) {return;}
    this.scene.remove(this.pipePreview);
    this.pipePreview.geometry.dispose();
    (this.pipePreview.material as THREE.Material).dispose();
    this.pipePreview = undefined;
  }

  getWorldPortPosition(endpoint: SceneConnectionEndpoint): { x: number; y: number; z: number } | undefined {
    const group = this.objects.get(endpoint.objectId)?.group;
    const marker = group?.getObjectByName(`connection-port:${endpoint.portId}`);
    if (!group || !marker || !group.visible) {return undefined;}
    group.updateMatrixWorld(true);
    const point = marker.getWorldPosition(new THREE.Vector3());
    return { x: point.x, y: point.y, z: point.z };
  }

  getWorkPlanePoint(clientX: number, clientY: number, workPlane: SceneWorkPlane): { x: number; y: number; z: number } | undefined {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const localX = clientX - rect.left; const localY = clientY - rect.top;
    if (rect.width <= 0 || rect.height <= 0 || localX < 0 || localY < 0 || localX > rect.width || localY > rect.height) {return undefined;}
    this.pointer.set(localX / rect.width * 2 - 1, -(localY / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    let point: THREE.Vector3 | undefined;
    if (workPlane.kind === 'object') {
      const target = workPlane.objectId ? this.objects.get(workPlane.objectId)?.group : undefined;
      if (!target?.visible) {return undefined;}
      const hit = this.raycaster.intersectObject(target, true).find((item) => !item.object.name.startsWith('connection-port:'));
      point = hit?.point;
    } else {
      const plane = workPlaneEquation(workPlane);
      point = plane ? this.raycaster.ray.intersectPlane(plane, new THREE.Vector3()) ?? undefined : undefined;
    }
    return point ? { x: point.x, y: point.y, z: point.z } : undefined;
  }

  setSceneStructure(groups: SceneGroupDocument[], layers: SceneLayerDocument[], documents?: SceneObjectDocument[]): void {
    this.structure = { groups, layers };
    const byId = new Map(documents?.map((document) => [document.id, document]) ?? []);
    this.objects.forEach(({ document, group }) => {
      const updated = byId.get(document.id);
      if (updated) {this.objects.get(document.id)!.document = updated;}
      const current = updated ?? document;
      group.visible = isObjectEffectivelyVisible({ ...this.structure, objects: [current] } as SceneDocument, current);
    });
    if (this.selectedIds.every((id) => {
      const entry = this.objects.get(id);
      return !entry || isObjectLocked({ ...this.structure, objects: [entry.document] } as SceneDocument, entry.document);
    })) {this.transform.detach();}
  }

  setTransformMode(mode: TransformMode): void {
    this.transform.setMode(mode);
  }

  setTransformSpace(space: 'world' | 'local'): void {
    this.transform.setSpace(space);
  }

  setSnapping(enabled: boolean, positionStep: number, rotationStepDegrees: number, scaleStep: number): void {
    this.transform.setTranslationSnap(enabled && positionStep > 0 ? positionStep : null);
    this.transform.setRotationSnap(enabled && rotationStepDegrees > 0 ? rotationStepDegrees * Math.PI / 180 : null);
    this.transform.setScaleSnap(enabled && scaleStep > 0 ? scaleStep : null);
  }

  getWorldBounds(ids: string[]): Array<{ id: string; min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number }; position: SceneObjectDocument['position']; locked: boolean }> {
    const result: Array<{ id: string; min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number }; position: SceneObjectDocument['position']; locked: boolean }> = [];
    ids.forEach((id) => {
      const entry = this.objects.get(id);
      if (!entry || !entry.group.visible) {return;}
      entry.group.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(entry.group);
      if (!bounds.isEmpty()) {
        result.push({ id, min: { x: bounds.min.x, y: bounds.min.y, z: bounds.min.z }, max: { x: bounds.max.x, y: bounds.max.y, z: bounds.max.z }, position: { ...entry.document.position }, locked: isObjectLocked({ ...this.structure, objects: [entry.document] } as SceneDocument, entry.document) });
      }
    });
    return result;
  }

  startPlacement(document: SceneObjectDocument, snapStep?: number, workPlane?: SceneWorkPlane): void {
    this.cancelPlacement();
    const group = createEquipmentMesh(document);
    group.scale.set(document.scale.x, document.scale.y, document.scale.z);
    isolateEquipmentMaterials(group);
    group.traverse((object) => {
      if (object.name.startsWith('connection-port:')) {object.visible = false;}
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) {return;}
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((material) => {material.transparent = true; material.opacity = 0.4; material.depthWrite = false;});
    });
    group.renderOrder = 10;
    group.userData.isPlacementPreview = true;
    this.placement = { document: { ...document, position: { ...document.position } }, group, snapStep, workPlane: workPlane ?? { kind: 'horizontal', height: 0 } };
    this.scene.add(group);
    this.orbit.enabled = false;
  }

  updatePlacementAt(clientX: number, clientY: number, snapStep?: number): SceneObjectDocument | undefined {
    if (!this.placement) {return undefined;}
    const rect = this.renderer.domElement.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    if (localX < 0 || localY < 0 || localX > rect.width || localY > rect.height || rect.width <= 0 || rect.height <= 0) {return undefined;}
    this.pointer.set(localX / rect.width * 2 - 1, -(localY / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const workPlane = this.placement.workPlane;
    let point: THREE.Vector3 | undefined;
    let normal: THREE.Vector3;
    let placementPlane: THREE.Plane | undefined;
    if (workPlane.kind === 'object') {
      const target = workPlane.objectId ? this.objects.get(workPlane.objectId)?.group : undefined;
      if (!target?.visible) {return undefined;}
      target.updateMatrixWorld(true);
      const hit = this.raycaster.intersectObject(target, true).find((intersection) => intersection.object.name !== 'industrial-floor' && !intersection.object.name.startsWith('connection-port:'));
      if (!hit) {return undefined;}
      point = hit.point.clone();
      normal = hit.face ? hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize() : new THREE.Vector3(0, 1, 0);
      placementPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point);
    } else {
      placementPlane = workPlaneEquation(workPlane);
      normal = placementPlane?.normal.clone() ?? new THREE.Vector3(0, 1, 0);
      point = placementPlane ? this.raycaster.ray.intersectPlane(placementPlane, new THREE.Vector3()) ?? undefined : undefined;
    }
    if (!point || normal.lengthSq() < 1e-12) {return undefined;}
    const step = snapStep ?? this.placement.snapStep;
    if (step && step > 0) {
      const snapped = snapPosition({ x: point.x, y: point.y, z: point.z }, step);
      const snappedVector = new THREE.Vector3(snapped.x, snapped.y, snapped.z);
      point.copy(snappedVector).addScaledVector(normal, -placementPlane!.distanceToPoint(snappedVector));
    }
    this.placement.group.position.set(0, 0, 0);
    this.placement.group.rotation.set(this.placement.document.rotation.x, this.placement.document.rotation.y, this.placement.document.rotation.z);
    this.placement.group.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(this.placement.group);
    if (!bounds.isEmpty()) {
      const anchor = placeBoundsOnSurface(
        { min: { x: bounds.min.x, y: bounds.min.y, z: bounds.min.z }, max: { x: bounds.max.x, y: bounds.max.y, z: bounds.max.z } },
        { x: point.x, y: point.y, z: point.z }, { x: normal.x, y: normal.y, z: normal.z },
      );
      point.set(anchor.x, anchor.y, anchor.z);
    }
    const position = { x: point.x, y: point.y, z: point.z };
    this.placement.document.position = position;
    this.placement.group.position.set(position.x, position.y, position.z);
    this.applyPortSnap(this.placement.document, this.placement.group);
    return { ...this.placement.document, position: { ...this.placement.document.position }, rotation: { ...this.placement.document.rotation } };
  }

  updatePlacementTransform(position: SceneObjectDocument['position'], rotation: SceneObjectDocument['rotation']): void {
    if (!this.placement) {return;}
    this.placement.document.position = { ...position };
    this.placement.document.rotation = { ...rotation };
    this.placement.group.position.set(position.x, position.y, position.z);
    this.placement.group.rotation.set(rotation.x, rotation.y, rotation.z);
    this.placement.group.scale.set(this.placement.document.scale.x, this.placement.document.scale.y, this.placement.document.scale.z);
  }

  confirmPlacement(): SceneObjectDocument | undefined {
    if (!this.placement) {return undefined;}
    const document = { ...this.placement.document, position: { ...this.placement.document.position }, rotation: { ...this.placement.document.rotation } };
    this.cancelPlacement();
    return document;
  }

  getPlacementOverlaps(): string[] {
    if (!this.placement) {return [];}
    this.placement.group.updateMatrixWorld(true);
    const previewBounds = new THREE.Box3().setFromObject(this.placement.group);
    if (previewBounds.isEmpty()) {return [];}
    const matches: string[] = [];
    this.objects.forEach(({ document, group }, id) => {
      if (!group.visible || id === this.placement?.document.id) {return;}
      group.updateMatrixWorld(true);
      if (previewBounds.intersectsBox(new THREE.Box3().setFromObject(group))) {matches.push(document.name);}
    });
    return matches;
  }

  cancelPlacement(): void {
    if (!this.placement) {return;}
    this.scene.remove(this.placement.group);
    disposeSceneResources(this.placement.group);
    this.placement = undefined;
    this.previousPortSnapKey = undefined;
    this.callbacks.onPortSnap?.(undefined);
    this.orbit.enabled = this.editMode && !this.areaSelectionEnabled && !this.transformDragging;
  }

  setAreaSelectionEnabled(enabled: boolean): void {
    this.cancelAreaSelection();
    this.areaSelectionEnabled = enabled;
    if (enabled) {this.transform.detach();}
    else {this.selectMany(this.selectedIds, this.selectedId);}
    if (!enabled && this.areaSelectionOverlay) {
      this.areaSelectionOverlay.remove();
      this.areaSelectionOverlay = undefined;
    }
    this.orbit.enabled = !enabled && !this.placement && !this.transformDragging;
  }

  setAreaSelectionMode(mode: 'center' | 'intersect' | 'contain'): void {this.areaSelectionMode = mode;}

  setPipeToolActive(enabled: boolean): void {
    this.pipeToolActive = enabled;
    if (enabled) {this.transform.detach(); this.cancelAreaSelection();}
    else {this.selectMany(this.selectedIds, this.selectedId);}
  }

  setEditMode(enabled: boolean): void {
    this.editMode = enabled;
    if (!enabled) {this.cancelPlacement(); this.setAreaSelectionEnabled(false);}
    this.objects.forEach(({ group }) => group.traverse((object) => { if (object.name.startsWith('connection-port:')) {object.visible = enabled;} }));
    if (!enabled) {this.transform.detach();}
    else {this.selectMany(this.selectedIds, this.selectedId);}
  }

  /** Allows read-only equipment inspection without enabling transform controls. */
  setOperationalSelectionEnabled(enabled: boolean): void {
    this.operationalSelectionEnabled = enabled;
  }

  setActive(active: boolean): void {
    if (this.active === active) {return;}
    this.active = active;
    cancelAnimationFrame(this.frameId);
    this.lastFrame = 0;
    if (!active) {this.restoreAnimationTransforms();}
    if (active) {this.resize();}
  }

  setProjection(projection: 'perspective' | 'orthographic'): void {
    if ((projection === 'orthographic') === (this.camera instanceof THREE.OrthographicCamera)) {return;}
    const current = this.camera;
    const width = this.renderer.domElement.clientWidth || 1;
    const height = this.renderer.domElement.clientHeight || 1;
    const distance = Math.max(0.1, current.position.distanceTo(this.orbit.target));
    const frustumHeight = current instanceof THREE.OrthographicCamera
      ? current.top * 2 / Math.max(0.1, current.zoom)
      : 2 * distance * Math.tan(THREE.MathUtils.degToRad(current.fov / 2));
    this.orthoFrustum = Math.max(0.05, frustumHeight / 2);
    const replacement = projection === 'orthographic'
      ? new THREE.OrthographicCamera(-this.orthoFrustum * width / height, this.orthoFrustum * width / height, this.orthoFrustum, -this.orthoFrustum, 0.1, 1000)
      : new THREE.PerspectiveCamera(48, width / height, 0.1, 1000);
    replacement.position.copy(current.position);
    replacement.up.copy(current.up);
    replacement.lookAt(this.orbit.target);
    if (projection === 'perspective' && replacement instanceof THREE.PerspectiveCamera) {
      const perspectiveDistance = this.orthoFrustum / Math.tan(THREE.MathUtils.degToRad(replacement.fov / 2));
      replacement.position.copy(this.orbit.target).add(current.position.clone().sub(this.orbit.target).normalize().multiplyScalar(perspectiveDistance));
    }
    this.orbit.object = replacement;
    this.transform.camera = replacement;
    this.camera = replacement;
    this.orbit.update();
    this.emitCamera(true);
  }

  setHelpers(showGrid: boolean, showAxes: boolean): void {
    this.grid.visible = showGrid;
    this.axes.visible = showAxes;
  }

  setEnvironment(environment: SceneEnvironment): void {
    this.scene.background = environment.transparentBackground ? null : new THREE.Color(environment.backgroundColor);
    this.renderer.setClearColor(environment.backgroundColor, environment.transparentBackground ? 0 : 1);
    this.floor.visible = environment.floorVisible;
    (this.floor.material as THREE.MeshStandardMaterial).color.set(environment.floorColor);
    this.ambientLight.intensity = environment.ambientIntensity;
    this.keyLight.intensity = environment.directionalIntensity;
    this.keyLight.position.set(environment.directionalPosition.x, environment.directionalPosition.y, environment.directionalPosition.z);
    this.scene.fog = environment.fogEnabled ? new THREE.Fog(environment.fogColor, environment.fogNear, environment.fogFar) : null;
  }

  setGridSettings(visible: boolean, size = this.gridSize, spacing = this.gridSpacing): void {
    const safeSize = THREE.MathUtils.clamp(Number.isFinite(size) ? size : this.gridSize, 1, 1000);
    const safeSpacing = THREE.MathUtils.clamp(Number.isFinite(spacing) ? spacing : this.gridSpacing, 0.05, safeSize);
    if (safeSize !== this.gridSize || safeSpacing !== this.gridSpacing) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      (Array.isArray(this.grid.material) ? this.grid.material : [this.grid.material]).forEach((material) => material.dispose());
      this.gridSize = safeSize;
      this.gridSpacing = safeSpacing;
      this.grid = new THREE.GridHelper(safeSize, Math.max(1, Math.round(safeSize / safeSpacing)), '#4d6477', '#2a3d4d');
      this.grid.position.y = -0.04;
      this.scene.add(this.grid);
    }
    this.grid.visible = visible;
  }

  setPortSnapOptions(enabled: boolean, radius: number): void {
    this.portSnapEnabled = enabled;
    this.portSnapRadius = THREE.MathUtils.clamp(Number.isFinite(radius) ? radius : 0.35, 0.05, 10);
    if (!enabled) {this.previousPortSnapKey = undefined; this.callbacks.onPortSnap?.(undefined);}
  }

  private applyPortSnap(document: SceneObjectDocument, group: THREE.Group): void {
    if (!this.portSnapEnabled) {return;}
    const scene: SceneDocument = {
      schemaVersion: VISION3D_SCHEMA_VERSION, id: 'transient-snap', name: 'transient-snap',
      camera: { projection: 'perspective', position: { x: 0, y: 0, z: 1 }, target: { x: 0, y: 0, z: 0 } },
      showGrid: false, showAxes: false, shadowsEnabled: false,
      objects: [...Array.from(this.objects.values()).map((entry) => entry.document).filter((item) => item.id !== document.id), document],
      groups: this.structure.groups, layers: this.structure.layers,
    };
    const candidates = findPipePortCandidates(scene, document.id, this.portSnapRadius);
    const candidate = chooseStablePortCandidate(candidates, this.previousPortSnapKey);
    this.previousPortSnapKey = candidate?.key;
    if (!candidate) {this.callbacks.onPortSnap?.(undefined); return;}
    document.position = { ...candidate.alignment.position };
    document.rotation = { ...candidate.alignment.rotation };
    group.position.set(document.position.x, document.position.y, document.position.z);
    group.rotation.set(document.rotation.x, document.rotation.y, document.rotation.z);
    this.callbacks.onPortSnap?.({ sourcePortId: candidate.sourcePortId, targetObjectId: candidate.targetObjectId, targetPortId: candidate.targetPortId, compatibility: candidate.compatibility });
  }

  setStandardView(view: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'isometric'): void {
    const directions: Record<typeof view, THREE.Vector3> = {
      top: new THREE.Vector3(0, 1, 0), bottom: new THREE.Vector3(0, -1, 0), front: new THREE.Vector3(0, 0, 1),
      back: new THREE.Vector3(0, 0, -1), left: new THREE.Vector3(-1, 0, 0), right: new THREE.Vector3(1, 0, 0),
      isometric: new THREE.Vector3(1, 0.8, 1).normalize(),
    };
    const target = this.orbit.target.clone();
    const distance = Math.max(8, this.camera.position.distanceTo(target));
    this.camera.up.set(0, 1, 0);
    if (view === 'top') {this.camera.up.set(0, 0, -1);}
    if (view === 'bottom') {this.camera.up.set(0, 0, 1);}
    this.camera.position.copy(target).addScaledVector(directions[view], distance);
    this.camera.lookAt(target);
    this.orbit.update();
    this.emitCamera(true);
  }

  getCameraView(id: string, name: string): SceneCameraView {
    return { id, name, projection: this.camera instanceof THREE.OrthographicCamera ? 'orthographic' : 'perspective', position: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z }, target: { x: this.orbit.target.x, y: this.orbit.target.y, z: this.orbit.target.z }, zoom: this.camera.zoom };
  }

  restoreCameraView(view: SceneCameraView): void {
    this.setProjection(view.projection);
    this.camera.position.set(view.position.x, view.position.y, view.position.z);
    this.camera.zoom = view.zoom ?? 1;
    this.camera.updateProjectionMatrix();
    this.orbit.target.set(view.target.x, view.target.y, view.target.z);
    this.camera.lookAt(this.orbit.target);
    this.orbit.update();
    this.emitCamera(true);
  }

  frameScene(): void { this.frameSelection(Array.from(this.objects.keys())); }

  getOverlayPosition(id: string): { x: number; y: number; visible: boolean } | undefined {
    const entry = this.objects.get(id);
    if (!entry || !entry.group.visible) {return undefined;}
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (width <= 0 || height <= 0) {return undefined;}
    this.camera.updateMatrixWorld();
    const position = entry.group.getWorldPosition(new THREE.Vector3());
    position.y += 1.2 * Math.max(0.5, entry.group.scale.y);
    position.project(this.camera);
    const x = (position.x + 1) * width / 2;
    const y = (1 - position.y) * height / 2;
    return { x, y, visible: position.z >= -1 && position.z <= 1 && x >= 0 && x <= width && y >= 0 && y <= height };
  }

  getPortOverlayPosition(objectId: string, portId: string): { x: number; y: number; visible: boolean } | undefined {
    const entry = this.objects.get(objectId);
    const marker = entry?.group.getObjectByName(`connection-port:${portId}`);
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (!entry || !marker || !entry.group.visible || width <= 0 || height <= 0) {return undefined;}
    this.camera.updateMatrixWorld();
    entry.group.updateMatrixWorld(true);
    const position = marker.getWorldPosition(new THREE.Vector3()).project(this.camera);
    const x = (position.x + 1) * width / 2;
    const y = (1 - position.y) * height / 2;
    return { x, y, visible: position.z >= -1 && position.z <= 1 && x >= 0 && x <= width && y >= 0 && y <= height };
  }

  setSimulation(speed: number, temperature: number | undefined, playing: boolean, samples: Record<string, DataSample>): void {
    this.simulationSpeed = speed;
    this.simulationTemperature = temperature;
    this.simulationPlaying = playing;
    this.samples = samples;
  }

  setQualityProfile(profile: GraphicsQualityProfile): void {
    const selected = profile in GRAPHICS_QUALITY_PROFILES ? profile : 'automatic';
    const settings = GRAPHICS_QUALITY_PROFILES[selected];
    this.qualityProfile = selected;
    this.automaticPixelRatio = selected === 'automatic' ? Math.min(1, window.devicePixelRatio || 1) : settings.pixelRatio;
    this.minimumFrameIntervalMs = 1000 / settings.maxFps;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.automaticPixelRatio));
    this.renderer.setSize(Math.max(1, this.host.clientWidth), Math.max(1, this.host.clientHeight), false);
    this.setShadows(settings.shadows);
    this.lastFrame = 0;
  }

  getDiagnostics(): Pick<EngineMetrics, 'renderer' | 'qualityProfile' | 'objectCount' | 'visibleObjectCount' | 'drawCalls' | 'triangles' | 'geometries' | 'materials' | 'heapBytes' | 'firstRenderMs' | 'fps' | 'frameTimeMs' | 'activeMotionPaths' | 'transportAnimations' | 'flowAnimations' | 'transientProducts' | 'flowMarkers' | 'invalidMotionReferences' | 'motionLimitsReached' | 'pausedMotions'> {
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    const materials = new Set<THREE.Material>();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((item) => materials.add(item));}
    });
    return {
      renderer: this.getRendererName(), qualityProfile: this.qualityProfile,
      ...this.motionDiagnostics,
      objectCount: this.objects.size,
      visibleObjectCount: Array.from(this.objects.values()).filter(({ group }) => group.visible).length,
      drawCalls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries, materials: materials.size,
      ...(memory ? { heapBytes: memory.usedJSHeapSize } : {}),
      ...(this.firstRenderMs !== undefined ? { firstRenderMs: this.firstRenderMs } : {}),
      fps: Math.round(this.fpsFrames * 1000 / Math.max(1, performance.now() - this.fpsStartedAt)),
      frameTimeMs: this.frameTimeTotal / Math.max(1, this.fpsFrames - 1),
    };
  }

  private getRendererName(): string {
    return this.rendererName;
  }

  private readRendererName(): string {
    const gl = this.renderer.getContext();
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info') as { UNMASKED_RENDERER_WEBGL: number } | null;
    return String(gl.getParameter(debugInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
  }

  private applyBoundProperty(group: THREE.Group, property: SceneObjectDocument['bindings'][number]['property'], value: number | boolean | string): void {
    const dynamicKeys = ['liquidLevel','materialLevel','flowRate','flowDirection','flowSpeed','flowVisible','valveOpening','pistonExtension','fanSpeed','pressure','current','vibration','loadWeight','bridgePosition','trolleyPosition','hookHeight','signalState','materialTemperature'];
    if (dynamicKeys.includes(property)) {group.userData[property] = value;}
    const vectorTarget = property.startsWith('position.') ? group.position
      : property.startsWith('rotation.') ? group.rotation
        : property.startsWith('scale.') ? group.scale : undefined;
    if (vectorTarget) {
      const axis = property.slice(-1) as 'x' | 'y' | 'z';
      if (typeof value === 'number' && Number.isFinite(value)) {vectorTarget[axis] = Math.max(-10000, Math.min(10000, value));}
      return;
    }
    if (property === 'visible' && typeof value === 'boolean') {group.visible = value;}
    if (property === 'operatingState') {group.userData.operatingState = value;}
    if (property === 'label' && typeof value === 'string') {group.userData.operatingLabel = value.slice(0, 120);}
    if (property === 'color' && typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) {
      isolateEquipmentMaterials(group);
      group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) {
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          materials.forEach((material) => { if ('color' in material) {(material as THREE.MeshStandardMaterial).color.set(value);} });
        }
      });
    }
    if (property === 'opacity' && typeof value === 'number') {
      isolateEquipmentMaterials(group);
      const opacity = Math.max(0, Math.min(1, value));
      group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) {(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => { material.transparent = opacity < 1; material.opacity = opacity; });}
      });
    }
    if (property === 'material.emissiveIntensity' && typeof value === 'number') {
      isolateEquipmentMaterials(group);
      const intensity = Math.max(0, Math.min(10, value));
      group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) {(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => { if ('emissiveIntensity' in material) {(material as THREE.MeshStandardMaterial).emissiveIntensity = intensity;} });}
      });
    }
    if (property === 'signalState') {
      isolateEquipmentMaterials(group);
      const active = typeof value === 'string' ? value.toLowerCase() : String(value);
      group.traverse((object) => {
        if (!object.name.startsWith('signal-lamp-')) {return;}
        const index = Number(object.name.slice(-1));
        const enabled = active === String(index) || active === ['green','attention','alarm'][index] || (typeof value === 'number' && value === index + 1);
        const lamp = object as THREE.Mesh;
        const mat = lamp.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = enabled ? 2.2 : 0.08;
        mat.opacity = enabled ? 1 : 0.48;
      });
    }
  }

  select(id: string | undefined): void {
    this.selectMany(id ? [id] : [], id);
  }

  selectMany(ids: string[], primaryId?: string): void {
    // A prior single selection can leave TransformControls attached when the new
    // selection is empty. Always detach before computing and attaching the next one.
    this.transform.detach();
    this.customTransformTarget = undefined;
    if (this.selectionOutline) {
      this.scene.remove(this.selectionOutline);
      this.selectionOutline.geometry.dispose();
      (this.selectionOutline.material as THREE.Material).dispose();
      this.selectionOutline = undefined;
    }
    if (this.multiSelectionOutline) {
      this.scene.remove(this.multiSelectionOutline);
      this.multiSelectionOutline.geometry.dispose();
      (this.multiSelectionOutline.material as THREE.Material).dispose();
      this.multiSelectionOutline = undefined;
    }
    if (this.selectionPivot) {
      this.scene.remove(this.selectionPivot);
      this.selectionPivot = undefined;
    }
    this.multiTransformBaseline = undefined;
    this.selectedIds = [...new Set(ids)].filter((id) => this.objects.has(id));
    this.selectedId = primaryId && this.selectedIds.includes(primaryId) ? primaryId : this.selectedIds[0];
    const primary = this.selectedId ? this.objects.get(this.selectedId) : undefined;
    if (this.selectedIds.length > 1) {
      const editable = this.selectedIds.filter((id) => {
        const item = this.objects.get(id)!;
        return !isObjectLocked({ ...this.structure, objects: [item.document] } as SceneDocument, item.document);
      });
      if (editable.length > 1) {
        const bounds = new THREE.Box3();
        editable.forEach((id) => bounds.expandByObject(this.objects.get(id)!.group));
        const pivot = new THREE.Group();
        pivot.name = 'multi-selection-transform-pivot';
        bounds.getCenter(pivot.position);
        this.selectionPivot = pivot;
        this.scene.add(pivot);
        if (this.editMode) {this.transform.attach(pivot);}
        this.multiSelectionOutline = new THREE.Box3Helper(bounds, '#f2ab42');
        this.scene.add(this.multiSelectionOutline);
      }
    } else if (primary) {
      const locked = isObjectLocked({ ...this.structure, objects: [primary.document] } as SceneDocument, primary.document);
      if (this.editMode && !locked) {this.transform.attach(primary.group);}
      this.selectionOutline = new THREE.BoxHelper(primary.group, '#f2ab42');
      this.scene.add(this.selectionOutline);
    }
    if (!this.editMode || (primary && isObjectLocked({ ...this.structure, objects: [primary.document] } as SceneDocument, primary.document))) {this.transform.detach();}
    this.callbacks.onSelect(this.selectedId);
    this.callbacks.onSelectionChange?.([...this.selectedIds], this.selectedId);
  }

  private beginMultiTransform(): void {
    if (!this.selectionPivot || this.selectedIds.length < 2) {return;}
    this.selectionPivot.updateMatrix();
    this.pivotStartInverse.copy(this.selectionPivot.matrix).invert();
    this.multiTransformBaseline = new Map();
    this.selectedIds.forEach((id) => {
      const entry = this.objects.get(id);
      if (!entry || isObjectLocked({ ...this.structure, objects: [entry.document] } as SceneDocument, entry.document)) {return;}
      this.multiTransformBaseline!.set(id, {
        position: entry.group.position.clone(),
        quaternion: entry.group.quaternion.clone(),
        scale: entry.group.scale.clone(),
      });
    });
  }

  private emitMultiTransform(): void {
    if (!this.selectionPivot) {return;}
    if (!this.multiTransformBaseline) {this.beginMultiTransform();}
    if (!this.multiTransformBaseline) {return;}
    this.selectionPivot.updateMatrix();
    this.multiDelta.multiplyMatrices(this.selectionPivot.matrix, this.pivotStartInverse);
    const transforms: Array<{ id: string; position: SceneObjectDocument['position']; rotation: SceneObjectDocument['rotation']; scale: SceneObjectDocument['scale'] }> = [];
    this.multiTransformBaseline.forEach((baseline, id) => {
      const entry = this.objects.get(id);
      if (!entry) {return;}
      this.baselineMatrix.compose(baseline.position, baseline.quaternion, baseline.scale);
      this.transformedMatrix.multiplyMatrices(this.multiDelta, this.baselineMatrix);
      this.transformedMatrix.decompose(entry.group.position, entry.group.quaternion, entry.group.scale);
      this.transformedEuler.setFromQuaternion(entry.group.quaternion, 'XYZ');
      const position = { x: entry.group.position.x, y: entry.group.position.y, z: entry.group.position.z };
      const rotation = { x: this.transformedEuler.x, y: this.transformedEuler.y, z: this.transformedEuler.z };
      const scale = { x: entry.group.scale.x, y: entry.group.scale.y, z: entry.group.scale.z };
      entry.group.scale.set(clampScale(scale.x), clampScale(scale.y), clampScale(scale.z));
      scale.x = entry.group.scale.x; scale.y = entry.group.scale.y; scale.z = entry.group.scale.z;
      entry.document.position = position;
      entry.document.rotation = rotation;
      entry.document.scale = scale;
      if (entry.document.type === 'sheet') {entry.group.userData.animationBaseX = position.x;}
      transforms.push({ id, position, rotation, scale });
    });
    this.callbacks.onTransformBatch?.(transforms);
  }

  resetCamera(): void {
    this.camera.position.set(8, 7, 10);
    this.orbit.target.set(0, 0.7, 0);
    this.orbit.update();
  }

  frameSelection(ids: string[]): void {
    const bounds = new THREE.Box3();
    ids.forEach((id) => {
      const entry = this.objects.get(id);
      if (entry?.group.visible) {entry.group.updateMatrixWorld(true); bounds.expandByObject(entry.group);}
    });
    if (bounds.isEmpty()) {return;}
    const center = bounds.getCenter(new THREE.Vector3());
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const direction = this.camera.position.clone().sub(this.orbit.target).normalize();
    if (this.camera instanceof THREE.PerspectiveCamera) {
      const distance = Math.max(2, sphere.radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.25);
      this.camera.position.copy(center).addScaledVector(direction, distance);
    } else {
      const width = bounds.max.x - bounds.min.x;
      const height = bounds.max.y - bounds.min.y;
      const depth = bounds.max.z - bounds.min.z;
      const fit = Math.max(width / Math.max(this.host.clientWidth / this.host.clientHeight, 0.1), height, depth, 1);
      this.camera.zoom = THREE.MathUtils.clamp(12 / fit, 0.2, 10);
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(center).addScaledVector(direction, Math.max(2, sphere.radius * 2));
    }
    this.orbit.target.copy(center);
    this.orbit.update();
    this.emitCamera(true);
  }

  centerCamera(): void {
    const box = new THREE.Box3();
    this.objects.forEach(({ group }) => { if (group.visible) {box.expandByObject(group);} });
    if (box.isEmpty()) {return;}
    const center = box.getCenter(new THREE.Vector3());
    this.orbit.target.copy(center);
    this.camera.position.set(center.x + 8, center.y + 7, center.z + 10);
    this.orbit.update();
  }

  setShadows(enabled: boolean): void {
    this.renderer.shadowMap.enabled = enabled;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.traverse((object) => { if ((object as THREE.Mesh).isMesh) {object.castShadow = enabled;} });
  }

  dispose(): void {
    if (!this.running) {return;}
    this.clearRuntimeOverrides();
    this.restoreAnimationTransforms();
    this.restoreAnimationMaterials(true);
    this.restoreAnimationVisibility();
    this.animationRuntimeStates = {};
    this.setCustomModelPreview(undefined);
    this.clearCustomNodeHighlight();
    const disposeStarted = performance.now();
    this.running = false;
    this.cancelPlacement();
    this.cancelAreaSelection();
    this.areaSelectionOverlay?.remove();
    this.areaSelectionOverlay = undefined;
    cancelAnimationFrame(this.frameId);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.removeEventListener('pointerdown', this.onAreaPointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.onAreaPointerMove);
    this.renderer.domElement.removeEventListener('pointerup', this.onAreaPointerUp);
    this.renderer.domElement.removeEventListener('pointermove', this.onPlacementPointerMove);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.resizeObserver.disconnect();
    this.transform.dispose();
    this.orbit.dispose();
    this.objects.clear();
    this.clearMotionObjects();
    const resourceDisposeStarted = performance.now();
    disposeSceneResources(this.scene);
    const resourceDisposeMs = performance.now() - resourceDisposeStarted;
    const rendererDisposeStarted = performance.now();
    this.renderer.dispose();
    const rendererDisposeMs = performance.now() - rendererDisposeStarted;
    const contextLossStarted = performance.now();
    this.renderer.forceContextLoss();
    const contextLossMs = performance.now() - contextLossStarted;
    const canvasRemoveStarted = performance.now();
    this.renderer.domElement.remove();
    this.disposeTimings = {
      totalMs: performance.now() - disposeStarted,
      resourceDisposeMs,
      rendererDisposeMs,
      contextLossMs,
      canvasRemoveMs: performance.now() - canvasRemoveStarted,
    };
  }

  getDisposeTimings(): SceneDisposeTimings | undefined {
    return this.disposeTimings;
  }

  private selectFromPointer(event: PointerEvent): void {
    if (!this.editMode && !this.operationalSelectionEnabled) {return;}
    if (this.transformDragging || this.placement || this.areaSelectionEnabled || this.pipeToolActive || event.button !== 0) {return;}
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(Array.from(this.objects.values()).map((item) => item.group), true);
    const hit = hits[0]?.object;
    const selected = hit?.userData.objectId as string | undefined;
    const customNodeId = hit?.userData.customNodeId as string | undefined;
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      const next = toggleObjectSelection(this.selectedIds, selected, true);
      this.selectMany(next, selected && next.includes(selected) ? selected : this.selectedId);
    } else {
      this.select(selected);
    }
    if (selected && customNodeId && !(event.ctrlKey || event.metaKey || event.shiftKey)) {this.callbacks.onCustomNodeSelect?.(selected, customNodeId);}
  }

  private emitTransform(): void {
    if (this.customTransformTarget) {this.emitCustomNodeTransform(false); return;}
    if (this.selectionPivot) {this.emitMultiTransform(); return;}
    const entry = this.selectedId ? this.objects.get(this.selectedId) : undefined;
    if (!entry) {return;}
    entry.group.scale.set(clampScale(entry.group.scale.x), clampScale(entry.group.scale.y), clampScale(entry.group.scale.z));
    const scale = { x: entry.group.scale.x, y: entry.group.scale.y, z: entry.group.scale.z };
    entry.document.position = { x: entry.group.position.x, y: entry.group.position.y, z: entry.group.position.z };
    entry.document.rotation = { x: entry.group.rotation.x, y: entry.group.rotation.y, z: entry.group.rotation.z };
    this.applyPortSnap(entry.document, entry.group);
    const { x, y, z } = entry.group.position;
    const rotation = { x: entry.group.rotation.x, y: entry.group.rotation.y, z: entry.group.rotation.z };
    entry.document.position = { x, y, z };
    if (entry.document.type === 'sheet') {entry.group.userData.animationBaseX = x;}
    entry.document.rotation = rotation;
    entry.document.scale = scale;
    this.callbacks.onTransform(entry.document.id, { x, y, z }, rotation, scale);
  }

  private beginAreaSelection(event: PointerEvent): void {
    if (!this.areaSelectionEnabled || event.button !== 0 || this.placement || this.transformDragging) {return;}
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.areaSelectionStart = new THREE.Vector2(event.clientX - rect.left, event.clientY - rect.top);
    this.orbit.enabled = false;
    if (!this.areaSelectionOverlay) {
      const overlay = document.createElement('div');
      overlay.setAttribute('aria-hidden', 'true');
      Object.assign(overlay.style, { position: 'absolute', display: 'none', pointerEvents: 'none', zIndex: '30', border: '1px solid #66c7ef', background: 'rgba(54,164,211,.16)', boxSizing: 'border-box' });
      this.host.appendChild(overlay);
      this.areaSelectionOverlay = overlay;
    }
    this.areaSelectionOverlay.style.display = 'block';
    this.areaSelectionOverlay.style.left = `${this.areaSelectionStart.x}px`;
    this.areaSelectionOverlay.style.top = `${this.areaSelectionStart.y}px`;
    this.areaSelectionOverlay.style.width = '0px';
    this.areaSelectionOverlay.style.height = '0px';
    this.renderer.domElement.setPointerCapture?.(event.pointerId);
    event.stopImmediatePropagation();
    event.preventDefault();
  }

  private updateAreaSelection(event: PointerEvent): void {
    if (!this.areaSelectionStart || !this.areaSelectionOverlay) {return;}
    event.stopImmediatePropagation();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const currentX = event.clientX - rect.left;
    const currentY = event.clientY - rect.top;
    this.areaSelectionOverlay.style.left = `${Math.min(currentX, this.areaSelectionStart.x)}px`;
    this.areaSelectionOverlay.style.top = `${Math.min(currentY, this.areaSelectionStart.y)}px`;
    this.areaSelectionOverlay.style.width = `${Math.abs(currentX - this.areaSelectionStart.x)}px`;
    this.areaSelectionOverlay.style.height = `${Math.abs(currentY - this.areaSelectionStart.y)}px`;
  }

  private finishAreaSelection(event: PointerEvent): void {
    if (!this.areaSelectionStart) {return;}
    event.stopImmediatePropagation();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const end = new THREE.Vector2(event.clientX - rect.left, event.clientY - rect.top);
    const left = Math.min(end.x, this.areaSelectionStart.x);
    const right = Math.max(end.x, this.areaSelectionStart.x);
    const top = Math.min(end.y, this.areaSelectionStart.y);
    const bottom = Math.max(end.y, this.areaSelectionStart.y);
    this.areaSelectionStart = undefined;
    if (this.areaSelectionOverlay) {this.areaSelectionOverlay.style.display = 'none';}
    this.orbit.enabled = true;
    if (right - left < 4 || bottom - top < 4) {return;}
    this.camera.updateMatrixWorld(true);
    const found: string[] = [];
    this.objects.forEach(({ document, group }) => {
      if (!group.visible) {return;}
      group.updateMatrixWorld(true);
      const world = new THREE.Box3().setFromObject(group);
      const projected = [
        new THREE.Vector3(world.min.x, world.min.y, world.min.z), new THREE.Vector3(world.min.x, world.min.y, world.max.z),
        new THREE.Vector3(world.min.x, world.max.y, world.min.z), new THREE.Vector3(world.min.x, world.max.y, world.max.z),
        new THREE.Vector3(world.max.x, world.min.y, world.min.z), new THREE.Vector3(world.max.x, world.min.y, world.max.z),
        new THREE.Vector3(world.max.x, world.max.y, world.min.z), new THREE.Vector3(world.max.x, world.max.y, world.max.z),
      ].map((point) => point.project(this.camera)).filter((point) => point.z >= -1 && point.z <= 1)
        .map((point) => ({ x: (point.x + 1) * rect.width / 2, y: (1 - point.y) * rect.height / 2 }));
      if (!projected.length) {return;}
      const bounds = { left: Math.min(...projected.map((point) => point.x)), right: Math.max(...projected.map((point) => point.x)), top: Math.min(...projected.map((point) => point.y)), bottom: Math.max(...projected.map((point) => point.y)) };
      const center = { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
      const selected = this.areaSelectionMode === 'center'
        ? center.x >= left && center.x <= right && center.y >= top && center.y <= bottom
        : this.areaSelectionMode === 'intersect'
          ? bounds.left <= right && bounds.right >= left && bounds.top <= bottom && bounds.bottom >= top
          : bounds.left >= left && bounds.right <= right && bounds.top >= top && bounds.bottom <= bottom;
      if (selected) {found.push(document.id);}
    });
    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    const selected = additive ? [...new Set([...this.selectedIds, ...found])] : found;
    this.selectMany(selected, selected[selected.length - 1]);
  }

  private cancelAreaSelection(): void {
    this.areaSelectionStart = undefined;
    if (this.areaSelectionOverlay) {this.areaSelectionOverlay.style.display = 'none';}
    this.orbit.enabled = !this.placement && !this.transformDragging && !this.areaSelectionEnabled;
  }

  private emitCamera = (force = false): void => {
    const now = Date.now();
    if (!force && now - this.lastCameraUpdate < 160) {return;}
    this.lastCameraUpdate = now;
    this.callbacks.onCamera(
      { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      { x: this.orbit.target.x, y: this.orbit.target.y, z: this.orbit.target.z },
      this.camera instanceof THREE.OrthographicCamera ? 'orthographic' : 'perspective',
      this.camera.zoom,
      force,
    );
  };

  private resize(): void {
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    this.viewportVisible = width > 0 && height > 0;
    if (!this.viewportVisible) {
      cancelAnimationFrame(this.frameId);
      return;
    }
    if (this.camera instanceof THREE.PerspectiveCamera) {this.camera.aspect = width / height;}
    else {
      this.camera.left = -this.orthoFrustum * width / height;
      this.camera.right = this.orthoFrustum * width / height;
      this.camera.top = this.orthoFrustum;
      this.camera.bottom = -this.orthoFrustum;
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(Math.max(1, width), Math.max(1, height));
    if (this.running && this.active && !document.hidden) {
      this.lastFrame = 0;
      this.scheduleFrame();
    }
  }

  private scheduleFrame(): void {
    if (!this.running || !this.active || document.hidden || !this.viewportVisible) {return;}
    cancelAnimationFrame(this.frameId);
    this.frameId = requestAnimationFrame(this.frame);
  }
}
