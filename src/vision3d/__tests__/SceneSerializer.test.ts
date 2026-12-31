import { createDefaultScene, createEmptyScene, createSceneObject, VISION3D_SCHEMA_VERSION } from '../scene/SceneDocument';
import { deserializeScene, serializeScene, validateSceneDocument } from '../scene/SceneSerializer';

describe('vision3d scene documents', () => {
  it('serializes and restores the industrial demonstration with all equipment and bindings', () => {
    const original = createDefaultScene();
    const restored = deserializeScene(serializeScene(original));
    expect(restored).toEqual(original);
    expect(restored.objects.map((object) => object.type)).toEqual(['conveyor', 'motor', 'motor', 'roller', 'roller', 'roller', 'roller', 'furnace', 'sheet', 'coil', 'coil']);
    expect(restored.objects.find((object) => object.type === 'furnace')?.bindings[0].property).toBe('temperature');
  });

  it('creates and restores a blank scene ready for equipment placement', () => {
    const empty = createEmptyScene();
    expect(deserializeScene(serializeScene(empty))).toEqual(empty);
    expect(empty.objects).toHaveLength(0);
  });

  it('rejects unsupported schema versions and duplicate object identifiers', () => {
    const scene = createDefaultScene();
    expect(validateSceneDocument({ ...scene, schemaVersion: 99 })).toBe(false);
    expect(validateSceneDocument({ ...scene, objects: [scene.objects[0], { ...scene.objects[1], id: scene.objects[0].id }] })).toBe(false);
  });

  it('migrates the phase one schema without losing objects or bindings', () => {
    const current = createDefaultScene();
    const { dataMode: _dataMode, pollingIntervalMs: _polling, showLabels: _labels, historicalAt: _historicalAt, ...phaseOne } = current;
    const migrated = deserializeScene(JSON.stringify({ ...phaseOne, schemaVersion: 1 }));
    expect(migrated.schemaVersion).toBe(13);
    expect(migrated.dataMode).toBe('simulation');
    expect(migrated.objects).toEqual(current.objects);
  });

  it('migrates schema v2 groups/layers defaults and preserves saved connections', () => {
    const current = createEmptyScene();
    const pump = createSceneObject('centrifugalPump', 1);
    const pipe = createSceneObject('straightPipe', 1);
    pump.id = 'pump-v2'; pipe.id = 'pipe-v2';
    current.objects = [pump, pipe];
    current.connections = [{ id: 'connection-v2', from: { objectId: pump.id, portId: 'outlet' }, to: { objectId: pipe.id, portId: 'inlet' } }];
    const legacy = { ...current, schemaVersion: 2, groups: undefined, layers: undefined, objects: current.objects.map(({ layerId: _layer, ...object }) => object) };
    const migrated = deserializeScene(JSON.stringify(legacy));
    expect(migrated.schemaVersion).toBe(13);
    expect(migrated.connections).toEqual(current.connections);
    expect(migrated.layers).toEqual([{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }]);
    expect(migrated.objects.every((object) => object.layerId === 'layer-equipment')).toBe(true);
  });

  it('migrates schema v3 to scene, work plane and camera defaults without changing the design', () => {
    const current = createEmptyScene();
    const { pipes: _pipes, workPlane: _plane, environment: _environment, cameraViews: _views, ...legacy } = current;
    const migrated = deserializeScene(JSON.stringify({ ...legacy, schemaVersion: 3 }));
    expect(migrated.schemaVersion).toBe(13);
    expect(migrated.objects).toEqual(current.objects);
    expect(migrated.pipes).toEqual([]);
    expect(migrated.workPlane).toEqual({ kind: 'horizontal', height: 0 });
    expect(migrated.cameraViews).toEqual([]);
    expect(migrated.environment?.backgroundColor).toBe('#101a23');
  });

  it('round-trips bounded pipe routes, persistent camera views, environment and custom group pivots', () => {
    const scene = createEmptyScene();
    const pump = createSceneObject('centrifugalPump', 1); pump.id = 'pump-v4';
    scene.objects = [pump];
    scene.groups = [{ id: 'group-v4', name: 'Skid', visible: true, locked: false, pivot: { x: 1, y: 2, z: 3 } }];
    scene.pipes = [{ id: 'pipe-v4', name: 'Sucção', points: [{ x: 0, y: 1, z: 0 }, { x: 3, y: 1, z: 0 }], diameter: 0.2, color: '#477f98', opacity: 0.8, material: 'steel', routing: 'manual', from: { objectId: pump.id, portId: 'inlet' }, flowDirection: 1, flowSpeed: 1, flowVisible: true }];
    scene.cameraViews = [{ id: 'view-v4', name: 'Vista geral', projection: 'orthographic', position: { x: 10, y: 12, z: 10 }, target: { x: 0, y: 0, z: 0 }, zoom: 1.5 }];
    scene.environment!.gridSpacing = 0.5;
    const restored = deserializeScene(serializeScene(scene));
    expect(restored).toEqual(scene);
    expect(validateSceneDocument({ ...scene, pipes: [{ ...scene.pipes![0], to: { objectId: 'missing', portId: 'inlet' } }] })).toBe(false);
    expect(validateSceneDocument({ ...scene, pipes: [{ ...scene.pipes![0], points: [{ x: 0, y: 0, z: 0 }, { x: Number.NaN, y: 0, z: 0 }] }] })).toBe(false);
    expect(validateSceneDocument({ ...scene, environment: { ...scene.environment!, fogNear: 50, fogFar: 10 } })).toBe(false);
  });

  it('migrates schema v4 and preserves inert programming drafts only after validation', () => {
    const current = createEmptyScene();
    const { programming: _programming, ...v4 } = current;
    const migrated = deserializeScene(JSON.stringify({ ...v4, schemaVersion: 4 }));
    expect(migrated.schemaVersion).toBe(13);
    expect(migrated.programming).toBeUndefined();
    const draft = { version: 1 as const, apiVersion: 1 as const, mode: 'javascript' as const, html: '', css: '', javascript: 'while (true) {}', declarative: '{"version":1,"commands":[]}' };
    const withDraft = { ...migrated, programming: draft };
    expect(deserializeScene(serializeScene(withDraft)).programming).toEqual(draft);
    expect(validateSceneDocument({ ...withDraft, programming: { ...draft, javascript: 'x'.repeat(32_001) } })).toBe(false);
  });

  it('migrates schema v6 and validates typed operational properties per equipment instance', () => {
    const scene = createEmptyScene();
    const left = createSceneObject('motor', 1); left.id = 'motor-left';
    const right = createSceneObject('motor', 2); right.id = 'motor-right';
    const legacy = { ...scene, schemaVersion: 6, objects: [left, right] };
    const migrated = deserializeScene(JSON.stringify(legacy));
    expect(migrated.schemaVersion).toBe(13);
    expect(migrated.objects.every((object) => object.operationalProperties?.length === 0)).toBe(true);

    left.operationalProperties = [
      { id: 'temperature', name: 'Temperatura', description: 'Carcaça', type: 'number', initialValue: 63, minimum: -20, maximum: 180, unit: '°C', origin: 'simulation' },
      { id: 'running', name: 'Ligado', description: '', type: 'boolean', initialValue: true, origin: 'fixed' },
      { id: 'state', name: 'Estado', description: '', type: 'enum', initialValue: 'Operando', options: ['Operando', 'Falha'], origin: 'fixed' },
      { id: 'position', name: 'Posição', description: '', type: 'vector', initialValue: { x: 1, y: 2, z: 3 }, origin: 'fixed' },
    ];
    right.operationalProperties = [{ ...left.operationalProperties[0], initialValue: 22 }];
    const stored = { ...scene, objects: [left, right] };
    expect(deserializeScene(serializeScene(stored)).objects.map((object) => object.operationalProperties?.[0].initialValue)).toEqual([63, 22]);
    expect(validateSceneDocument({ ...stored, objects: [{ ...left, operationalProperties: [{ ...left.operationalProperties[0], initialValue: 999 }] }, right] })).toBe(false);
    expect(validateSceneDocument({ ...stored, objects: [{ ...left, operationalProperties: [{ ...left.operationalProperties[2], initialValue: 'Offline' }] }, right] })).toBe(false);
    expect(validateSceneDocument({ ...stored, objects: [{ ...left, operationalProperties: [{ ...left.operationalProperties[0], id: 'bad id' }] }, right] })).toBe(false);
  });

  it('migrates v7 and round-trips validated PI property bindings without runtime values', () => {
    const scene = createEmptyScene();
    const motor = createSceneObject('motor', 1);
    motor.id = 'bound-motor';
    motor.operationalProperties = [{ id: 'rpm', name: 'Velocidade', description: 'Rotação', type: 'number', initialValue: 0, unit: 'rpm', origin: 'pi', binding: {
      source: { dataSourceUid: 'pi-ds', serverPath: 'PI-SERVER', pointName: 'MOTOR_RPM', pointType: 'Float32', engineeringUnit: 'rpm' },
      operation: 'linear', factor: 2, offset: 1, outputMinimum: 0, outputMaximum: 3000,
      decimals: 1, staleAfterMs: 60_000, refreshIntervalMs: 10_000, failurePolicy: 'hold-last',
    } }];
    const v7 = { ...scene, schemaVersion: 7, objects: [motor] };
    const migrated = deserializeScene(JSON.stringify(v7));
    expect(migrated.schemaVersion).toBe(VISION3D_SCHEMA_VERSION);
    expect(migrated.objects[0].operationalProperties).toEqual(motor.operationalProperties);
    expect(deserializeScene(serializeScene(migrated))).toEqual(migrated);
    expect(validateSceneDocument({ ...migrated, objects: [{ ...motor, operationalProperties: [{ ...motor.operationalProperties![0], origin: 'fixed' }] }] })).toBe(false);
    expect(validateSceneDocument({ ...migrated, objects: [{ ...motor, operationalProperties: [{ ...motor.operationalProperties![0], binding: { ...motor.operationalProperties![0].binding!, operation: 'scale', inputMinimum: 0 } }] }] })).toBe(false);
    expect(JSON.stringify(migrated)).not.toContain('queriedAt');
    expect(JSON.stringify(migrated)).not.toContain('accessToken');
  });

  it('persists declarative rules in schema v9 and rejects dangling operational property references', () => {
    const scene = createEmptyScene();
    const motor = createSceneObject('motor', 1);
    motor.id = 'rule-motor';
    motor.operationalProperties = [{ id: 'temperature', name: 'Temperatura', description: '', type: 'number', initialValue: 20, origin: 'simulation' }];
    motor.behaviorRules = [{ id: 'hot', name: 'Temperatura alta', enabled: true, priority: 100, condition: { kind: 'and', conditions: [{ kind: 'comparison', propertyId: 'temperature', operator: 'gte', value: 80 }, { kind: 'not', condition: { kind: 'comparison', propertyId: 'temperature', operator: 'outside', value: 0, upper: 100 } }] }, actions: [{ target: 'equipment', attribute: 'color', value: '#ff9800' }] }];
    const saved = { ...scene, objects: [motor] };
    expect(deserializeScene(serializeScene(saved))).toEqual(saved);
    expect(validateSceneDocument({ ...saved, schemaVersion: 8 })).toBe(false);
    expect(validateSceneDocument({ ...saved, objects: [{ ...motor, operationalProperties: [] }] })).toBe(false);
    expect(validateSceneDocument({ ...saved, objects: [{ ...motor, behaviorRules: [{ ...motor.behaviorRules![0], condition: { kind: 'comparison', propertyId: 'temperature', operator: 'eq', value: 'x'.repeat(501) } }] }] })).toBe(false);
    const customMotor = { ...motor, customModel: { version: 1 as const, name: 'Motor personalizado', nodes: [{ id: 'housing', kind: 'mesh' as const, name: 'Carcaça', parentId: 'root', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true, geometry: { kind: 'box' as const, width: 1, height: 1, depth: 1 }, material: { color: '#718797', metalness: 0.4, roughness: 0.5, opacity: 1 } }] }, behaviorRules: [{ ...motor.behaviorRules![0], actions: [{ target: 'subpart' as const, targetId: 'housing', attribute: 'color' as const, value: '#ff0000' }] }] };
    expect(validateSceneDocument({ ...scene, objects: [customMotor] })).toBe(true);
    expect(validateSceneDocument({ ...scene, objects: [{ ...customMotor, behaviorRules: [{ ...customMotor.behaviorRules[0], actions: [{ ...customMotor.behaviorRules[0].actions[0], targetId: 'missing' }] }] }] })).toBe(false);
  });

  it('migrates schema v9 documents with empty transient animation definitions and persists declarative animation config', () => {
    const scene = createEmptyScene();
    const motor = createSceneObject('motor', 1);
    const { animations: _animations, ...legacyMotor } = motor;
    const migrated = deserializeScene(JSON.stringify({ ...scene, schemaVersion: 9, objects: [legacyMotor] }));
    expect(migrated.schemaVersion).toBe(VISION3D_SCHEMA_VERSION);
    expect(migrated.objects[0].animations).toEqual([]);
    const object = createSceneObject('motor', 2);
    object.operationalProperties = [{ id: 'rpm', name: 'Velocidade', description: '', type: 'number', initialValue: 0, unit: 'rpm', origin: 'simulation' }];
    object.animations = [{ id: 'shaft', name: 'Eixo', enabled: true, type: 'continuous-rotation', target: 'equipment', axis: 'y', source: 'property', sourcePropertyId: 'rpm', fixedValue: 0, unit: 'rpm', inputMinimum: 0, inputMaximum: 3000, outputMinimum: 0, outputMaximum: 1, direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 10, qualityPolicy: 'restore' }];
    const saved = { ...scene, objects: [object] };
    expect(deserializeScene(serializeScene(saved))).toEqual(saved);
    expect(validateSceneDocument({ ...saved, objects: [{ ...object, animations: [{ ...object.animations[0], inputMaximum: 0 }] }] })).toBe(false);
    expect(validateSceneDocument({ ...saved, objects: [{ ...object, animations: [{ ...object.animations[0], sourcePropertyId: 'missing' }] }] })).toBe(false);
  });

  it('rejects unsafe or malformed imported documents and oversized files', () => {
    expect(() => deserializeScene('{"schemaVersion":1,"javascript":"alert(1)"}')).toThrow('Schema');
    expect(() => deserializeScene('{')).toThrow('JSON válido');
    expect(() => deserializeScene(' '.repeat(5_000_001))).toThrow('5 MB');
  });

  it('round-trips native animation target IDs and custom pivots through schema v13', () => {
    const scene = createEmptyScene();
    const motor = createSceneObject('motor', 1); motor.id = 'pivot-native-motor';
    motor.animations = [{ id: 'shaft', name: 'Eixo', enabled: true, type: 'continuous-rotation', target: 'native-part', targetId: 'shaft', axis: 'x', source: 'fixed', fixedValue: 1200, unit: 'rpm', inputMinimum: 0, inputMaximum: 3000, outputMinimum: 0, outputMaximum: 1, direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 1, qualityPolicy: 'restore' }];
    motor.animations.push({ id: 'temperature', name: 'Temperatura', enabled: true, type: 'color', target: 'equipment', axis: 'x', source: 'fixed', fixedValue: 65, unit: 'number', inputMinimum: 0, inputMaximum: 100, outputMinimum: 0, outputMaximum: 1, colorStops: [{ value: 0, color: '#204dff' }, { value: 50, color: '#2bc875' }, { value: 100, color: '#ff3b30' }], direction: 1, frequencyHz: 1, smoothingSeconds: 0.2, priority: 3, qualityPolicy: 'restore' });
    motor.customModel = { version: 1, name: 'Modelo com pivô', nodes: [{ id: 'joint', kind: 'group', name: 'Junta', parentId: 'root', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, pivot: { x: 0.5, y: 0, z: 0 }, visible: true }] };
    scene.objects = [motor];
    expect(validateSceneDocument(scene)).toBe(true);
    const restored = deserializeScene(serializeScene(scene));
    expect(restored.schemaVersion).toBe(13);
    expect(restored.objects[0].animations?.[0].targetId).toBe('shaft');
    expect(restored.objects[0].animations?.[1].colorStops).toEqual(motor.animations[1].colorStops);
    expect(restored.objects[0].customModel?.nodes[0].pivot).toEqual({ x: 0.5, y: 0, z: 0 });
    expect(validateSceneDocument({ ...scene, objects: [{ ...motor, animations: [{ ...motor.animations[0], targetId: 'missing' }] }] })).toBe(false);
  });

  it('migrates schema v11 scenes without changing animation configuration', () => {
    const scene = createEmptyScene();
    const motor = createSceneObject('motor', 2);
    motor.animations = [{ id: 'motor-v11', name: 'Motor original', enabled: true, type: 'continuous-rotation', target: 'equipment', axis: 'y', source: 'fixed', fixedValue: 120, unit: 'rpm', inputMinimum: 0, inputMaximum: 3000, outputMinimum: 0, outputMaximum: 1, direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 2, qualityPolicy: 'restore' }];
    const migrated = deserializeScene(JSON.stringify({ ...scene, schemaVersion: 11, objects: [motor] }));
    expect(migrated.schemaVersion).toBe(13);
    expect(migrated.objects[0].animations).toEqual(motor.animations);
  });

  it('migrates schema v12 and persists bounded transport and curved pipe flow configuration', () => {
    const scene = createEmptyScene();
    const conveyor = createSceneObject('conveyor', 1); conveyor.id = 'belt-v13';
    const pump = createSceneObject('centrifugalPump', 2); pump.id = 'pump-v13';
    scene.objects = [conveyor, pump];
    scene.pipes = [{ id: 'route-v13', name: 'Linha curva', points: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 0, z: 2 }], diameter: 0.2, color: '#238aa0', opacity: 0.9, material: 'steel', routing: 'manual' }];
    conveyor.animations = [{ id: 'transport-v13', name: 'Placas', enabled: true, type: 'transport', target: 'equipment', axis: 'y', source: 'fixed', fixedValue: 2, unit: 'number', inputMinimum: 0, inputMaximum: 10, outputMinimum: 0, outputMaximum: 5, direction: 1, frequencyHz: 0, smoothingSeconds: 0, priority: 1, qualityPolicy: 'suspend', productKind: 'plate', quantity: 5, spacing: 1.25, visualSize: 0.5, repeat: true, pathPoints: [{ x: -3.25, y: 1.05, z: 0 }, { x: 0, y: 1.15, z: 0.25 }, { x: 3.25, y: 1.05, z: 0 }] }, { id: 'roller-speed-v13', name: 'Rolete m/s', enabled: true, type: 'continuous-rotation', target: 'native-part', targetId: 'roller-01', axis: 'z', source: 'fixed', fixedValue: 2, unit: 'meters-per-second', rollerRadiusMeters: 0.15, visualSpeedFactor: 0.8, inputMinimum: 0, inputMaximum: 10, outputMinimum: 0, outputMaximum: 1, direction: 1, frequencyHz: 0, smoothingSeconds: 0, priority: 2, qualityPolicy: 'suspend' }];
    pump.animations = [{ id: 'flow-v13', name: 'Fluxo', enabled: true, type: 'flow', target: 'equipment', axis: 'y', source: 'fixed', fixedValue: 1, unit: 'number', inputMinimum: 0, inputMaximum: 10, outputMinimum: 0, outputMaximum: 2, direction: -1, frequencyHz: 0, smoothingSeconds: 0, priority: 2, qualityPolicy: 'restore', routeId: 'route-v13', productKind: 'arrow', quantity: 4, spacing: 0.7, visualSize: 0.2, repeat: true }];
    const migrated = deserializeScene(JSON.stringify({ ...scene, schemaVersion: 12 }));
    expect(migrated.schemaVersion).toBe(VISION3D_SCHEMA_VERSION);
    expect(migrated.objects[0].animations?.[0]).toMatchObject({ type: 'transport', spacing: 1.25, quantity: 5, pathPoints: [{ x: -3.25, y: 1.05, z: 0 }, { x: 0, y: 1.15, z: 0.25 }, { x: 3.25, y: 1.05, z: 0 }] });
    expect(migrated.objects[0].animations?.[1]).toMatchObject({ unit: 'meters-per-second', rollerRadiusMeters: 0.15, visualSpeedFactor: 0.8 });
    expect(migrated.objects[1].animations?.[0]).toMatchObject({ type: 'flow', routeId: 'route-v13', direction: -1 });
    expect(deserializeScene(serializeScene(migrated))).toEqual(migrated);
    expect(validateSceneDocument({ ...migrated, objects: [{ ...migrated.objects[1], animations: [{ ...migrated.objects[1].animations![0], routeId: 'missing' }] }, migrated.objects[0]] })).toBe(false);
    expect(validateSceneDocument({ ...migrated, objects: [{ ...migrated.objects[0], animations: [{ ...migrated.objects[0].animations![0], quantity: 1000 }] }, migrated.objects[1]] })).toBe(false);
  });

  it('persists compatible equipment connections and validates endpoint references', () => {
    const scene = createEmptyScene();
    const pump = createSceneObject('centrifugalPump', 1);
    const pipe = createSceneObject('straightPipe', 1);
    pump.id = 'pump-1'; pipe.id = 'pipe-1';
    scene.objects = [pump, pipe];
    scene.connections = [{ id: 'link-1', from: { objectId: pump.id, portId: 'outlet' }, to: { objectId: pipe.id, portId: 'inlet' } }];
    const restored = deserializeScene(serializeScene(scene));
    expect(restored.connections).toEqual(scene.connections);
    expect(validateSceneDocument({ ...scene, connections: [{ ...scene.connections[0], from: { objectId: 'missing', portId: 'outlet' } }] })).toBe(false);
    expect(validateSceneDocument({ ...scene, connections: [{ ...scene.connections[0], to: { objectId: 'pipe-1', portId: 'missing' } }] })).toBe(false);
    expect(validateSceneDocument({ ...scene, connections: [...scene.connections, { ...scene.connections[0], id: 'link-2', from: scene.connections[0].to, to: scene.connections[0].from }] })).toBe(false);
  });

  it('persists custom component ports in visual connections after descriptor validation', () => {
    const scene = createEmptyScene();
    const custom = createSceneObject('motor', 1);
    custom.id = 'custom-port-object';
    custom.customModel = { version: 1, name: 'Componente com porta', nodes: [
      { id: 'mesh', kind: 'mesh', name: 'Corpo', parentId: 'root', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true, geometry: { kind: 'box', width: 1, height: 1, depth: 1 }, material: { color: '#718797', metalness: 0.5, roughness: 0.4, opacity: 1 } },
    ], ports: [{ id: 'out', name: 'Saída', kind: 'fluid', nodeId: 'mesh', position: { x: 0.5, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 }, diameter: 0.3 }] };
    const pump = createSceneObject('centrifugalPump', 1); pump.id = 'pump-target';
    scene.objects = [custom, pump];
    scene.connections = [{ id: 'custom-connection', from: { objectId: custom.id, portId: 'out' }, to: { objectId: pump.id, portId: 'inlet' } }];
    expect(validateSceneDocument(scene)).toBe(true);
    expect(deserializeScene(serializeScene(scene)).connections).toEqual(scene.connections);
    expect(validateSceneDocument({ ...scene, connections: [{ ...scene.connections[0], from: { objectId: custom.id, portId: 'missing' } }] })).toBe(false);
  });

  it('rejects connections across incompatible port kinds and self connections', () => {
    const scene = createEmptyScene();
    const pump = createSceneObject('centrifugalPump', 1);
    const conveyor = createSceneObject('beltConveyor', 1);
    pump.id = 'pump-1'; conveyor.id = 'belt-1';
    scene.objects = [pump, conveyor];
    expect(validateSceneDocument({ ...scene, connections: [{ id: 'bad-kind', from: { objectId: pump.id, portId: 'inlet' }, to: { objectId: conveyor.id, portId: 'inlet' } }] })).toBe(false);
    expect(validateSceneDocument({ ...scene, connections: [{ id: 'self', from: { objectId: pump.id, portId: 'inlet' }, to: { objectId: pump.id, portId: 'outlet' } }] })).toBe(false);
  });
});
