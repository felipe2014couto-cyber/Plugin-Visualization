import { createSceneObject } from '../scene/SceneDocument';
import { interpolateVector, parseProgrammingRuntime } from './ProgrammingRuntime';

const motor = createSceneObject('motor', 1);
const program = (commands: unknown[]) => JSON.stringify({ version: 1, commands });

describe('ProgrammingRuntime declarativo', () => {
  it('aceita transformações, apresentação e logs allowlisted', () => {
    const parsed = parseProgrammingRuntime(program([
      { op: 'set', id: motor.id, property: 'color', value: '#22c55e' },
      { op: 'set', id: motor.id, property: 'opacity', value: 0.75 },
      { op: 'set', id: motor.id, property: 'label', value: 'Em operação' },
      { op: 'set', id: motor.id, property: 'position', value: { x: 1, y: 0, z: -1 } },
      { op: 'log', message: 'somente demonstração' },
    ]), [motor]);
    expect(parsed).toHaveLength(5);
  });

  it('valida opacidade e etiqueta visuais', () => {
    expect(() => parseProgrammingRuntime(program([{ op: 'set', id: motor.id, property: 'opacity', value: 1.01 }]), [motor])).toThrow(/não permitido/);
    expect(() => parseProgrammingRuntime(program([{ op: 'set', id: motor.id, property: 'label', value: ' ' }]), [motor])).toThrow(/não permitido/);
  });

  it('não interpreta JavaScript ou propriedades desconhecidas', () => {
    expect(() => parseProgrammingRuntime('while(true){}', [motor])).toThrow(/JSON/);
    expect(() => parseProgrammingRuntime(program([{ op: 'set', id: motor.id, property: 'cookie', value: 'x' }]), [motor])).toThrow(/não permitido/);
    expect(() => parseProgrammingRuntime(program([{ op: 'set', id: motor.id, property: 'color', value: '#fff' }]), [motor])).toThrow(/não permitido/);
  });

  it('recusa IDs inválidos, valores não finitos e vetores fora dos limites', () => {
    expect(() => parseProgrammingRuntime(program([{ op: 'set', id: 'unknown', property: 'visible', value: true }]), [motor])).toThrow(/não permitido/);
    expect(() => parseProgrammingRuntime('{"version":1,"commands":[{"op":"set","id":"' + motor.id + '","property":"position","value":{"x":1e400,"y":0,"z":0}}]}', [motor])).toThrow(/não permitido/);
    expect(() => parseProgrammingRuntime(program([{ op: 'set', id: motor.id, property: 'scale', value: { x: 0, y: 1, z: 1 } }]), [motor])).toThrow(/não permitido/);
  });

  it('limita duração, animações e número de comandos', () => {
    expect(() => parseProgrammingRuntime(program([{ op: 'animate', id: motor.id, property: 'rotation', to: { x: 0, y: 0, z: 0 }, durationMs: 20_000 }]), [motor])).toThrow(/não permitido/);
    const animations = Array.from({ length: 4 }, () => ({ op: 'animate', id: motor.id, property: 'rotation', to: { x: 0, y: 0, z: 0 }, durationMs: 100 }));
    expect(() => parseProgrammingRuntime(program(animations), [motor])).toThrow(/não permitido/);
    expect(() => parseProgrammingRuntime(program(animations.slice(0, 2)), [motor])).toThrow(/não permitido/);
    expect(() => parseProgrammingRuntime(program(Array.from({ length: 51 }, () => ({ op: 'log', message: '' }))), [motor])).toThrow(/comandos/);
  });

  it('interpola vetores com progresso limitado', () => {
    expect(interpolateVector({ x: 0, y: 0, z: 0 }, { x: 4, y: 2, z: -2 }, 0.5)).toEqual({ x: 2, y: 1, z: -1 });
    expect(interpolateVector({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, 5)).toEqual({ x: 1, y: 1, z: 1 });
  });
});
