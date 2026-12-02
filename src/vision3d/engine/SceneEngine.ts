import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { createEquipmentMesh, isolateEquipmentMaterials, updateEquipmentAlarm, updateEquipmentAnimation, updateEquipmentParameters } from '../equipment/EquipmentFactory';
import type { DataSample, SceneDocument, SceneObjectDocument } from '../scene/SceneDocument';
import { resolveBindingSample } from '../bindings/BindingEngine';
import { disposeSceneResources } from './ResourceManager';
import { GRAPHICS_QUALITY_PROFILES, type GraphicsQualityProfile } from './GraphicsQuality';

export type TransformMode = 'translate' | 'rotate' | 'scale';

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
}

export interface SceneEngineCallbacks {
  onSelect: (id: string | undefined) => void;
  onTransform: (id: string, position: SceneObjectDocument['position'], rotation: SceneObjectDocument['rotation'], scale: SceneObjectDocument['scale']) => void;
  onMetrics: (metrics: EngineMetrics) => void;
  onCamera: (position: SceneDocument['camera']['position'], target: SceneDocument['camera']['target']) => void;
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

export class SceneEngine {
  readonly scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly renderer: THREE.WebGLRenderer;

  private readonly orbit: OrbitControls;
  private readonly transform: TransformControls;
  private readonly objects = new Map<string, EngineObject>();
  private readonly bindingValues = new Map<string, Map<SceneObjectDocument['bindings'][number]['property'], number | boolean | string>>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly resizeObserver: ResizeObserver;
  private readonly host: HTMLElement;
  private readonly grid: THREE.GridHelper;
  private readonly axes: THREE.AxesHelper;
  private readonly callbacks: SceneEngineCallbacks;
  private selectedId?: string;
  private selectionOutline?: THREE.BoxHelper;
  private frameId = 0;
  private lastFrame = 0;
  private fpsFrames = 0;
  private fpsStartedAt = 0;
  private frameTimeTotal = 0;
  private firstRenderMs?: number;
  private readonly createdAt = performance.now();
  private running = false;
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
    if (document.hidden || !this.viewportVisible) {
      cancelAnimationFrame(this.frameId);
    } else if (this.running) {
      this.lastFrame = 0;
      this.scheduleFrame();
    }
  };
  private onPointerUp = (event: PointerEvent) => this.selectFromPointer(event);
  private onContextLost = (event: Event) => event.preventDefault();
  private onContextRestored = () => {
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  };

  private constructor(container: HTMLElement, sceneDocument: SceneDocument, callbacks: SceneEngineCallbacks) {
    this.host = container;
    this.callbacks = callbacks;
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    if (sceneDocument.camera.projection === 'orthographic') {
      const frustum = 9;
      this.camera = new THREE.OrthographicCamera(-frustum * width / height, frustum * width / height, frustum, -frustum, 0.1, 500);
    } else {
      this.camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 500);
    }
    this.camera.position.set(sceneDocument.camera.position.x, sceneDocument.camera.position.y, sceneDocument.camera.position.z);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
    this.rendererName = this.readRendererName();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height);
    this.renderer.setClearColor('#101a23');
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = false;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.setAttribute('aria-label', 'Cena industrial 3D');
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);

    this.scene.background = new THREE.Color('#101a23');
    this.scene.fog = new THREE.Fog('#101a23', 25, 75);
    this.scene.add(new THREE.HemisphereLight('#d9e7f1', '#27313a', 2.2));
    const key = new THREE.DirectionalLight('#fff3dc', 3.1);
    key.position.set(-6, 12, 8);
    key.castShadow = true;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight('#9ccfff', 1.2);
    fill.position.set(8, 7, -8);
    this.scene.add(fill);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(32, 18), new THREE.MeshStandardMaterial({ color: '#29343d', metalness: 0.18, roughness: 0.86 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.08;
    floor.receiveShadow = true;
    floor.name = 'industrial-floor';
    this.scene.add(floor);

    this.grid = new THREE.GridHelper(32, 32, '#4d6477', '#2a3d4d');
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
    if (!this.running || document.hidden || !this.viewportVisible) {return;}
    if (this.lastFrame !== 0 && this.minimumFrameIntervalMs > 0 && time - this.lastFrame < this.minimumFrameIntervalMs) {
      this.scheduleFrame();
      return;
    }
    const delta = this.lastFrame === 0 ? 0 : Math.min((time - this.lastFrame) / 1000, 0.05);
    if (this.lastFrame !== 0) {this.frameTimeTotal += time - this.lastFrame;}
    this.lastFrame = time;
    this.orbit.update();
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
      updateEquipmentAnimation(group, objectDocument.type, delta * (this.simulationPlaying ? 1 : 0), speed, temperature);
      this.bindingValues.set(objectDocument.id, lastValues);
    }
    if (this.selectionOutline && this.selectedId) {
      const selected = this.objects.get(this.selectedId)?.group;
      if (selected) {this.selectionOutline.update(selected);}
    }
    this.renderer.render(this.scene, this.camera);
    if (this.firstRenderMs === undefined) {this.firstRenderMs = time - this.createdAt;}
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
    this.orbit.target.set(document.camera.target.x, document.camera.target.y, document.camera.target.z);
    this.orbit.update();
    this.grid.visible = document.showGrid;
    this.axes.visible = document.showAxes;
    this.setShadows(document.shadowsEnabled);
  }

  add(document: SceneObjectDocument): void {
    const group = createEquipmentMesh(document);
    group.traverse((object) => { object.userData.objectId = document.id; });
    group.traverse((object) => { if (object.name.startsWith('connection-port:')) {object.visible = this.editMode;} });
    this.objects.set(document.id, { document, group });
    this.bindingValues.set(document.id, new Map());
    this.scene.add(group);
  }

  update(document: SceneObjectDocument): void {
    const current = this.objects.get(document.id);
    if (!current || current.document.type !== document.type || current.document.color !== document.color) {
      if (current) {
        this.scene.remove(current.group);
        disposeSceneResources(current.group);
        this.objects.delete(document.id);
        this.bindingValues.delete(document.id);
      }
      this.add(document);
      if (this.selectedId === document.id) {this.select(document.id);}
      return;
    }
    current.document = document;
    this.bindingValues.delete(document.id);
    current.group.name = document.name;
    current.group.position.set(document.position.x, document.position.y, document.position.z);
    current.group.rotation.set(document.rotation.x, document.rotation.y, document.rotation.z);
    updateEquipmentParameters(current.group, document);
    current.group.visible = document.visible;
    if (document.type === 'sheet') {current.group.userData.animationBaseX = document.position.x;}
  }

  remove(id: string): void {
    const current = this.objects.get(id);
    if (!current) {return;}
    this.scene.remove(current.group);
    disposeSceneResources(current.group);
    this.objects.delete(id);
    this.bindingValues.delete(id);
    if (this.selectedId === id) {this.select(undefined);}
  }

  setTransformMode(mode: TransformMode): void {
    this.transform.setMode(mode);
  }

  setEditMode(enabled: boolean): void {
    this.editMode = enabled;
    this.objects.forEach(({ group }) => group.traverse((object) => { if (object.name.startsWith('connection-port:')) {object.visible = enabled;} }));
    if (!enabled) {this.transform.detach();}
    else {this.select(this.selectedId);}
  }

  setProjection(projection: 'perspective' | 'orthographic'): void {
    const current = this.camera;
    const width = this.renderer.domElement.clientWidth || 1;
    const height = this.renderer.domElement.clientHeight || 1;
    const replacement = projection === 'orthographic'
      ? new THREE.OrthographicCamera(-9 * width / height, 9 * width / height, 9, -9, 0.1, 500)
      : new THREE.PerspectiveCamera(48, width / height, 0.1, 500);
    replacement.position.copy(current.position);
    replacement.quaternion.copy(current.quaternion);
    this.orbit.object = replacement;
    this.transform.camera = replacement;
    this.camera = replacement;
    this.orbit.update();
  }

  setHelpers(showGrid: boolean, showAxes: boolean): void {
    this.grid.visible = showGrid;
    this.axes.visible = showAxes;
  }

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

  getDiagnostics(): Pick<EngineMetrics, 'renderer' | 'qualityProfile' | 'objectCount' | 'visibleObjectCount' | 'drawCalls' | 'triangles' | 'geometries' | 'materials' | 'heapBytes' | 'firstRenderMs' | 'fps' | 'frameTimeMs'> {
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    const materials = new Set<THREE.Material>();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((item) => materials.add(item));}
    });
    return {
      renderer: this.getRendererName(), qualityProfile: this.qualityProfile,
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
    if (this.selectionOutline) {
      this.scene.remove(this.selectionOutline);
      this.selectionOutline.geometry.dispose();
      (this.selectionOutline.material as THREE.Material).dispose();
      this.selectionOutline = undefined;
    }
    this.selectedId = id;
    const group = id ? this.objects.get(id)?.group : undefined;
    if (group && this.editMode) {
      this.transform.attach(group);
      this.selectionOutline = new THREE.BoxHelper(group, '#f2ab42');
      this.scene.add(this.selectionOutline);
    } else {
      this.transform.detach();
      if (group) {
        this.selectionOutline = new THREE.BoxHelper(group, '#f2ab42');
        this.scene.add(this.selectionOutline);
      }
    }
    this.callbacks.onSelect(id);
  }

  resetCamera(): void {
    this.camera.position.set(8, 7, 10);
    this.orbit.target.set(0, 0.7, 0);
    this.orbit.update();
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
    const disposeStarted = performance.now();
    this.running = false;
    cancelAnimationFrame(this.frameId);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.resizeObserver.disconnect();
    this.transform.dispose();
    this.orbit.dispose();
    this.objects.clear();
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
    if (this.transformDragging || event.button !== 0) {return;}
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(Array.from(this.objects.values()).map((item) => item.group), true);
    const selected = hits[0]?.object.userData.objectId as string | undefined;
    this.select(selected);
  }

  private emitTransform(): void {
    const entry = this.selectedId ? this.objects.get(this.selectedId) : undefined;
    if (!entry) {return;}
    const { x, y, z } = entry.group.position;
    const rotation = { x: entry.group.rotation.x, y: entry.group.rotation.y, z: entry.group.rotation.z };
    const scale = { x: entry.group.scale.x, y: entry.group.scale.y, z: entry.group.scale.z };
    entry.document.position = { x, y, z };
    if (entry.document.type === 'sheet') {entry.group.userData.animationBaseX = x;}
    entry.document.rotation = rotation;
    entry.document.scale = scale;
    this.callbacks.onTransform(entry.document.id, { x, y, z }, rotation, scale);
  }

  private emitCamera = (force = false): void => {
    const now = Date.now();
    if (!force && now - this.lastCameraUpdate < 160) {return;}
    this.lastCameraUpdate = now;
    this.callbacks.onCamera(
      { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      { x: this.orbit.target.x, y: this.orbit.target.y, z: this.orbit.target.z },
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
      const frustum = 9;
      this.camera.left = -frustum * width / height;
      this.camera.right = frustum * width / height;
      this.camera.top = frustum;
      this.camera.bottom = -frustum;
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(Math.max(1, width), Math.max(1, height), false);
    if (this.running && !document.hidden) {
      this.lastFrame = 0;
      this.scheduleFrame();
    }
  }

  private scheduleFrame(): void {
    cancelAnimationFrame(this.frameId);
    this.frameId = requestAnimationFrame(this.frame);
  }
}
