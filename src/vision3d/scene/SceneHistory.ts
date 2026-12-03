import type { SceneDocument } from './SceneDocument';
import { deserializeScene, serializeScene } from './SceneSerializer';

/** Bounded document snapshots; transient PI samples and render state are never recorded. */
export class SceneHistory {
  private snapshots: string[];
  private cursor = 0;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private bytes: number;

  constructor(initial: SceneDocument, maxEntries = 30, maxBytes = 20_000_000) {
    const snapshot = serializeScene(initial);
    this.snapshots = [snapshot];
    this.bytes = snapshot.length;
    this.maxEntries = Math.max(2, maxEntries);
    this.maxBytes = Math.max(snapshot.length, maxBytes);
  }

  get canUndo(): boolean {return this.cursor > 0;}
  get canRedo(): boolean {return this.cursor < this.snapshots.length - 1;}
  get size(): number {return this.snapshots.length;}

  push(scene: SceneDocument): void {
    const snapshot = serializeScene(scene);
    if (snapshot === this.snapshots[this.cursor]) {return;}
    this.snapshots = this.snapshots.slice(0, this.cursor + 1);
    this.bytes = this.snapshots.reduce((total, item) => total + item.length, 0);
    this.snapshots.push(snapshot);
    this.cursor = this.snapshots.length - 1;
    this.bytes += snapshot.length;
    while (this.snapshots.length > 1 && (this.snapshots.length > this.maxEntries || this.bytes > this.maxBytes)) {
      this.bytes -= this.snapshots.shift()!.length;
      this.cursor -= 1;
    }
  }

  undo(): SceneDocument | undefined {
    if (!this.canUndo) {return undefined;}
    this.cursor -= 1;
    return deserializeScene(this.snapshots[this.cursor]);
  }

  redo(): SceneDocument | undefined {
    if (!this.canRedo) {return undefined;}
    this.cursor += 1;
    return deserializeScene(this.snapshots[this.cursor]);
  }
}
