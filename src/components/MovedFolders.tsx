import { useMemo, useState } from "react";
import { fmtBytes, fmtDate, forgetMovedItem, openPath, type MovedItem } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { requestRestore } from "./FolderActions";

/* Small inline icons (16x16, currentColor). */
const FolderIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
    <path d="M1.5 4.5v8h13v-7h-6.5l-1.5-1.5h-5z" strokeLinejoin="round" />
  </svg>
);
const RestoreIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <path d="M3 3v4h4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M3.4 7A5 5 0 1 1 4.5 11.5" strokeLinecap="round" />
  </svg>
);
const ListIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <path d="M5 4h9M5 8h9M5 12h9M2 4h.5M2 8h.5M2 12h.5" strokeLinecap="round" />
  </svg>
);
const ForgetIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
  </svg>
);

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const parentOf = (p: string) => p.replace(/[\\/][^\\/]+[\\/]?$/, "");

/**
 * Category of a moved folder from its original path:
 * "AppData\Local", "AppData\Roaming", "Documents", "ProgramData"...
 * Other users' folders get the user name in front.
 */
export function movedCategory(original: string): { key: string; user: string | null } {
  const parts = original.split(/[\\/]/).filter(Boolean);
  const low = parts.map((x) => x.toLowerCase());
  const u = low.indexOf("users");
  if (u >= 0 && parts.length > u + 2) {
    const user = parts[u + 1];
    const rest = parts.slice(u + 2);
    const key =
      low[u + 2] === "appdata" && rest.length > 2 ? `AppData\\${rest[1]}` : rest[0];
    return { key, user };
  }
  // C:\ProgramData\X -> "ProgramData"; D:\Games\X -> "Games"
  return { key: parts.length > 2 ? parts[1] : parts[0] ?? "?", user: null };
}

interface Group {
  id: string;
  label: string;
  items: MovedItem[];
  size: number;
  broken: number;
  /** Folder on the target drive holding this group's items. */
  targetDir: string;
}

function groupItems(moved: MovedItem[]): Group[] {
  const users = new Set(moved.map((m) => movedCategory(m.original).user).filter(Boolean));
  const map = new Map<string, Group>();
  for (const m of moved) {
    const c = movedCategory(m.original);
    const label = users.size > 1 && c.user ? `${c.user} · ${c.key}` : c.key;
    const id = label.toLowerCase();
    let g = map.get(id);
    if (!g) {
      g = { id, label, items: [], size: 0, broken: 0, targetDir: parentOf(m.target) };
      map.set(id, g);
    }
    g.items.push(m);
    g.size += m.size_bytes;
    if (!m.ok || m.leftover) g.broken++;
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** Settings > Move to other drive: moved folders as categories + full list modal. */
export function MovedFolders({
  moved,
  onChanged,
  view,
  setView,
}: {
  moved: MovedItem[];
  onChanged: () => void;
  /** Open modal: group id, "all", or null. */
  view: string | null;
  setView: (v: string | null) => void;
}) {
  const { t } = useI18n();
  const groups = useMemo(() => groupItems(moved), [moved]);

  if (moved.length === 0) return <span className="muted">{t("mv.nothingMoved")}</span>;

  return (
    <>
      <div className="moved-groups">
        {groups.map((g) => (
          <div className="moved-group" key={g.id}>
            <div className="mg-main">
              <b>{g.label}</b>
              <span className="muted">
                {t("mv.groupSummary", { n: g.items.length, size: fmtBytes(g.size) })}
              </span>
              {g.broken > 0 && <span className="bad">{t("mv.groupBroken", { n: g.broken })}</span>}
            </div>
            <button className="icon-btn" title={t("mv.openTarget")} onClick={() => openPath(g.targetDir)}>
              <FolderIcon />
            </button>
            <button className="icon-btn" title={t("mv.viewGroup")} onClick={() => setView(g.id)}>
              <ListIcon />
            </button>
          </div>
        ))}
      </div>
      {view && (
        <MovedModal
          groups={groups}
          initial={view}
          onClose={() => setView(null)}
          onChanged={onChanged}
        />
      )}
    </>
  );
}

function MovedModal({
  groups,
  initial,
  onClose,
  onChanged,
}: {
  groups: Group[];
  initial: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState(initial);
  const rows = (tab === "all" ? groups.flatMap((g) => g.items) : groups.find((g) => g.id === tab)?.items ?? [])
    .slice()
    .sort((a, b) => b.size_bytes - a.size_bytes);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal moved-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          {t("mv.movedList")}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="moved-tabs">
          <button className={"btn" + (tab === "all" ? " primary" : "")} onClick={() => setTab("all")}>
            {t("mv.all")} ({groups.reduce((n, g) => n + g.items.length, 0)})
          </button>
          {groups.map((g) => (
            <button
              key={g.id}
              className={"btn" + (tab === g.id ? " primary" : "")}
              onClick={() => setTab(g.id)}
            >
              {g.label} ({g.items.length})
            </button>
          ))}
        </div>
        <div className="modal-body">
          <table className="dtable moved-table">
            <thead>
              <tr>
                <th>{t("mv.colName")}</th>
                <th>{t("mv.colProgram")}</th>
                <th style={{ textAlign: "right" }}>{t("mv.size")}</th>
                <th>{t("mv.colMoved")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.original} title={`${m.original}\n⇢ ${m.target}`}>
                  <td>
                    <div>{baseName(m.original)}</div>
                    <div className="muted small">{m.original}</div>
                    {!m.ok && <div className="bad small">{t("mv.broken")}</div>}
                    {m.leftover && (
                      <div className="bad small">{t("mv.leftover", { path: m.leftover })}</div>
                    )}
                  </td>
                  <td className={m.owner ? "" : "muted"}>{m.owner || t("status.unknown")}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{fmtBytes(m.size_bytes)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(m.moved_at)}</td>
                  <td>
                    <span className="mg-actions">
                      <button className="icon-btn" title={t("mv.openTarget")} onClick={() => openPath(m.target)}>
                        <FolderIcon />
                      </button>
                      {m.ok ? (
                        <button
                          className="icon-btn"
                          title={t("fa.restore")}
                          onClick={() =>
                            requestRestore(
                              {
                                path: m.original,
                                name: baseName(m.original),
                                owner_app: m.owner || null,
                                is_link: true,
                              },
                              onChanged,
                            )
                          }
                        >
                          <RestoreIcon />
                        </button>
                      ) : (
                        <button
                          className="icon-btn"
                          title={t("mv.forget")}
                          onClick={() => forgetMovedItem(m.original).then(onChanged)}
                        >
                          <ForgetIcon />
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    {t("mv.nothingMoved")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
