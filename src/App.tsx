import { useEffect, useMemo, useState } from 'react';
import { Navigation } from './components/Navigation';
import type { DashboardTab } from './components/Navigation';
import { Placeholder } from './components/Placeholder';
import {
  appendActivityEntry,
  createActivityEntry,
  formatActivityTimestamp,
} from './lib/activity';
import type { ActivityEntry } from './lib/activity';
import {
  formatCbpError,
  parseAndValidateCbpPackage,
} from './lib/cbp';
import type { CbpParseResult } from './lib/cbp';
import { readClipboardText } from './lib/clipboard';
import {
  classifyGitHubError,
  getErrorRecoveryGuidance,
} from './lib/errorGuidance';
import {
  approveChangePlan,
  cancelChangePlan,
  createInMemoryWorkspace,
  formatShortHash,
  prepareChangePlan,
} from './lib/fileManager';
import type { ChangePlan } from './lib/fileManager';
import {
  createHttpGitHubService,
  DEFAULT_SYNC_BRANCH,
  doesPackageMatchSelectedRepository,
} from './lib/github';
import type {
  GitHubAuthStatus,
  GitHubBranch,
  GitHubCommitResult,
  GitHubRepository,
  GitHubUiConnectionState,
} from './lib/github';
import {
  APP_NAME,
  APP_VERSION,
  CURRENT_PHASE,
  PIPELINE_STAGES,
  PROTOCOL_CODE,
  PROTOCOL_NAME,
  PROTOCOL_VERSION,
} from './lib/constants';

const PASTE_PLACEHOLDER = `<<<CBP_PACKAGE_START>>>
PROTOCOL: CBP
PROTOCOL_VERSION: 1.0
BUNDLE_ID: unique-id-001
PROJECT_ID: project-id
PROJECT_NAME: Example Project
REPOSITORY: owner/repository
BRANCH: bridge-sync
PUBLISH: false

<<<CBP_FILE_START>>>
PATH: index.html
OPERATION: CREATE
<<<CBP_CONTENT_START>>>
<!doctype html>
<html>
  <body>
    <h1>Hello World</h1>
  </body>
</html>
<<<CBP_CONTENT_END>>>
<<<CBP_FILE_END>>>
<<<CBP_PACKAGE_END>>>`;

// Read-only in-memory preview snapshot for local change-plan simulation only.
const DEMO_WORKSPACE_FILES: Record<string, string> = {
  'src/app.ts': 'export const version = "0.1.0";\n',
  'docs/notes.md': '# Notes\n\nInitial note.\n',
  'old.txt': 'Obsolete placeholder file.\n',
};

const githubService = createHttpGitHubService();

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function getGitHubStateLabel(state: GitHubUiConnectionState): string {
  switch (state) {
    case 'configuration_required':
      return 'Configuration required';
    case 'connected':
      return 'Connected';
    case 'repository_selected':
      return 'Repository selected';
    case 'awaiting_approval':
      return 'Changes awaiting approval';
    case 'push_in_progress':
      return 'Push in progress';
    case 'push_successful':
      return 'Push successful';
    case 'push_failed':
      return 'Push failed';
    default:
      return 'Not connected';
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [rawInput, setRawInput] = useState('');
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);
  const [parseResult, setParseResult] = useState<CbpParseResult | null>(null);
  const [changePlan, setChangePlan] = useState<ChangePlan | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);

  const [authStatus, setAuthStatus] = useState<GitHubAuthStatus>({
    configured: false,
    connected: false,
    state: 'not_connected',
  });
  const [repositories, setRepositories] = useState<GitHubRepository[]>([]);
  const [repoSearch, setRepoSearch] = useState('');
  const [selectedRepoName, setSelectedRepoName] = useState('');
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<string>(DEFAULT_SYNC_BRANCH);
  const [confirmTarget, setConfirmTarget] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [commitResult, setCommitResult] = useState<GitHubCommitResult | null>(null);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [activityLog, setActivityLog] = useState<ActivityEntry[]>([]);
  useEffect(() => {
  void githubService.getAuthStatus().then(async (status) => {
    setAuthStatus(status);
    if (status.connected) {
      try {
        const repos = await githubService.listRepositories();
        setRepositories(repos);
      } catch (err) {
        setGithubError(err instanceof Error ? err.message : 'Failed to load repos.');
      }
    }
  });
}, []);

  const selectedRepo = useMemo(
    () => repositories.find((r) => r.fullName === selectedRepoName) ?? null,
    [repositories, selectedRepoName]
  );

  const filteredRepositories = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    if (!q) return repositories;
    return repositories.filter((repo) =>
      repo.fullName.toLowerCase().includes(q)
    );
  }, [repositories, repoSearch]);

  const uiGitHubState: GitHubUiConnectionState = useMemo(() => {
    if (isPushing) return 'push_in_progress';
    if (commitResult) {
      return commitResult.ok ? 'push_successful' : 'push_failed';
    }
    if (authStatus.state === 'configuration_required') {
      return 'configuration_required';
    }
    if (!authStatus.connected) {
      return 'not_connected';
    }
    if (!selectedRepoName) {
      return 'connected';
    }
    if (changePlan && changePlan.lifecycleState === 'PREPARED') {
      return 'awaiting_approval';
    }
    return 'repository_selected';
  }, [isPushing, commitResult, authStatus, selectedRepoName, changePlan]);

  const repoMismatch = Boolean(
    selectedRepoName &&
      changePlan &&
      !doesPackageMatchSelectedRepository(changePlan.repository, selectedRepoName)
  );

  const canPushToGitHub = Boolean(
    authStatus.connected &&
      selectedRepoName &&
      selectedBranch &&
      changePlan &&
      changePlan.lifecycleState === 'APPROVED' &&
      confirmTarget &&
      !repoMismatch &&
      !isPushing
  );

  function recordActivity(entry: Omit<ActivityEntry, 'id' | 'timestamp'>) {
    setActivityLog((prev) =>
      appendActivityEntry(prev, createActivityEntry(entry))
    );
  }

  async function handlePasteFromClipboard() {
    setClipboardNotice(null);
    const result = await readClipboardText();
    if (!result.ok || result.text === undefined) {
      setClipboardNotice(
        result.errorMessage ?? 'Unable to read clipboard. Paste manually instead.'
      );
      return;
    }
    setRawInput(result.text);
    setClipboardNotice('Clipboard text pasted. Click "Parse Package" to validate.');
  }

  async function handleParse() {
    setClipboardNotice(null);
    const result = parseAndValidateCbpPackage(rawInput);
    setParseResult(result);
    setChangePlan(null);
    setCommitResult(null);
    setConfirmTarget(false);

    if (!result.ok) {
      recordActivity({
        bundleId: 'unknown',
        projectName: 'Unparsed Input',
        repository: '—',
        branch: '—',
        fileCount: 0,
        publishRequested: false,
        status: 'VALIDATION_FAILED',
        summary: `Rejected with ${result.errors.length} validation issue(s).`,
      });
      return;
    }

    setIsPreparing(true);
    try {
      const workspace = createInMemoryWorkspace(
        result.package.projectId,
        DEMO_WORKSPACE_FILES
      );
      const plan = await prepareChangePlan(result.package, workspace);
      setChangePlan(plan);
      recordActivity({
        bundleId: result.package.bundleId,
        projectName: result.package.projectName,
        repository: result.package.repository,
        branch: result.package.branch,
        fileCount: result.package.files.length,
        publishRequested: result.package.publish,
        status: 'PREPARED',
        summary:
          plan.hasConflicts || plan.hasErrors
            ? 'Change plan prepared with conflicts/errors.'
            : 'Change plan prepared and ready for approval.',
      });
    } finally {
      setIsPreparing(false);
    }
  }

  function handleClear() {
    setRawInput('');
    setClipboardNotice(null);
    setParseResult(null);
    setChangePlan(null);
    setCommitResult(null);
    setConfirmTarget(false);
  }

  function handleApprovePlan() {
    if (!changePlan || !changePlan.canApprove) return;
    const approved = approveChangePlan(changePlan);
    setChangePlan(approved);
    recordActivity({
      bundleId: approved.bundleId,
      projectName: approved.projectName,
      repository: approved.repository,
      branch: approved.branch,
      fileCount: approved.operations.length,
      publishRequested: approved.publishRequested,
      status: 'APPROVED',
      summary: 'Change plan explicitly approved by user (not yet pushed).',
    });
  }

  function handleCancelPreview() {
    if (!changePlan) return;
    const cancelled = cancelChangePlan(changePlan);
    setChangePlan(cancelled);
    setConfirmTarget(false);
    recordActivity({
      bundleId: cancelled.bundleId,
      projectName: cancelled.projectName,
      repository: cancelled.repository,
      branch: cancelled.branch,
      fileCount: cancelled.operations.length,
      publishRequested: cancelled.publishRequested,
      status: 'CANCELLED',
      summary: getErrorRecoveryGuidance('APPROVAL_CANCELLED'),
    });
  }

  async function handleConnectGitHub() {
    setGithubError(null);
    setCommitResult(null);

    const status = await githubService.getAuthStatus();
    setAuthStatus(status);

    if (!status.configured) {
      return;
    }

    if (!status.connected) {
      window.location.assign(githubService.getConnectUrl());
      return;
    }

    try {
      const repos = await githubService.listRepositories();
      setRepositories(repos);
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'Failed to fetch authorized repositories.';
      const category = classifyGitHubError(msg);
      setGithubError(`${msg} ${getErrorRecoveryGuidance(category)}`);
    }
  }

  async function handleDisconnectGitHub() {
    setGithubError(null);
    try {
      await githubService.disconnect();
    } catch {
      // Clear local state cleanly even if the session already expired
    }
    setAuthStatus({
      configured: authStatus.configured,
      connected: false,
      state: 'not_connected',
    });
    setRepositories([]);
    setSelectedRepoName('');
    setBranches([]);
    setSelectedBranch(DEFAULT_SYNC_BRANCH);
    setConfirmTarget(false);
    setCommitResult(null);
  }

  async function handleSelectRepository(fullName: string) {
    setSelectedRepoName(fullName);
    setConfirmTarget(false);
    setCommitResult(null);
    setGithubError(null);
    setBranches([]);

    const repo = repositories.find((r) => r.fullName === fullName);
    if (!repo) return;

    try {
      const branchList = await githubService.listBranches(repo.owner, repo.name);
      setBranches(branchList);
      const hasSyncBranch = branchList.some((b) => b.name === DEFAULT_SYNC_BRANCH);
      setSelectedBranch(hasSyncBranch ? DEFAULT_SYNC_BRANCH : repo.defaultBranch);
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'Unable to load branches for repository.';
      const category = classifyGitHubError(msg);
      setGithubError(`${msg} ${getErrorRecoveryGuidance(category)}`);
    }
  }

  async function handlePushChanges() {
    if (!canPushToGitHub || !changePlan) return;

    setIsPushing(true);
    setGithubError(null);
    setCommitResult(null);

    try {
      const result = await githubService.pushApprovedChanges({
        repository: selectedRepoName,
        branch: selectedBranch,
        baseBranch: selectedRepo?.defaultBranch,
        bundleId: changePlan.bundleId,
        projectId: changePlan.projectId,
        projectName: changePlan.projectName,
        explicitUserConfirmed: confirmTarget,
        files: changePlan.operations.map((op) => ({
          path: op.path,
          operation: op.operation,
          previousHash: op.previousHash,
          newHash: op.newHash,
          preparedContent: op.preparedContent,
        })),
      });
      setCommitResult(result);
      recordActivity({
        bundleId: changePlan.bundleId,
        projectName: changePlan.projectName,
        repository: selectedRepoName,
        branch: selectedBranch,
        fileCount: changePlan.operations.length,
        publishRequested: changePlan.publishRequested,
        status: result.ok ? 'PUSH_SUCCESS' : 'PUSH_FAILED',
        commitUrl: result.commitUrl,
        summary: result.ok
          ? 'Approved changes committed to GitHub.'
          : result.errorMessage ?? getErrorRecoveryGuidance('PUSH_FAILURE'),
      });
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'GitHub commit request failed.';
      const category = classifyGitHubError(msg);
      setGithubError(`${msg} ${getErrorRecoveryGuidance(category)}`);
      recordActivity({
        bundleId: changePlan.bundleId,
        projectName: changePlan.projectName,
        repository: selectedRepoName,
        branch: selectedBranch,
        fileCount: changePlan.operations.length,
        publishRequested: changePlan.publishRequested,
        status: 'PUSH_FAILED',
        summary: getErrorRecoveryGuidance(category),
      });
    } finally {
      setIsPushing(false);
    }
  }

  const workflowSteps = [
    { label: '1. Paste CBP package', done: rawInput.trim().length > 0, blocked: false },
    { label: '2. Parse package', done: parseResult !== null, blocked: false },
    {
      label: '3. Validate package',
      done: Boolean(parseResult?.ok),
      blocked: parseResult !== null && !parseResult.ok,
    },
    { label: '4. Project & repo details', done: Boolean(parseResult?.ok), blocked: false },
    {
      label: '5. Confirm GitHub repository',
      done: Boolean(selectedRepoName) && !repoMismatch,
      blocked: repoMismatch,
    },
    { label: '6. Select branch', done: Boolean(selectedRepoName && selectedBranch), blocked: false },
    { label: '7. Generate change plan', done: changePlan !== null, blocked: false },
    {
      label: '8. Preview operations',
      done: Boolean(changePlan && !changePlan.hasConflicts && !changePlan.hasErrors),
      blocked: Boolean(changePlan && (changePlan.hasConflicts || changePlan.hasErrors)),
    },
    {
      label: '9. Approve changes',
      done: changePlan?.lifecycleState === 'APPROVED',
      blocked: changePlan?.lifecycleState === 'CANCELLED',
    },
    {
      label: '10. Push approved changes',
      done: Boolean(commitResult?.ok),
      blocked: Boolean(commitResult && !commitResult.ok),
    },
    {
      label: '11. Commit result',
      done: Boolean(commitResult?.ok),
      blocked: Boolean(commitResult && !commitResult.ok),
    },
  ];

  const validationLabel =
    parseResult === null
      ? 'Awaiting Package'
      : parseResult.ok
        ? 'Valid CBP Package'
        : 'Validation Failed';

  const planStateLabel =
    changePlan === null
      ? 'Not Prepared'
      : changePlan.lifecycleState === 'APPROVED'
        ? 'Approved'
        : changePlan.lifecycleState === 'CANCELLED'
          ? 'Cancelled'
          : changePlan.hasConflicts || changePlan.hasErrors
            ? 'Blocked'
            : 'Ready';

  const navBadges: Partial<Record<DashboardTab, string>> = {
    preview: changePlan ? String(changePlan.operations.length) : undefined,
    activity: activityLog.length > 0 ? String(activityLog.length) : undefined,
  };

  return (
    <div className="dashboard-layout">
      <Navigation
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        mobileOpen={mobileNavOpen}
        onToggleMobile={() => setMobileNavOpen((prev) => !prev)}
        badges={navBadges}
      />

      <main className="dashboard-main">
        <header className="app-header">
          <div className="brand-group">
            <span className="eyebrow">
              {PROTOCOL_NAME} ({PROTOCOL_CODE}) · v{PROTOCOL_VERSION}
            </span>
            <h1 className="app-title">{APP_NAME}</h1>
            <p className="app-subtitle">
              Explicit paste, local validation, safe change preview, and
              approved GitHub commits across desktop and Android.
            </p>
          </div>

          <div className="phase-badges">
            <span className="badge badge--phase">
              Phase {CURRENT_PHASE.number}/{CURRENT_PHASE.total}
            </span>
            <span className="badge badge--version">App v{APP_VERSION}</span>
          </div>
        </header>

        {activeTab === 'overview' ? (
          <>
            <div className="overview-grid">
              <div className="stat-card">
                <span className="stat-label">Package Validation</span>
                <span className="stat-value">{validationLabel}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Change Plan</span>
                <span className="stat-value">{planStateLabel}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">GitHub Status</span>
                <span className="stat-value">
                  {getGitHubStateLabel(uiGitHubState)}
                </span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Publish Request</span>
                <span className="stat-value">
                  {parseResult?.ok
                    ? parseResult.package.publish
                      ? 'Requested (Deferred)'
                      : 'Not Requested'
                    : '—'}
                </span>
              </div>
            </div>

            <div className="notice-banner" role="status">
              <div>
                <strong>Publish Policy (Phase {CURRENT_PHASE.number}):</strong>{' '}
                If a package sets <code>PUBLISH: true</code>, the Bridge records
                and displays the request for Phase 7. It never deploys
                automatically and never bypasses your explicit change approval.
              </div>
            </div>

            <Placeholder
              title="11-Step Bridge Workflow"
              subtitle="Live status for every step from clipboard paste to commit result"
              statusLabel="Interactive"
              statusTone="setup"
            >
              <ul className="workflow-list">
                {workflowSteps.map((step) => (
                  <li
                    key={step.label}
                    className={
                      step.blocked
                        ? 'workflow-step workflow-step--blocked'
                        : step.done
                          ? 'workflow-step workflow-step--done'
                          : 'workflow-step'
                    }
                  >
                    <span>{step.label}</span>
                    <strong>
                      {step.blocked ? 'Issue' : step.done ? 'Done' : 'Pending'}
                    </strong>
                  </li>
                ))}
              </ul>
              <div className="action-group">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => setActiveTab('input')}
                >
                  Open Package Input
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setActiveTab('github')}
                >
                  Check GitHub Connection
                </button>
              </div>
            </Placeholder>
          </>
        ) : null}

        {activeTab === 'input' ? (
          <Placeholder
            title="Package Input"
            subtitle="Explicitly paste a marked CBP v1.0 package — ordinary text is rejected"
            statusLabel={validationLabel}
            statusTone={parseResult === null ? 'setup' : 'neutral'}
          >
            <div className="action-group">
              <button
                type="button"
                className="btn"
                onClick={() => void handlePasteFromClipboard()}
              >
                Paste from Clipboard
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void handleParse()}
                disabled={isPreparing}
              >
                {isPreparing ? 'Parsing...' : 'Parse Package'}
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={handleClear}
                disabled={rawInput.length === 0 && parseResult === null}
              >
                Clear
              </button>
            </div>

            {clipboardNotice ? (
              <div className="helper-text" role="status">
                {clipboardNotice}
              </div>
            ) : null}

            <textarea
              className="paste-area"
              aria-label="Code Bridge Package input"
              placeholder={PASTE_PLACEHOLDER}
              value={rawInput}
              onChange={(event) => setRawInput(event.target.value)}
              spellCheck={false}
            />

            {parseResult && !parseResult.ok ? (
              <div className="alert-box alert-box--error" role="alert">
                <strong>
                  Validation failed ({parseResult.errors.length}{' '}
                  {parseResult.errors.length === 1 ? 'issue' : 'issues'}):
                </strong>
                <ul className="error-list">
                  {parseResult.errors.map((error, index) => (
                    <li key={`${error.code}-${index}`}>
                      {formatCbpError(error)}
                    </li>
                  ))}
                </ul>
                <span>{getErrorRecoveryGuidance('INVALID_PACKAGE')}</span>
              </div>
            ) : null}

            {parseResult && parseResult.ok ? (
              <div className="card">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">Package Details Preview</h3>
                    <p className="card-subtitle">
                      {formatBytes(parseResult.package.totalBytes)} ·{' '}
                      {parseResult.package.files.length}{' '}
                      {parseResult.package.files.length === 1 ? 'file' : 'files'}
                    </p>
                  </div>
                  <span
                    className={
                      parseResult.package.publish
                        ? 'status-pill status-pill--warning'
                        : 'status-pill'
                    }
                  >
                    {parseResult.package.publish
                      ? 'Publish Requested (Deferred)'
                      : 'Publish: No'}
                  </span>
                </div>

                <div>
                  <div className="status-row">
                    <span className="status-label">Project Name</span>
                    <span className="status-value">
                      {parseResult.package.projectName}
                    </span>
                  </div>
                  <div className="status-row">
                    <span className="status-label">Bundle ID</span>
                    <span className="status-value mono">
                      {parseResult.package.bundleId}
                    </span>
                  </div>
                  <div className="status-row">
                    <span className="status-label">Repository</span>
                    <span className="status-value mono">
                      {parseResult.package.repository}
                    </span>
                  </div>
                  <div className="status-row">
                    <span className="status-label">Branch</span>
                    <span className="status-value mono">
                      {parseResult.package.branch}
                    </span>
                  </div>
                </div>

                <ul className="file-list">
                  {parseResult.package.files.map((file) => (
                    <li key={file.path} className="file-item">
                      <div className="file-item-top">
                        <span className="mono">{file.path}</span>
                        <span className={`op-badge op-badge--${file.operation}`}>
                          {file.operation}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="action-group">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => setActiveTab('preview')}
                  >
                    Go to Change Preview
                  </button>
                </div>
              </div>
            ) : null}
          </Placeholder>
        ) : null}

        {activeTab === 'preview' ? (
          <Placeholder
            title="Change Preview"
            subtitle="Inspect every file operation, hash, conflict, and warning before approving"
            statusLabel={planStateLabel}
            statusTone={changePlan?.lifecycleState === 'APPROVED' ? 'neutral' : 'setup'}
          >
            {!changePlan ? (
              <div className="alert-box alert-box--warning">
                <span>
                  No change plan prepared yet. Paste and parse a valid CBP
                  package first.
                </span>
              </div>
            ) : (
              <>
                <div className="lifecycle-strip">
                  <div className="lifecycle-node lifecycle-node--done">
                    <span className="lifecycle-node-label">Parsed</span>
                    <strong>Yes</strong>
                  </div>
                  <div className="lifecycle-node lifecycle-node--done">
                    <span className="lifecycle-node-label">Validated</span>
                    <strong>Yes</strong>
                  </div>
                  <div
                    className={
                      changePlan.hasConflicts || changePlan.hasErrors
                        ? 'lifecycle-node lifecycle-node--blocked'
                        : 'lifecycle-node lifecycle-node--done'
                    }
                  >
                    <span className="lifecycle-node-label">Prepared</span>
                    <strong>{changePlan.operations.length} ops</strong>
                  </div>
                  <div
                    className={
                      changePlan.lifecycleState === 'APPROVED'
                        ? 'lifecycle-node lifecycle-node--done'
                        : 'lifecycle-node'
                    }
                  >
                    <span className="lifecycle-node-label">Approved</span>
                    <strong>{changePlan.lifecycleState}</strong>
                  </div>
                  <div
                    className={
                      commitResult?.ok
                        ? 'lifecycle-node lifecycle-node--done'
                        : 'lifecycle-node'
                    }
                  >
                    <span className="lifecycle-node-label">Applied</span>
                    <strong>{commitResult?.ok ? 'Committed' : 'None (0)'}</strong>
                  </div>
                </div>

                {changePlan.publishRequested ? (
                  <div className="alert-box alert-box--warning">
                    <strong>Publish requested (preserved for Phase 7).</strong>
                    <span>
                      Approval is still required before pushing. No deployment
                      will occur in Phase {CURRENT_PHASE.number}.
                    </span>
                  </div>
                ) : null}

                <ul className="file-list">
                  {changePlan.operations.map((op) => (
                    <li
                      key={`${op.path}-${op.operation}`}
                      className={
                        op.status === 'READY'
                          ? 'file-item'
                          : 'file-item file-item--conflict'
                      }
                    >
                      <div className="file-item-top">
                        <span className="mono">{op.path}</span>
                        <span className="file-item-meta">
                          <span>{op.exists ? 'Exists' : 'New'}</span>
                          <span
                            className={
                              op.status === 'READY'
                                ? 'status-pill status-pill--valid'
                                : 'status-pill status-pill--error'
                            }
                          >
                            {op.status}
                          </span>
                          <span className={`op-badge op-badge--${op.operation}`}>
                            {op.operation}
                          </span>
                        </span>
                      </div>
                      <span className="helper-text">{op.expectedResult}</span>
                      <div className="hash-meta">
                        <span>prev sha256: {formatShortHash(op.previousHash)}</span>
                        <span>new sha256: {formatShortHash(op.newHash)}</span>
                      </div>
                      {op.conflict ? (
                        <div className="conflict-text">
                          Conflict ({op.conflict.code}): {op.conflict.message}
                        </div>
                      ) : null}
                      {op.warnings.map((w) => (
                        <div key={w} className="warning-text">
                          Warning: {w}
                        </div>
                      ))}
                    </li>
                  ))}
                </ul>

                <div className="action-group">
                  <button
                    type="button"
                    className="btn btn--approve"
                    onClick={handleApprovePlan}
                    disabled={
                      !changePlan.canApprove ||
                      changePlan.lifecycleState !== 'PREPARED'
                    }
                  >
                    Approve Changes
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={handleCancelPreview}
                    disabled={changePlan.lifecycleState === 'CANCELLED'}
                  >
                    Cancel Preview
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => setActiveTab('repos')}
                  >
                    Select Repo &amp; Push
                  </button>
                </div>
              </>
            )}
          </Placeholder>
        ) : null}

        {activeTab === 'github' ? (
          <Placeholder
            title="GitHub Connection"
            subtitle="Server-proxied GitHub App authorization (zero frontend secrets)"
            statusLabel={getGitHubStateLabel(uiGitHubState)}
            statusTone={authStatus.connected ? 'neutral' : 'setup'}
          >
            {authStatus.state === 'configuration_required' ? (
              <div className="alert-box alert-box--warning" role="status">
                <strong>Configuration required</strong>
                <span>
                  {authStatus.message ??
                    'Configure server-side GitHub App environment variables (see docs/GITHUB_SETUP.md) to enable live repository connections.'}
                </span>
              </div>
            ) : null}

            {githubError ? (
              <div className="alert-box alert-box--error" role="alert">
                {githubError}
              </div>
            ) : null}

            <div className="action-group">
              {!authStatus.connected ? (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void handleConnectGitHub()}
                >
                  Connect GitHub
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => void handleDisconnectGitHub()}
                >
                  Disconnect GitHub
                </button>
              )}
            </div>

            {commitResult ? (
              <div className="card">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">Latest Commit Result</h3>
                    <p className="card-subtitle">
                      {commitResult.repository} @ {commitResult.branch}
                    </p>
                  </div>
                  <span
                    className={
                      commitResult.ok
                        ? 'status-pill status-pill--valid'
                        : 'status-pill status-pill--error'
                    }
                  >
                    {commitResult.ok ? 'Push successful' : 'Push failed'}
                  </span>
                </div>
                {commitResult.commitUrl ? (
                  <a
                    className="commit-link"
                    href={commitResult.commitUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {commitResult.commitUrl}
                  </a>
                ) : null}
                {commitResult.errorMessage ? (
                  <div className="alert-box alert-box--error">
                    {commitResult.errorMessage}
                  </div>
                ) : null}
                {commitResult.fileResults.length > 0 ? (
                  <ul className="file-list">
                    {commitResult.fileResults.map((res) => (
                      <li key={`${res.path}-${res.operation}`} className="file-item">
                        <div className="file-item-top">
                          <span className="mono">{res.path}</span>
                          <span className="status-pill">{res.status}</span>
                        </div>
                        <span className="helper-text">{res.message}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </Placeholder>
        ) : null}

        {activeTab === 'repos' ? (
          <Placeholder
            title="Repository Management"
            subtitle="Search, select, and confirm target repository and branch"
            statusLabel={
              selectedRepoName ? 'Repository selected' : 'No repository selected'
            }
          >
            {!authStatus.connected ? (
              <div className="alert-box alert-box--warning">
                <span>
                  {getErrorRecoveryGuidance('MISSING_GITHUB_CONNECTION')}
                </span>
              </div>
            ) : (
              <>
                <div className="form-field">
                  <label className="form-label" htmlFor="repo-search">
                    Search Authorized Repositories
                  </label>
                  <input
                    id="repo-search"
                    type="text"
                    className="form-input"
                    placeholder="owner/repository"
                    value={repoSearch}
                    onChange={(e) => setRepoSearch(e.target.value)}
                  />
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="repo-select">
                    Authorized Repository
                  </label>
                  <select
                    id="repo-select"
                    className="form-select"
                    value={selectedRepoName}
                    onChange={(e) => void handleSelectRepository(e.target.value)}
                  >
                    <option value="">Select repository...</option>
                    {filteredRepositories.map((repo) => (
                      <option key={repo.id} value={repo.fullName}>
                        {repo.fullName} (default: {repo.defaultBranch})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedRepo ? (
                  <div className="form-field">
                    <label className="form-label" htmlFor="branch-select">
                      Target Branch (default sync: {DEFAULT_SYNC_BRANCH})
                    </label>
                    <select
                      id="branch-select"
                      className="form-select"
                      value={selectedBranch}
                      onChange={(e) => {
                        setSelectedBranch(e.target.value);
                        setConfirmTarget(false);
                      }}
                    >
                      {branches.length === 0 ? (
                        <option value={DEFAULT_SYNC_BRANCH}>
                          {DEFAULT_SYNC_BRANCH}
                        </option>
                      ) : (
                        branches.map((branch) => (
                          <option key={branch.name} value={branch.name}>
                            {branch.name}
                            {branch.isDefault ? ' (default)' : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                ) : null}

                {repoMismatch ? (
                  <div className="alert-box alert-box--error" role="alert">
                    Package targets <code>{changePlan?.repository}</code>, which
                    does not match your selected repository{' '}
                    <code>{selectedRepoName}</code>. Silent overrides are blocked.
                  </div>
                ) : null}

                {selectedRepo && changePlan?.lifecycleState === 'APPROVED' ? (
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={confirmTarget}
                      onChange={(e) => setConfirmTarget(e.target.checked)}
                    />
                    <span>
                      I confirm pushing {changePlan.operations.length} approved{' '}
                      {changePlan.operations.length === 1 ? 'change' : 'changes'}{' '}
                      to <strong>{selectedRepo.fullName}</strong> on branch{' '}
                      <strong>{selectedBranch}</strong>.
                    </span>
                  </label>
                ) : null}

                <div className="action-group">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => void handlePushChanges()}
                    disabled={!canPushToGitHub}
                  >
                    {isPushing ? 'Pushing...' : 'Push Changes'}
                  </button>
                </div>
              </>
            )}
          </Placeholder>
        ) : null}

        {activeTab === 'activity' ? (
          <Placeholder
            title="Activity History"
            subtitle="Session-only metadata log (no source code or secrets stored)"
            statusLabel="Session-Only"
          >
            {activityLog.length === 0 ? (
              <p className="helper-text">
                No activity recorded in this browser session yet. Parse a CBP
                package to begin tracking workflow events.
              </p>
            ) : (
              <ul className="activity-list">
                {activityLog.map((entry) => (
                  <li key={entry.id} className="activity-item">
                    <div className="file-item-top">
                      <strong>{entry.projectName}</strong>
                      <span className="status-pill">{entry.status}</span>
                    </div>
                    <div className="activity-meta">
                      <span className="mono">bundle: {entry.bundleId}</span>
                      <span className="mono">
                        {entry.repository} @ {entry.branch}
                      </span>
                      <span>{entry.fileCount} file(s)</span>
                      <span>
                        publish: {entry.publishRequested ? 'requested' : 'no'}
                      </span>
                      <span>{formatActivityTimestamp(entry.timestamp)}</span>
                    </div>
                    <span className="helper-text">{entry.summary}</span>
                    {entry.commitUrl ? (
                      <a
                        className="commit-link"
                        href={entry.commitUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {entry.commitUrl}
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Placeholder>
        ) : null}

        {activeTab === 'settings' ? (
          <Placeholder
            title="Settings & Security Summary"
            subtitle="Read-only runtime configuration and safety guarantees"
            statusLabel={`App v${APP_VERSION}`}
          >
            <div>
              <div className="status-row">
                <span className="status-label">Protocol Version</span>
                <span className="status-value mono">
                  {PROTOCOL_CODE} v{PROTOCOL_VERSION}
                </span>
              </div>
              <div className="status-row">
                <span className="status-label">Default Sync Branch</span>
                <span className="status-value mono">{DEFAULT_SYNC_BRANCH}</span>
              </div>
              <div className="status-row">
                <span className="status-label">History Storage</span>
                <span className="status-value">Session-only (in memory)</span>
              </div>
              <div className="status-row">
                <span className="status-label">Frontend Secrets</span>
                <span className="status-value">None stored</span>
              </div>
              <div className="status-row">
                <span className="status-label">Cloud Deployment</span>
                <span className="status-value">Deferred to Phase 7</span>
              </div>
            </div>
            <p className="helper-text">
              For GitHub App setup and backend environment variables, see{' '}
              <code>docs/GITHUB_SETUP.md</code> and <code>.env.example</code>.
            </p>
          </Placeholder>
        ) : null}

        <section className="card" aria-label="Planned Bridge Pipeline">
          <div className="card-header">
            <div>
              <h2 className="card-title">Architecture Pipeline</h2>
              <p className="card-subtitle">
                End-to-end flow across Phases 1–8
              </p>
            </div>
            <span className="status-pill">Blueprint</span>
          </div>
          <div className="pipeline-strip">
            {PIPELINE_STAGES.map((stage, index) => (
              <span
                key={stage}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                }}
              >
                <span
                  className={
                    stage === 'Build/Test' || stage === 'Deployment'
                      ? 'pipeline-step'
                      : 'pipeline-step pipeline-step--current'
                  }
                >
                  {stage}
                </span>
                {index < PIPELINE_STAGES.length - 1 ? (
                  <span className="pipeline-arrow" aria-hidden="true">
                    →
                  </span>
                ) : null}
              </span>
            ))}
          </div>
        </section>

        <footer className="app-footer">
          <span>
            {APP_NAME} · Phase {CURRENT_PHASE.number} ({CURRENT_PHASE.name})
          </span>
          <span>Explicit paste only · Session-only activity history</span>
        </footer>
      </main>
    </div>
  );
}
