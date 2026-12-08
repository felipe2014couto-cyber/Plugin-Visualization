import { createEmptyScene } from './SceneDocument';
import { createSceneProject, serializeSceneProject } from './SceneProject';
import { resolveProjectDraft, serializeProjectDraftEnvelope } from './ProjectDraftPersistence';

describe('project draft reconciliation', () => {
  const server = createSceneProject(createEmptyScene());
  const version = 7;

  it('treats an identical local project as saved and rebases the draft fingerprint', () => {
    const result = resolveProjectDraft(server, {
      project: server,
      baseServerVersion: version - 1,
      baseServerFingerprint: 'old-baseline',
      legacy: false,
    }, version);
    expect(result).toMatchObject({ project: server, status: 'none', conflict: false, appliedDraft: false });
  });

  it('offers an unscoped legacy project for recovery instead of reporting a dashboard conflict', () => {
    const older = { ...server, scenes: [{ ...server.scenes[0], name: 'Rascunho antigo' }] };
    const result = resolveProjectDraft(server, { project: older, legacy: true }, version);
    expect(result).toMatchObject({ project: server, recoveryProject: older, status: 'recovery', conflict: false, appliedDraft: false });
  });

  it('does not report a legacy conflict when its project matches the current server fingerprint', () => {
    const result = resolveProjectDraft(server, { project: server, legacy: true }, version);
    expect(result).toMatchObject({ project: server, status: 'none', conflict: false, appliedDraft: false });
  });

  it('applies a contextual draft based on the current server version and fingerprint', () => {
    const local = { ...server, scenes: [{ ...server.scenes[0], name: 'Edição local' }] };
    const result = resolveProjectDraft(server, {
      project: local,
      baseServerVersion: version,
      baseServerFingerprint: serializeSceneProject(server),
      legacy: false,
    }, version);
    expect(result).toMatchObject({ project: local, status: 'local', conflict: false, appliedDraft: true });
  });

  it('applies a draft when only its server version is stale but the persisted baseline is identical', () => {
    const local = { ...server, scenes: [{ ...server.scenes[0], name: 'Rascunho divergente' }] };
    const result = resolveProjectDraft(server, {
      project: local,
      baseServerVersion: version - 1,
      baseServerFingerprint: serializeSceneProject(server),
      legacy: false,
    }, version);
    expect(result).toMatchObject({ project: local, status: 'local', conflict: false, appliedDraft: true });
  });

  it('keeps a genuine contextual fingerprint conflict available for explicit resolution', () => {
    const local = { ...server, scenes: [{ ...server.scenes[0], name: 'Rascunho divergente' }] };
    const result = resolveProjectDraft(server, {
      project: local,
      baseServerVersion: version,
      baseServerFingerprint: 'different-content',
      legacy: false,
    }, version);
    expect(result).toMatchObject({ project: server, recoveryProject: local, status: 'conflict', conflict: true, appliedDraft: false });
  });

  it('serializes version and fingerprint metadata in the saved draft envelope', () => {
    const value = JSON.parse(serializeProjectDraftEnvelope(server, version, serializeSceneProject(server))) as Record<string, unknown>;
    expect(value).toMatchObject({ draftVersion: 1, project: server, baseServerVersion: version, baseServerFingerprint: serializeSceneProject(server) });
  });
});
