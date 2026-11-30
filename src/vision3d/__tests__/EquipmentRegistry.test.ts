import { EQUIPMENT_CATEGORIES, EQUIPMENT_DEFINITIONS, filterEquipmentDefinitions } from '../equipment/EquipmentRegistry';

describe('industrial equipment registry', () => {
  it('covers the nine library categories and exactly 30 unique equipment identifiers', () => {
    expect(EQUIPMENT_CATEGORIES).toHaveLength(9);
    expect(EQUIPMENT_DEFINITIONS).toHaveLength(30);
    expect(new Set(EQUIPMENT_DEFINITIONS.map((definition) => definition.type)).size).toBe(30);
  });

  it('searches accents and filters by category and local favorites', () => {
    expect(filterEquipmentDefinitions('valvula').map((item) => item.type)).toEqual(['butterflyValve','gateValve','ballValve']);
    expect(filterEquipmentDefinitions('', 'piping').map((item) => item.type)).toEqual(['straightPipe','elbow90','tee','flange']);
    expect(filterEquipmentDefinitions('', 'all', ['verticalPump']).map((item) => item.type)).toEqual(['verticalPump']);
  });

  it('declares finite geometry parameters, bindings and well-formed connection ports', () => {
    EQUIPMENT_DEFINITIONS.forEach((definition) => {
      definition.properties.forEach((property) => {
        expect(Number.isFinite(property.min) && Number.isFinite(property.max) && Number.isFinite(property.defaultValue)).toBe(true);
        expect(property.defaultValue).toBeGreaterThanOrEqual(property.min);
        expect(property.defaultValue).toBeLessThanOrEqual(property.max);
      });
      definition.ports?.forEach((port) => {
        expect(port.id).toBeTruthy();
        expect(port.position.every(Number.isFinite)).toBe(true);
        expect(port.direction.every(Number.isFinite)).toBe(true);
        if (port.diameter !== undefined) {expect(port.diameter).toBeGreaterThan(0);}
      });
      expect(new Set(definition.bindings).size).toBe(definition.bindings.length);
    });
  });
});
