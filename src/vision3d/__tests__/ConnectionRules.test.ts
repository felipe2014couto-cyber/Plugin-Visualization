import { evaluatePortCompatibility } from '../equipment/ConnectionRules';
import type { EquipmentPort } from '../equipment/EquipmentRegistry';

const port = (overrides: Partial<EquipmentPort> = {}): EquipmentPort => ({
  id: 'port',
  label: 'Porta',
  position: [0, 0, 0],
  direction: [1, 0, 0],
  kind: 'fluid',
  ...overrides,
});

describe('equipment port compatibility rules', () => {
  it('allows matching kinds and nominal diameters', () => {
    expect(evaluatePortCompatibility(port({ diameter: 0.35 }), port({ diameter: 0.35 }))).toEqual({ status: 'compatible' });
  });

  it('requires an adapter when both nominal diameters are known and differ', () => {
    expect(evaluatePortCompatibility(port({ diameter: 0.35 }), port({ diameter: 0.28 }))).toEqual({
      status: 'adapter-required',
      leftDiameter: 0.35,
      rightDiameter: 0.28,
    });
  });

  it('rejects different port kinds and invalid declared diameters', () => {
    expect(evaluatePortCompatibility(port({ kind: 'fluid' }), port({ kind: 'material' }))).toEqual({ status: 'incompatible', reason: 'port-kind-mismatch' });
    expect(evaluatePortCompatibility(port({ diameter: 0 }), port({ diameter: 0 }))).toEqual({ status: 'incompatible', reason: 'invalid-diameter' });
  });

  it('allows unspecified diameters without assuming a nominal size', () => {
    expect(evaluatePortCompatibility(port(), port())).toEqual({ status: 'compatible' });
  });
});
