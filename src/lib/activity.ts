export type ActivityStatus =
  | 'VALIDATED'
  | 'VALIDATION_FAILED'
  | 'PREPARED'
  | 'APPROVED'
  | 'CANCELLED'
  | 'PUSH_SUCCESS'
  | 'PUSH_FAILED';

export interface ActivityEntry {
  id: string;
  bundleId: string;
  projectName: string;
  repository: string;
  branch: string;
  fileCount: number;
  publishRequested: boolean;
  status: ActivityStatus;
  commitUrl?: string;
  summary: string;
  timestamp: string;
}

const MAX_SESSION_ACTIVITY_ENTRIES = 50;

export function createActivityEntry(params: {
  bundleId: string;
  projectName: string;
  repository: string;
  branch: string;
  fileCount: number;
  publishRequested: boolean;
  status: ActivityStatus;
  commitUrl?: string;
  summary: string;
  now?: Date;
}): ActivityEntry {
  const now = params.now ?? new Date();
  return {
    id: `act-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    bundleId: params.bundleId,
    projectName: params.projectName,
    repository: params.repository,
    branch: params.branch,
    fileCount: params.fileCount,
    publishRequested: params.publishRequested,
    status: params.status,
    commitUrl: params.commitUrl,
    summary: params.summary,
    timestamp: now.toISOString(),
  };
}

/**
 * Prepends an entry to the session-only activity list without storing source code or secrets.
 */
export function appendActivityEntry(
  history: ReadonlyArray<ActivityEntry>,
  entry: ActivityEntry
): ActivityEntry[] {
  return [entry, ...history].slice(0, MAX_SESSION_ACTIVITY_ENTRIES);
}

export function formatActivityTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString();
}
