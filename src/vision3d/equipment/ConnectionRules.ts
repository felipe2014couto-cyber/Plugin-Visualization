import type { EquipmentPort } from './EquipmentRegistry';

export type PortCompatibility =
  | { status: 'compatible' }
  | { status: 'adapter-required'; leftDiameter: number; rightDiameter: number }
  | { status: 'incompatible'; reason: 'port-kind-mismatch' | 'invalid-diameter' };

/** Evaluates static port metadata; this does not create or persist a scene connection. */
export function evaluatePortCompatibility(left: EquipmentPort, right: EquipmentPort): PortCompatibility {
  if (left.kind !== right.kind) {
    return { status: 'incompatible', reason: 'port-kind-mismatch' };
  }

  const diameters = [left.diameter, right.diameter].filter((diameter): diameter is number => diameter !== undefined);
  if (diameters.some((diameter) => !Number.isFinite(diameter) || diameter <= 0)) {
    return { status: 'incompatible', reason: 'invalid-diameter' };
  }

  if (left.diameter !== undefined && right.diameter !== undefined && left.diameter !== right.diameter) {
    return { status: 'adapter-required', leftDiameter: left.diameter, rightDiameter: right.diameter };
  }

  return { status: 'compatible' };
}
