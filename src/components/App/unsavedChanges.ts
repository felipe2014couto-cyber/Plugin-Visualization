import type { DisplayDocument } from '../../display/displayDocument';

/**
 * Creates a stable fingerprint string of a DisplayDocument, focusing strictly on
 * persistable content (Display, Mini-Sheets, Calculations, Programming).
 * This string can be used to compare if two versions of a document are
 * semantically identical, ignoring runtime-only memory references.
 */
export function serializePersistableDocument(document: DisplayDocument): string {
  // Extract only what effectively changes the dashboard configuration.
  const {
    id,
    name,
    schemaVersion,
    surface,
    elements,
    calculations,
    miniSheets,
    programming,
    vision3dProject,
  } = document;

  return JSON.stringify({
    id,
    name,
    schemaVersion,
    surface,
    elements,
    calculations,
    miniSheets,
    programming,
    vision3dProject,
  });
}

const PERSISTABLE_DOCUMENT_FIELDS = ['id', 'name', 'schemaVersion', 'surface', 'elements', 'calculations', 'miniSheets', 'programming', 'vision3dProject'] as const;
type PersistableDocumentField = typeof PERSISTABLE_DOCUMENT_FIELDS[number];

export interface DashboardDocumentMergeResult {
  document: DisplayDocument;
  conflicts: PersistableDocumentField[];
}

/** Merge independent local/server edits against the cached document without dropping either side. */
export function mergePersistableDocumentChanges(base: DisplayDocument, local: DisplayDocument, server: DisplayDocument): DashboardDocumentMergeResult {
  const merged = { ...server };
  const conflicts: PersistableDocumentField[] = [];
  for (const field of PERSISTABLE_DOCUMENT_FIELDS) {
    const baseValue = JSON.stringify(base[field]);
    const localValue = JSON.stringify(local[field]);
    const serverValue = JSON.stringify(server[field]);
    const localChanged = localValue !== baseValue;
    const serverChanged = serverValue !== baseValue;
    if (localChanged && serverChanged && localValue !== serverValue) {
      conflicts.push(field);
    } else if (localChanged && !serverChanged) {
      (merged as unknown as Record<PersistableDocumentField, unknown>)[field] = local[field];
    }
  }
  return { document: merged, conflicts };
}
