import * as THREE from 'three';
import type { Vector3Value } from '../scene/SceneDocument';

export interface ScenePathSample { position: Vector3Value; tangent: Vector3Value; distance: number; }
export interface ScenePath { points: Vector3Value[]; cumulative: number[]; length: number; }
const MAX_PATH_POINTS = 100;
const MAX_PATH_LENGTH = 100_000;
const EPSILON = 1e-8;

/** Arc-length representation. Zero-length segments are omitted, so speed stays constant across corners. */
export function createScenePath(points: readonly Vector3Value[], smooth = false): ScenePath | undefined {
  if (points.length < 2 || points.length > MAX_PATH_POINTS || points.some((point) => ![point.x, point.y, point.z].every(Number.isFinite))) {return undefined;}
  const source = smooth ? new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(point.x, point.y, point.z)), false, 'centripetal').getPoints(Math.max(12, (points.length - 1) * 12)).map(({ x, y, z }) => ({ x, y, z })) : points;
  const clean: Vector3Value[] = [source[0]];
  const cumulative = [0];
  let length = 0;
  for (const point of source.slice(1)) {
    const previous = clean[clean.length - 1];
    const segmentLength = Math.hypot(point.x - previous.x, point.y - previous.y, point.z - previous.z);
    if (segmentLength <= EPSILON) {continue;}
    length += segmentLength;
    if (!Number.isFinite(length) || length > MAX_PATH_LENGTH) {return undefined;}
    clean.push(point);
    cumulative.push(length);
  }
  return clean.length >= 2 ? { points: clean, cumulative, length } : undefined;
}

export function sampleScenePath(path: ScenePath, distance: number, direction: 1 | -1 = 1, repeat = true): ScenePathSample {
  const raw = Number.isFinite(distance) ? distance : 0;
  let d = raw;
  if (repeat) {const wrapped = ((raw % path.length) + path.length) % path.length; d = raw > 0 && Math.abs(wrapped) <= EPSILON ? path.length : wrapped;}
  else {d = Math.max(0, Math.min(path.length, d));}
  let index = 0;
  while (index < path.cumulative.length - 2 && d > path.cumulative[index + 1]) {index += 1;}
  const start = path.points[index]; const end = path.points[index + 1];
  const segmentLength = path.cumulative[index + 1] - path.cumulative[index];
  const amount = segmentLength > EPSILON ? Math.max(0, Math.min(1, (d - path.cumulative[index]) / segmentLength)) : 0;
  const tangent = { x: (end.x - start.x) / segmentLength, y: (end.y - start.y) / segmentLength, z: (end.z - start.z) / segmentLength };
  if (direction === -1) {tangent.x *= -1; tangent.y *= -1; tangent.z *= -1;}
  return { position: { x: start.x + (end.x - start.x) * amount, y: start.y + (end.y - start.y) * amount, z: start.z + (end.z - start.z) * amount }, tangent, distance: d };
}

export function advancePathDistance(distance: number, speed: number, deltaSeconds: number, length: number, repeat = true): number {
  if (![distance, speed, deltaSeconds, length].every(Number.isFinite) || deltaSeconds < 0 || length <= EPSILON) {return 0;}
  const next = distance + speed * Math.min(deltaSeconds, 0.05);
  return repeat ? next % length : Math.max(0, Math.min(length, next));
}
