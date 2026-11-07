import type { PageId } from "../types";
import { AuthorLinks, CoffeeButton } from "./AuthorLinks";
import pkg from "../../package.json";
import { useI18n } from "../lib/i18n";

const GITHUB_URL = "https://github.com/Jazekss";
export { GITHUB_URL };

const ICONS: Record<PageId, JSX.Element> = {
  dashboard: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <rect x="1" y="1" width="6" height="6" />
      <rect x="9" y="1" width="6" height="6" />
      <rect x="1" y="9" width="6" height="6" />
      <rect x="9" y="9" width="6" height="6" />
    </svg>
  ),
  scan: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <circle cx="7" cy="7" r="5" />
      <path d="M11 11l4 4" />
    </svg>
  ),
  apps: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <rect x="1" y="3" width="14" height="10" rx="1" />
      <path d="M1 7h14" />
    </svg>
  ),
  appdata: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <path d="M2 5l2-2h4l2 2h4v7H2z" />
    </svg>
  ),
  largefiles: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <path d="M4 14V9M8 14V5M12 14V2" />
    </svg>
  ),
  dirtree: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <path d="M3 2v9a2 2 0 0 0 2 2h8" />
      <path d="M3 5h4l1.2 1.2H15V12" />
    </svg>
  ),
  files: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <path d="M1.5 4.5V13h13V5.5H8L6.5 4H2z" />
      <path d="M1.5 7h13" />
    </svg>
  ),
  uninstall: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <path d="M2 4h12M6 4V2h4v2M3.5 4l.8 10h7.4l.8-10" />
      <path d="M6.5 7v4.5M9.5 7v4.5" />
    </svg>
  ),
  unknown: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <circle cx="8" cy="8" r="6" />
      <path d="M6.5 6.5a1.8 1.8 0 1 1 2.6 1.6c-.6.3-1.1.8-1.1 1.5" />
      <circle cx="8" cy="11.5" r="0.5" fill="currentColor" />
    </svg>
  ),
  cleanup: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <path d="M8 1.5l5.5 2.5v4c0 3.4-2.4 5.8-5.5 7-3.1-1.2-5.5-3.6-5.5-7v-4z" />
      <path d="M5.5 8l2 2 3.5-3.5" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
      <circle cx="8" cy="8" r="2.5" />
      <path d="M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6L13 13M13 3l-1.4 1.4M4.4 11.6L3 13" />
    </svg>
  ),
};

const ITEMS: { id: PageId; key: string }[] = [
  { id: "dashboard", key: "nav.dashboard" },
  { id: "scan", key: "nav.scan" },
  { id: "apps", key: "nav.apps" },
  { id: "uninstall", key: "nav.uninstall" },
  { id: "appdata", key: "nav.appdata" },
  { id: "largefiles", key: "nav.largeFiles" },
  { id: "dirtree", key: "nav.dirtree" },
  { id: "files", key: "nav.files" },
  { id: "unknown", key: "nav.unknown" },
  { id: "cleanup", key: "nav.cleanup" },
  { id: "settings", key: "nav.settings" },
];

export function Sidebar({
  page,
  onNavigate,
}: {
  page: PageId;
  onNavigate: (p: PageId) => void;
}) {
  const { t } = useI18n();
  return (
    <aside className="sidebar">
      <nav>
        {ITEMS.map((it) => (
          <div
            key={it.id}
            className={"nav-item" + (page === it.id ? " active" : "")}
            onClick={() => onNavigate(it.id)}
            data-testid={`nav-${it.id}`}
          >
            {ICONS[it.id]}
            <span>{t(it.key)}</span>
          </div>
        ))}
      </nav>
      <div className="sidebar-footer">
        <div className="sf-title">
          Data&amp;Files Magic <span className="muted">v{pkg.version}</span>
        </div>
        <div>{t("sidebar.footer.author")}</div>
        <div>
          <AuthorLinks />
        </div>
        <div className="sf-coffee">
          <CoffeeButton small />
        </div>
      </div>
    </aside>
  );
}
