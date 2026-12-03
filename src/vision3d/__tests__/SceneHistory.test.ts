import { createEmptyScene, createSceneObject } from '../scene/SceneDocument';
import { SceneHistory } from '../scene/SceneHistory';

describe('SceneHistory', () => {
  it('undoes, redoes, and discards a future branch after a new edit', () => {
    const initial = createEmptyScene();
    const history = new SceneHistory(initial);
    const first = { ...initial, name: 'Primeira alteração' };
    history.push(first);
    const second = { ...first, name: 'Segunda alteração' };
    history.push(second);

    expect(history.undo()?.name).toBe('Primeira alteração');
    expect(history.undo()?.name).toBe(initial.name);
    expect(history.redo()?.name).toBe('Primeira alteração');
    history.push({ ...first, name: 'Novo ramo' });
    expect(history.canRedo).toBe(false);
    expect(history.undo()?.name).toBe('Primeira alteração');
  });

  it('bounds stored history and preserves complete scene data', () => {
    const scene = createEmptyScene();
    const history = new SceneHistory(scene, 3);
    for (let index = 0; index < 6; index += 1) {
      const object = createSceneObject('motor', index + 1);
      history.push({ ...scene, name: `Snapshot ${index}`, objects: [object] });
    }
    expect(history.size).toBe(3);
    expect(history.undo()?.objects[0].type).toBe('motor');
  });
});
