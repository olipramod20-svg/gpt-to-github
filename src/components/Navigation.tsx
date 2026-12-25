import { APP_SHORT_NAME, APP_VERSION, CURRENT_PHASE } from '../lib/constants';

export type DashboardTab =
  | 'overview'
  | 'input'
  | 'preview'
  | 'github'
  | 'repos'
  | 'activity'
  | 'settings';

export interface NavItem {
  id: DashboardTab;
  label: string;
  shortLabel: string;
  badge?: string;
}

export interface NavigationProps {
  activeTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  mobileOpen: boolean;
  onToggleMobile: () => void;
  badges?: Partial<Record<DashboardTab, string>>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', shortLabel: 'Overview' },
  { id: 'input', label: 'Package Input', shortLabel: 'Input' },
  { id: 'preview', label: 'Change Preview', shortLabel: 'Preview' },
  { id: 'github', label: 'GitHub Connection', shortLabel: 'GitHub' },
  { id: 'repos', label: 'Repositories', shortLabel: 'Repos' },
  { id: 'activity', label: 'Activity History', shortLabel: 'Activity' },
  { id: 'settings', label: 'Settings', shortLabel: 'Settings' },
];

export function BrandMark() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="brand-mark"
    >
      <rect width="64" height="64" rx="14" fill="#0d1320" />
      <rect x="2" y="2" width="60" height="60" rx="12" stroke="#324461" strokeWidth="2.5" />
      <path
        d="M22 23L13 32L22 41"
        stroke="#60a5fa"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M42 23L51 32L42 41"
        stroke="#34d399"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M26 32H38" stroke="#e2e8f0" strokeWidth="4" strokeLinecap="round" />
      <circle cx="32" cy="32" r="3" fill="#60a5fa" />
    </svg>
  );
}

export function Navigation({
  activeTab,
  onSelectTab,
  mobileOpen,
  onToggleMobile,
  badges = {},
}: NavigationProps) {
  function handlePick(tab: DashboardTab) {
    onSelectTab(tab);
    if (mobileOpen) onToggleMobile();
  }

  return (
    <>
      <div className="mobile-topbar">
        <div className="mobile-brand">
          <BrandMark />
          <div>
            <div className="sidebar-brand-title">{APP_SHORT_NAME}</div>
            <div className="sidebar-brand-sub">
              Phase {CURRENT_PHASE.number}/{CURRENT_PHASE.total} · v{APP_VERSION}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn--ghost mobile-menu-btn"
          aria-expanded={mobileOpen}
          aria-label="Toggle navigation menu"
          onClick={onToggleMobile}
        >
          {mobileOpen ? 'Close' : 'Menu'}
        </button>
      </div>

      <nav className="mobile-tab-strip" aria-label="Quick mobile navigation">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={
              activeTab === item.id
                ? 'mobile-tab mobile-tab--active'
                : 'mobile-tab'
            }
            aria-current={activeTab === item.id ? 'page' : undefined}
            onClick={() => handlePick(item.id)}
          >
            {item.shortLabel}
          </button>
        ))}
      </nav>

      <aside
        className={mobileOpen ? 'sidebar sidebar--open' : 'sidebar'}
        aria-label="Primary dashboard navigation"
      >
        <div className="sidebar-brand">
          <BrandMark />
          <div>
            <div className="sidebar-brand-title">{APP_SHORT_NAME}</div>
            <div className="sidebar-brand-sub">
              Code-to-Cloud · v{APP_VERSION}
            </div>
          </div>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const badge = badges[item.id];
            return (
              <button
                key={item.id}
                type="button"
                className={
                  activeTab === item.id
                    ? 'nav-item nav-item--active'
                    : 'nav-item'
                }
                aria-current={activeTab === item.id ? 'page' : undefined}
                onClick={() => handlePick(item.id)}
              >
                <span>{item.label}</span>
                {badge ? <span className="nav-badge">{badge}</span> : null}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <span className="badge badge--phase">
            Phase {CURRENT_PHASE.number}/{CURRENT_PHASE.total}
          </span>
          <span className="helper-text">
            Session-only history · No frontend secrets
          </span>
        </div>
      </aside>
    </>
  );
}
