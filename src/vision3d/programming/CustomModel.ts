export type ModelGeometryKind = 'box' | 'cylinder' | 'cone' | 'sphere' | 'hemisphere' | 'torus' | 'capsule' | 'plane' | 'circle' | 'ring' | 'tube' | 'line' | 'polygon' | 'extrude' | 'revolve';
export interface ModelVector { x: number; y: number; z: number }
export interface ModelMaterial {
  color: string;
  metalness: number;
  roughness: number;
  opacity: number;
  emissive?: string;
  emissiveIntensity?: number;
}
export interface ModelAnimation {
  property: 'position' | 'rotation' | 'scale';
  axis: 'x' | 'y' | 'z';
  from: number;
  to: number;
  durationMs: number;
  repeat: 'none' | 'loop' | 'yoyo';
}
export interface ModelGeometry {
  kind: ModelGeometryKind;
  width?: number;
  height?: number;
  depth?: number;
  radius?: number;
  radiusTop?: number;
  radiusBottom?: number;
  tube?: number;
  segments?: number;
  radialSegments?: number;
  points?: ModelVector[];
}
export interface CustomModelNode {
  id: string;
  kind: 'group' | 'mesh';
  name: string;
  parentId: string;
  position: ModelVector;
  rotation: ModelVector;
  scale: ModelVector;
  visible: boolean;
  locked?: boolean;
  geometry?: ModelGeometry;
  material?: ModelMaterial;
  animation?: ModelAnimation;
}
export interface CustomModelDescription {
  version: 1;
  name: string;
  nodes: CustomModelNode[];
}

export const MODEL_LIMITS = {
  nodes: 256,
  groups: 64,
  depth: 12,
  vertices: 50_000,
  triangles: 25_000,
  materials: 64,
  animations: 16,
  segments: 64,
  serializedChars: 128_000,
} as const;

const geometries: ModelGeometryKind[] = ['box', 'cylinder', 'cone', 'sphere', 'hemisphere', 'torus', 'capsule', 'plane', 'circle', 'ring', 'tube', 'line', 'polygon', 'extrude', 'revolve'];
const vectorKeys = ['x', 'y', 'z'];
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

function validVector(value: unknown, maximum = 10_000): value is ModelVector {
  return record(value) && Object.keys(value).length === 3 && vectorKeys.every((key) => finite(value[key], -maximum, maximum));
}

function estimateGeometry(geometry: ModelGeometry): { vertices: number; triangles: number; segments: number } | undefined {
  const s = geometry.segments ?? 16;
  const r = geometry.radialSegments ?? 16;
  switch (geometry.kind) {
    case 'box': return { vertices: 24, triangles: 12, segments: 0 };
    case 'plane': return { vertices: (s + 1) ** 2, triangles: s * s * 2, segments: s };
    case 'cylinder': case 'cone': return { vertices: (r + 1) * 4 + 2, triangles: r * 4, segments: r };
    case 'sphere': case 'hemisphere': return { vertices: (r + 1) * (s + 1), triangles: r * s * 2, segments: r + s };
    case 'torus': case 'ring': return { vertices: (r + 1) * (s + 1), triangles: r * s * 2, segments: r + s };
    case 'capsule': return { vertices: (r + 1) * (s + 3), triangles: r * (s + 2) * 2, segments: r + s };
    case 'circle': return { vertices: s + 2, triangles: s, segments: s };
    case 'tube': case 'line': case 'polygon': {
      const count = geometry.points?.length ?? 0;
      if (count < (geometry.kind === 'line' ? 2 : 3) || count > 128) {return undefined;}
      return geometry.kind === 'tube'
        ? (() => {const pathSegments = Math.max(8, (count - 1) * s); return { vertices: (pathSegments + 1) * (r + 1), triangles: pathSegments * r * 2, segments: pathSegments + r };})()
        : { vertices: count, triangles: geometry.kind === 'polygon' ? count - 2 : 0, segments: count };
    }
    case 'extrude': case 'revolve': {
      const count = geometry.points?.length ?? 0;
      if (count < (geometry.kind === 'extrude' ? 3 : 2) || count > 128) {return undefined;}
      return geometry.kind === 'extrude'
        ? { vertices: count * 8, triangles: count * 4, segments: count }
        : { vertices: count * r * 2, triangles: count * r * 2, segments: count * r };
    }
  }
}

function validGeometry(value: unknown): value is ModelGeometry {
  if (!record(value) || !geometries.includes(value.kind as ModelGeometryKind)) {return false;}
  const allowed = ['kind', 'width', 'height', 'depth', 'radius', 'radiusTop', 'radiusBottom', 'tube', 'segments', 'radialSegments', 'points'];
  if (Object.keys(value).some((key) => !allowed.includes(key))) {return false;}
  for (const key of ['width', 'height', 'depth', 'radius', 'radiusTop', 'radiusBottom', 'tube']) {
    if (value[key] !== undefined && !finite(value[key], 0.001, 1_000)) {return false;}
  }
  for (const key of ['segments', 'radialSegments']) {
    if (value[key] !== undefined && (!Number.isInteger(value[key]) || !finite(value[key], 3, MODEL_LIMITS.segments))) {return false;}
  }
  if (value.points !== undefined && (!Array.isArray(value.points) || value.points.some((point) => !validVector(point)))) {return false;}
  switch (value.kind) {
    case 'box': return finite(value.width, 0.001, 1_000) && finite(value.height, 0.001, 1_000) && finite(value.depth, 0.001, 1_000);
    case 'plane': return finite(value.width, 0.001, 1_000) && finite(value.height, 0.001, 1_000);
    case 'cylinder': case 'cone': return finite(value.height, 0.001, 1_000) && (value.kind === 'cone' ? finite(value.radius, 0.001, 500) : finite(value.radiusTop, 0, 500) && finite(value.radiusBottom, 0, 500));
    case 'sphere': case 'hemisphere': case 'circle': return finite(value.radius, 0.001, 500);
    case 'torus': case 'ring': return finite(value.radius, 0.001, 500) && finite(value.tube, 0.001, 250);
    case 'capsule': return finite(value.radius, 0.001, 250) && finite(value.height, 0.001, 1_000);
    case 'tube': return finite(value.radius, 0.001, 250) && Array.isArray(value.points) && value.points.length >= 2;
    case 'line': case 'polygon': return Array.isArray(value.points) && value.points.length >= (value.kind === 'line' ? 2 : 3);
    case 'extrude': return finite(value.depth, 0.001, 1_000) && Array.isArray(value.points) && value.points.length >= 3;
    case 'revolve': return Array.isArray(value.points) && value.points.length >= 2 && value.points.every((point) => validVector(point) && point.x >= 0);
  }
  return false;
}

function validMaterial(value: unknown): value is ModelMaterial {
  return record(value) && Object.keys(value).every((key) => ['color', 'metalness', 'roughness', 'opacity', 'emissive', 'emissiveIntensity'].includes(key))
    && typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color)
    && finite(value.metalness, 0, 1) && finite(value.roughness, 0, 1) && finite(value.opacity, 0.05, 1)
    && (value.emissive === undefined || (typeof value.emissive === 'string' && /^#[0-9a-f]{6}$/i.test(value.emissive)))
    && (value.emissiveIntensity === undefined || finite(value.emissiveIntensity, 0, 8));
}

export function validateCustomModel(value: unknown): value is CustomModelDescription {
  if (!record(value) || value.version !== 1 || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120
    || !Array.isArray(value.nodes) || value.nodes.length < 1 || value.nodes.length > MODEL_LIMITS.nodes
    || JSON.stringify(value).length > MODEL_LIMITS.serializedChars) {return false;}
  const ids = new Set<string>();
  let groups = 0; let vertices = 0; let triangles = 0; let segments = 0;
  const materialKeys = new Set<string>();
  for (const candidate of value.nodes) {
    if (!record(candidate) || Object.keys(candidate).some((key) => !['id', 'kind', 'name', 'parentId', 'position', 'rotation', 'scale', 'visible', 'locked', 'geometry', 'material', 'animation'].includes(key))
      || !['id', 'kind', 'name', 'parentId', 'position', 'rotation', 'scale', 'visible'].every((key) => key in candidate)
      || typeof candidate.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(candidate.id) || ids.has(candidate.id)
      || typeof candidate.name !== 'string' || !candidate.name.trim() || candidate.name.length > 120
      || typeof candidate.parentId !== 'string' || (candidate.parentId !== 'root' && !ids.has(candidate.parentId))
      || !validVector(candidate.position) || !validVector(candidate.rotation, Math.PI * 20)
      || !validVector(candidate.scale, 100) || Object.values(candidate.scale).some((scale) => scale < 0.01)
      || typeof candidate.visible !== 'boolean' || (candidate.locked !== undefined && typeof candidate.locked !== 'boolean')) {return false;}
    if (candidate.kind === 'group') {
      groups += 1;
      if (candidate.geometry !== undefined || candidate.material !== undefined || groups > MODEL_LIMITS.groups) {return false;}
      if (candidate.animation !== undefined && (!record(candidate.animation)
        || Object.keys(candidate.animation).some((key) => !['property', 'axis', 'from', 'to', 'durationMs', 'repeat'].includes(key))
        || !['position', 'rotation', 'scale'].includes(String(candidate.animation.property))
        || !['x', 'y', 'z'].includes(String(candidate.animation.axis))
        || !finite(candidate.animation.from, -10_000, 10_000) || !finite(candidate.animation.to, -10_000, 10_000)
        || !finite(candidate.animation.durationMs, 250, 60_000) || !['none', 'loop', 'yoyo'].includes(String(candidate.animation.repeat)))) {return false;}
    } else if (candidate.kind === 'mesh') {
      if (candidate.animation !== undefined || !validGeometry(candidate.geometry) || !validMaterial(candidate.material)) {return false;}
      const budget = estimateGeometry(candidate.geometry);
      if (!budget) {return false;}
      vertices += budget.vertices; triangles += budget.triangles; segments += budget.segments;
      materialKeys.add(JSON.stringify(candidate.material));
    } else {return false;}
    ids.add(candidate.id);
  }
  if (vertices > MODEL_LIMITS.vertices || triangles > MODEL_LIMITS.triangles || segments > MODEL_LIMITS.vertices || materialKeys.size > MODEL_LIMITS.materials) {return false;}
  if ((value.nodes as CustomModelNode[]).filter((node) => node.animation !== undefined).length > MODEL_LIMITS.animations) {return false;}
  const nodeById = new Map((value.nodes as CustomModelNode[]).map((node) => [node.id, node]));
  for (const node of value.nodes as CustomModelNode[]) {
    let parent = node.parentId; let depth = 1;
    while (parent !== 'root') {
      const ancestor = nodeById.get(parent);
      if (!ancestor || ancestor.kind !== 'group' || ++depth > MODEL_LIMITS.depth) {return false;}
      parent = ancestor.parentId;
    }
  }
  return true;
}

export function parseCustomModel(value: unknown): CustomModelDescription {
  if (!validateCustomModel(value)) {throw new Error('A descrição do modelo viola o schema ou o orçamento cumulativo.');}
  return value;
}

