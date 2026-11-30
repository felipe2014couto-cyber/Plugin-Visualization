import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EngineMetrics, SceneEngine, TransformMode } from '../engine/SceneEngine';
import { createDefaultScene, createEmptyScene, createSceneObject, type EquipmentType, type SceneBinding, type SceneDocument, type SceneObjectDocument } from '../scene/SceneDocument';
import { deserializeScene, serializeScene } from '../scene/SceneSerializer';
import { createMockSamples } from '../data/MockDataProvider';

const STORAGE_KEY = 'pims-vision-3d-scene-v1';
const equipmentLabels: Record<EquipmentType, string> = {
  motor: 'Motor', coil: 'Bobina', roller: 'Rolo', conveyor: 'Mesa', furnace: 'Forno', sheet: 'Chapa',
};

interface Props {
  theme: 'dark' | 'light';
}

const initialScene = (): SceneDocument => {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    return saved ? deserializeScene(saved) : createDefaultScene();
  } catch {
    return createDefaultScene();
  }
};

export function Vision3DEditor({ theme }: Props) {
  const dark = theme !== 'light';
  const canvasRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<SceneEngine>();
  const importRef = useRef<HTMLInputElement>(null);
  const [scene, setScene] = useState<SceneDocument>(initialScene);
  const [selectedId, setSelectedId] = useState<string>();
  const [metrics, setMetrics] = useState<EngineMetrics>({ fps: 0, objectCount: 0, drawCalls: 0 });
  const [simulation, setSimulation] = useState({ playing: true, speed: 1, temperature: 840, failed: false });
  const [bindingField, setBindingField] = useState('lineSpeed');
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<TransformMode>('translate');
  const [editMode, setEditMode] = useState(true);
  const [compact, setCompact] = useState(() => window.innerWidth < 900);
  const [showLibraryPanel, setShowLibraryPanel] = useState(false);
  const [showInspectorPanel, setShowInspectorPanel] = useState(false);
  const selected = scene.objects.find((object) => object.id === selectedId);
  const samples = useMemo(() => createMockSamples({ timeSeconds: Date.now() / 1000, lineSpeed: simulation.speed * 42, temperature: simulation.temperature, failed: simulation.failed }), [simulation]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) {return undefined;}
    const observer = new ResizeObserver(() => setCompact(shell.clientWidth < 900));
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const patchSceneObject = useCallback((id: string, patch: Partial<SceneObjectDocument>) => {
    setScene((current) => {
      const next = { ...current, objects: current.objects.map((object) => object.id === id ? { ...object, ...patch } : object) };
      const updated = next.objects.find((object) => object.id === id);
      if (updated) {engineRef.current?.update(updated);}
      return next;
    });
  }, []);

  useEffect(() => {
    let disposed = false;
    const container = canvasRef.current;
    if (!container) {return undefined;}
    void import('../engine/SceneEngine').then(({ SceneEngine: Engine }) => {
      if (disposed || !canvasRef.current) {return;}
      try {
        const engine = Engine.create(canvasRef.current, scene, {
          onSelect: setSelectedId,
          onTransform: (id, position, rotation, scale) => {
            setScene((current) => ({
              ...current,
              objects: current.objects.map((object) => object.id === id ? { ...object, position, rotation, scale } : object),
            }));
          },
          onMetrics: setMetrics,
          onCamera: (position, target) => setScene((current) => ({ ...current, camera: { ...current.camera, position, target } })),
        });
        engineRef.current = engine;
        engine.setTransformMode(mode);
        engine.setEditMode(editMode);
        engine.setSimulation(simulation.speed, simulation.temperature, simulation.playing, samples);
      } catch {
        setMessage('WebGL indisponível neste navegador ou dispositivo.');
      }
    }).catch(() => setMessage('Não foi possível carregar o motor 3D.'));
    return () => {
      disposed = true;
      engineRef.current?.dispose();
      engineRef.current = undefined;
    };
    // Scene is deliberately the initial document; later edits are applied through engine methods.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { engineRef.current?.setTransformMode(mode); }, [mode]);
  useEffect(() => { engineRef.current?.setEditMode(editMode); }, [editMode]);
  useEffect(() => { engineRef.current?.setSimulation(simulation.speed, simulation.temperature, simulation.playing, samples); }, [simulation, samples]);

  const addEquipment = (type: EquipmentType) => {
    const nextObject = createSceneObject(type, scene.objects.filter((object) => object.type === type).length + 1);
    const nextScene = { ...scene, objects: [...scene.objects, nextObject] };
    setScene(nextScene);
    engineRef.current?.add(nextObject);
    setSelectedId(nextObject.id);
    engineRef.current?.select(nextObject.id);
  };

  const updateSelected = (patch: Partial<SceneObjectDocument>) => {
    if (selected) {patchSceneObject(selected.id, patch);}
  };

  const duplicateSelected = () => {
    if (!selected) {return;}
    const copy = { ...selected, id: `${selected.type}-${Date.now().toString(36)}`, name: `${selected.name} cópia`, position: { ...selected.position, x: selected.position.x + 0.7 } };
    setScene((current) => ({ ...current, objects: [...current.objects, copy] }));
    engineRef.current?.add(copy);
    engineRef.current?.select(copy.id);
  };

  const deleteSelected = () => {
    if (!selected) {return;}
    engineRef.current?.remove(selected.id);
    setScene((current) => ({ ...current, objects: current.objects.filter((object) => object.id !== selected.id) }));
    setSelectedId(undefined);
  };

  const exportScene = () => {
    const blob = new Blob([serializeScene(scene)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${scene.name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setMessage('Cena exportada em JSON.');
  };

  const importScene = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) {return;}
    try {
      if (file.size > 5_000_000) {throw new Error('O arquivo excede o limite de 5 MB.');}
      const imported = deserializeScene(await file.text());
      setScene(imported);
      setSelectedId(undefined);
      engineRef.current?.setScene(imported);
      setMessage('Cena importada e validada.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível importar a cena.');
    }
  };

  const saveScene = () => {
    try {
      localStorage.setItem(STORAGE_KEY, serializeScene(scene));
      setMessage('Cena salva neste navegador.');
    } catch {
      setMessage('Não foi possível salvar a cena no armazenamento local.');
    }
  };

  const toggleSimulation = () => setSimulation((current) => ({ ...current, playing: !current.playing }));
  const resetSimulation = () => setSimulation({ playing: true, speed: 1, temperature: 840, failed: false });
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {void document.documentElement.requestFullscreen?.();}
    else {void document.exitFullscreen?.();}
  };

  const toggleProjection = () => {
    const projection = scene.camera.projection === 'perspective' ? 'orthographic' : 'perspective';
    engineRef.current?.setProjection(projection);
    setScene((current) => ({ ...current, camera: { ...current.camera, projection } }));
  };

  const toggleSceneHelper = (helper: 'showGrid' | 'showAxes') => {
    const next = { ...scene, [helper]: !scene[helper] };
    setScene(next);
    engineRef.current?.setHelpers(next.showGrid, next.showAxes);
  };

  const addBinding = () => {
    if (!selected) {return;}
    const property: SceneBinding['property'] = bindingField === 'temperature' ? 'temperature' : bindingField === 'alarm' ? 'alarm' : (selected.type === 'sheet' || selected.type === 'conveyor' ? 'lineSpeed' : 'rotationSpeed');
    const binding: SceneBinding = { property, field: bindingField, factor: property === 'rotationSpeed' ? 0.04 : 1, offset: 0, onInvalid: 'stop' };
    updateSelected({ bindings: [...selected.bindings.filter((item) => item.property !== binding.property), binding] });
  };

  useEffect(() => {
    if (!simulation.playing) {return undefined;}
    const timer = window.setInterval(() => {
      setSimulation((current) => current.failed ? current : { ...current, temperature: 840 + Math.sin(Date.now() / 4500) * 18 });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [simulation.playing, simulation.failed]);

  const ui = {
    shell: { display: 'flex', flexDirection: 'column' as const, width: '100%', height: '100%', minHeight: 0, color: dark ? '#dce5ec' : '#1d2b36', background: dark ? '#111a22' : '#f2f5f7', fontFamily: 'Inter, system-ui, sans-serif', fontSize: 12 },
    toolbar: { display: 'flex', alignItems: 'center', gap: 7, minHeight: 48, padding: '0 12px', borderBottom: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#192630' : '#ffffff', flexWrap: 'wrap' as const },
    button: { border: `1px solid ${dark ? '#3b5363' : '#bdcbd4'}`, borderRadius: 5, padding: '6px 9px', background: dark ? '#223543' : '#fff', color: 'inherit', cursor: 'pointer' },
    body: { position: 'relative' as const, display: 'grid', gridTemplateColumns: compact ? 'minmax(0, 1fr)' : editMode ? '188px minmax(0, 1fr) 270px' : '0 minmax(0, 1fr) 0', flex: 1, minHeight: 0 },
    panel: { minWidth: 0, overflow: 'auto' as const, padding: 12, borderRight: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#17232c' : '#fff' },
    rightPanel: { minWidth: 0, overflow: 'auto' as const, padding: 12, borderLeft: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, background: dark ? '#17232c' : '#fff' },
    canvas: { position: 'relative' as const, minWidth: 0, minHeight: 0, overflow: 'hidden', background: '#101a23' },
    title: { margin: '2px 0 10px', color: dark ? '#e6edf2' : '#243541', fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' as const },
    rowButton: { display: 'flex', alignItems: 'center', width: '100%', gap: 7, margin: '3px 0', padding: '7px 8px', border: '1px solid transparent', borderRadius: 5, color: 'inherit', background: 'transparent', textAlign: 'left' as const, cursor: 'pointer' },
    input: { width: '100%', minWidth: 0, boxSizing: 'border-box' as const, padding: '6px 7px', border: `1px solid ${dark ? '#405462' : '#bdcbd4'}`, borderRadius: 4, color: 'inherit', background: dark ? '#101a22' : '#fff' },
    field: { display: 'grid', gap: 5, marginBottom: 10, color: dark ? '#9cadb9' : '#5e707c', fontSize: 11 },
    status: { minHeight: 30, padding: '7px 12px', borderTop: `1px solid ${dark ? '#30414f' : '#c9d4dc'}`, color: dark ? '#95a7b5' : '#61737f', background: dark ? '#17232c' : '#fff' },
  };

  return (
      <div ref={shellRef} style={ui.shell} data-testid="vision3d-editor">
      <div style={ui.toolbar}>
        <strong style={{ marginRight: 8, color: dark ? '#e4edf3' : '#293c48', fontSize: 14 }}>Visão 3D</strong>
        <input aria-label="Nome da cena" style={{ ...ui.input, width: 190 }} maxLength={120} value={scene.name} onChange={(event) => setScene((current) => ({ ...current, name: event.currentTarget.value }))} />
        <button type="button" style={{ ...ui.button, color: editMode ? '#cde6f5' : '#a4e2bc' }} aria-pressed={!editMode} onClick={() => setEditMode((current) => !current)}>{editMode ? 'Modo edição' : 'Modo visualização'}</button>
        {compact && editMode && <><button type="button" style={ui.button} aria-expanded={showLibraryPanel} onClick={() => setShowLibraryPanel((current) => !current)}>Biblioteca</button><button type="button" style={ui.button} aria-expanded={showInspectorPanel} onClick={() => setShowInspectorPanel((current) => !current)}>Inspeção</button></>}
        <button type="button" style={ui.button} onClick={() => { const empty = createEmptyScene(); setScene(empty); setSelectedId(undefined); engineRef.current?.setScene(empty); }}>Nova cena</button>
        <button type="button" style={ui.button} onClick={() => importRef.current?.click()}>Importar JSON</button>
        <button type="button" style={ui.button} onClick={exportScene}>Exportar JSON</button>
        <button type="button" style={ui.button} onClick={saveScene}>Salvar local</button>
        <span style={{ flex: 1 }} />
        <button type="button" style={ui.button} onClick={() => engineRef.current?.centerCamera()}>Centralizar câmera</button>
        <button type="button" style={ui.button} onClick={() => engineRef.current?.resetCamera()}>Reset câmera</button>
        <button type="button" style={ui.button} onClick={toggleProjection}>{scene.camera.projection === 'perspective' ? 'Perspectiva' : 'Ortográfica'}</button>
        <button type="button" style={ui.button} aria-pressed={scene.showGrid} onClick={() => toggleSceneHelper('showGrid')}>Grade {scene.showGrid ? 'on' : 'off'}</button>
        <button type="button" style={ui.button} aria-pressed={scene.showAxes} onClick={() => toggleSceneHelper('showAxes')}>Eixos {scene.showAxes ? 'on' : 'off'}</button>
        <button type="button" style={ui.button} aria-pressed={scene.shadowsEnabled} onClick={() => { const shadowsEnabled = !scene.shadowsEnabled; setScene((current) => ({ ...current, shadowsEnabled })); engineRef.current?.setShadows(shadowsEnabled); }}>Sombras {scene.shadowsEnabled ? 'on' : 'off'}</button>
        <button type="button" style={ui.button} onClick={toggleFullscreen}>Tela cheia</button>
        <input ref={importRef} type="file" accept="application/json,.json" onChange={importScene} hidden aria-label="Importar cena JSON" />
      </div>
      <div style={ui.body}>
        <aside style={{ ...ui.panel, position: compact ? 'absolute' : 'relative', top: compact ? 0 : undefined, bottom: compact ? 0 : undefined, left: 0, zIndex: 3, width: compact ? 'min(220px, 75vw)' : 188, display: editMode && (!compact || showLibraryPanel) ? 'block' : 'none' }} aria-label="Biblioteca e hierarquia">
          <h2 style={ui.title}>Equipamentos</h2>
          {Object.entries(equipmentLabels).map(([type, label]) => <button key={type} type="button" style={ui.rowButton} onClick={() => addEquipment(type as EquipmentType)}><span aria-hidden="true">＋</span>{label}</button>)}
          <h2 style={{ ...ui.title, marginTop: 20 }}>Hierarquia</h2>
          {scene.objects.map((object) => <button key={object.id} type="button" style={{ ...ui.rowButton, background: object.id === selectedId ? (dark ? '#294457' : '#e7f1f7') : 'transparent', borderColor: object.id === selectedId ? (dark ? '#47718a' : '#a7c4d5') : 'transparent' }} aria-pressed={object.id === selectedId} onClick={() => { setSelectedId(object.id); engineRef.current?.select(object.id); }}>{object.visible ? '◈' : '○'} {object.name}</button>)}
        </aside>
        <section style={ui.canvas} aria-label="Viewport 3D">
          <div ref={canvasRef} style={{ position: 'absolute', inset: 0 }} />
          {message && <div role="status" style={{ position: 'absolute', left: 12, bottom: 42, padding: '8px 10px', borderRadius: 5, color: '#fff', background: 'rgba(17,26,34,.9)' }}>{message}</div>}
          <div style={{ position: 'absolute', top: 12, left: 12, pointerEvents: 'none', padding: '6px 9px', borderRadius: 4, border: '1px solid #cc8d3e', color: '#ffe0ad', background: 'rgba(45,32,19,.82)', fontWeight: 700, letterSpacing: '.06em' }}>MODO SIMULAÇÃO — DADOS FICTÍCIOS</div>
          {editMode && <div style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', gap: 5, padding: 5, borderRadius: 5, background: 'rgba(15,24,32,.82)' }}>
            {(['translate', 'rotate', 'scale'] as TransformMode[]).map((transformMode) => <button key={transformMode} type="button" aria-pressed={mode === transformMode} style={{ ...ui.button, padding: '5px 8px', color: mode === transformMode ? '#fff' : '#c4d0d8', background: mode === transformMode ? '#315a73' : 'transparent' }} onClick={() => setMode(transformMode)}>{transformMode === 'translate' ? 'Mover' : transformMode === 'rotate' ? 'Rotacionar' : 'Escalar'}</button>)}
          </div>}
        </section>
        <aside style={{ ...ui.rightPanel, position: compact ? 'absolute' : 'relative', top: compact ? 0 : undefined, bottom: compact ? 0 : undefined, right: 0, zIndex: 3, width: compact ? 'min(280px, 78vw)' : 270, display: editMode && (!compact || showInspectorPanel) ? 'block' : 'none' }} aria-label="Propriedades e simulação">
          <h2 style={ui.title}>Inspeção</h2>
          {selected ? <>
            <label style={ui.field}>Nome<input style={ui.input} value={selected.name} maxLength={120} onChange={(event) => updateSelected({ name: event.currentTarget.value })} /></label>
            <label style={ui.field}>Material e cor<input type="color" style={{ ...ui.input, height: 34, padding: 2 }} value={selected.color} onChange={(event) => updateSelected({ color: event.currentTarget.value })} /></label>
            {(['position', 'rotation', 'scale'] as const).map((property) => <fieldset key={property} style={{ margin: '10px 0', padding: '8px 7px', border: `1px solid ${dark ? '#354754' : '#d4dee4'}`, borderRadius: 5 }}><legend style={{ color: dark ? '#aebdca' : '#586a75' }}>{property === 'position' ? 'Posição XYZ' : property === 'rotation' ? 'Rotação XYZ' : 'Escala XYZ'}</legend><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>{(['x', 'y', 'z'] as const).map((axis) => <label key={axis} style={ui.field}>{axis.toUpperCase()}<input style={ui.input} type="number" step={property === 'rotation' ? 0.1 : 0.1} value={Number(selected[property][axis].toFixed(3))} onChange={(event) => updateSelected({ [property]: { ...selected[property], [axis]: Number(event.currentTarget.value) } } as Partial<SceneObjectDocument>)} /></label>)}</div></fieldset>)}
            <div style={{ display: 'flex', gap: 6 }}><button type="button" style={ui.button} onClick={duplicateSelected}>Duplicar</button><button type="button" style={{ ...ui.button, color: '#ff9e94' }} onClick={deleteSelected}>Excluir</button></div>
            <h3 style={{ ...ui.title, marginTop: 18 }}>Vínculos de animação</h3>
            {selected.bindings.map((binding) => <div key={`${binding.property}-${binding.field}`} style={{ marginBottom: 5, color: dark ? '#aebdca' : '#586a75' }}>{binding.property} ← {binding.field} · {binding.factor}× + {binding.offset}</div>)}
            <label style={ui.field}>Dado simulado<select style={ui.input} value={bindingField} onChange={(event) => setBindingField(event.currentTarget.value)}><option value="lineSpeed">Velocidade da linha</option><option value="temperature">Temperatura</option><option value="alarm">Estado de alarme</option></select></label>
            <button type="button" style={ui.button} onClick={addBinding}>Adicionar vínculo</button>
          </> : <p style={{ color: dark ? '#8fa1ae' : '#70828e' }}>Selecione um equipamento no cenário ou na hierarquia.</p>}
          <h2 style={{ ...ui.title, marginTop: 22 }}>Dados da demonstração</h2>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '7px 12px', marginBottom: 12 }}><span>Velocidade de linha</span><strong>{Number(samples.lineSpeed.value).toFixed(1)} m/min</strong><span>Temperatura do forno</span><strong>{Number(samples.temperature.value).toFixed(0)} °C</strong><span>Estado</span><strong style={{ color: simulation.failed ? '#ff7777' : '#75d49a' }}>{simulation.failed ? 'ALARME' : 'NORMAL'}</strong><span>Qualidade</span><strong>Desconhecida</strong></div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}><button type="button" style={ui.button} onClick={toggleSimulation}>{simulation.playing ? 'Pausar' : 'Iniciar'}</button><button type="button" style={ui.button} onClick={resetSimulation}>Reiniciar</button></div>
          <label style={ui.field}>Velocidade da linha: {simulation.speed.toFixed(1)}×<input aria-label="Velocidade da linha" type="range" min="0.2" max="2" step="0.1" value={simulation.speed} onChange={(event) => setSimulation((current) => ({ ...current, speed: Number(event.currentTarget.value) }))} /></label>
          <label style={ui.field}>Temperatura: {simulation.temperature.toFixed(0)} °C<input aria-label="Temperatura do forno" type="range" min="650" max="1050" step="10" value={simulation.temperature} onChange={(event) => setSimulation((current) => ({ ...current, temperature: Number(event.currentTarget.value) }))} /></label>
          <div style={{ display: 'flex', gap: 6 }}><button type="button" style={ui.button} onClick={() => setSimulation((current) => ({ ...current, failed: true }))}>Simular falha</button><button type="button" style={ui.button} onClick={() => setSimulation((current) => ({ ...current, failed: false }))}>Normalizar</button></div>
        </aside>
      </div>
      <footer style={ui.status}><span>Objetos: {metrics.objectCount}</span><span style={{ marginLeft: 16 }}>FPS: {metrics.fps}</span><span style={{ marginLeft: 16 }}>Draw calls: {metrics.drawCalls}</span><span style={{ marginLeft: 16 }}>{message || 'Editor visual • Three.js/WebGL'}</span></footer>
    </div>
  );
}
