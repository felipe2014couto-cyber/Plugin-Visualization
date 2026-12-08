import { serializeSceneProject, type SceneProjectDocument } from './SceneProject';

export type ProjectDraftStatus = 'none' | 'local' | 'conflict' | 'recovery' | 'error';

export const PROJECT_DRAFT_PREFIX = 'aperam-visualization-3d-draft:';

export function getProjectDraftKey(context: string, dashboardUid?: string): string {
  return `${PROJECT_DRAFT_PREFIX}${encodeURIComponent(`${context}:${dashboardUid ?? 'new'}`)}`;
}

export function serializeProjectDraftEnvelope(project: SceneProjectDocument, baseServerVersion?: number, baseServerFingerprint?: string): string {
  return JSON.stringify({ draftVersion: 1, project, baseServerVersion, baseServerFingerprint, updatedAt: Date.now() });
}

export interface BrowserProjectDraft {
  project?: SceneProjectDocument;
  baseServerVersion?: number;
  baseServerFingerprint?: string;
  legacy: boolean;
  invalid?: boolean;
  invalidRaw?: string;
}

export interface ProjectDraftResolution {
  project?: SceneProjectDocument;
  recoveryProject?: SceneProjectDocument;
  status: ProjectDraftStatus;
  conflict: boolean;
  appliedDraft: boolean;
}

/**
 * A legacy draft has no dashboard or account identity. Keep it recoverable, but
 * never report it as a version conflict for an unrelated server project.
 */
export function resolveProjectDraft(
  serverProject: SceneProjectDocument | undefined,
  localDraft: BrowserProjectDraft | undefined,
  serverVersion: number | undefined,
): ProjectDraftResolution {
  if (localDraft?.invalid) {
    return { project: serverProject, status: 'error', conflict: false, appliedDraft: false };
  }
  const draftProject = localDraft?.project;
  if (!draftProject) {
    return { project: serverProject, status: 'none', conflict: false, appliedDraft: false };
  }

  if (!serverProject) {
    return { project: draftProject, status: 'local', conflict: false, appliedDraft: true };
  }

  const serverFingerprint = serializeSceneProject(serverProject);
  const draftFingerprint = serializeSceneProject(draftProject);
  if (serverFingerprint === draftFingerprint) {
    return { project: serverProject, status: 'none', conflict: false, appliedDraft: false };
  }

  if (localDraft.legacy) {
    return { project: serverProject, recoveryProject: draftProject, status: 'recovery', conflict: false, appliedDraft: false };
  }

  if (localDraft.baseServerVersion === serverVersion && localDraft.baseServerFingerprint === serverFingerprint) {
    return { project: draftProject, status: 'local', conflict: false, appliedDraft: true };
  }

  return { project: serverProject, recoveryProject: draftProject, status: 'conflict', conflict: true, appliedDraft: false };
}
