import { useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import type { DashboardData, FolderEntry, PageId, ScanReport } from "../types";
import {
  exportReport,
  fmtBytes,
  fmtDate,
  getDashboard,
  getLastReport,
  getScanChanges,
  getSetting,
  listMovedItems,
  type MovedItem,
  type ScanChanges,
  isStructuralFolder,
  isTauri,
  setSetting,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";

import { TableShell } from "../components/TableShell";
import {
  entryStatus,
  fileColumns,
  fileContextMenu,
  folderColumns,
  pathContextMenu,
} from "../lib/columns";
import { Select } from "../components/Select";

const MB = 1024 * 1024;
const GB = 1024 * MB;
// 0 = "All" - the default, so a scan never looks empty just because
// folders are below a size threshold.
const SIZE_OPTIONS = [0].concat(
  [300, 500, 800].map((n) => n * MB),
  [1, 2, 3, 5].map((n) => n * GB),
);

/** Match a path against a scope id ("all", drive roots, well-known roots). */
function scopeMatches(path: string, scope: string): boolean {
  const lp = path.toLowerCase();
  switch (scope) {
    case "all":
      return true;
    case "appdata_local":
      return lp.includes("\\appdata\\local\\");
    case "appdata_roaming":
      return lp.includes("\\appdata\\roaming\\");
    case "appdata_locallow":
      return lp.includes("\\appdata\\locallow\\");
    case "appdata":
      return lp.includes("\\appdata\\");
    case "programfiles_x86":
      return lp.includes("\\program files (x86)\\");
    case "programfiles":
      return lp.includes("\\program files\\");
    case "programdata":
      return lp.includes("\\programdata\\");
    case "documents":
      return lp.includes("\\documents");
    case "downloads":
      return lp.includes("\\downloads");
    case "savedgames":
      return lp.includes("\\saved games");
    default:
      return lp.startsWith(scope.toLowerCase()); // drive root like "c:\"
  }
}

/** Overview categories, in display order. */
const CATS = ["apps", "games", "saves", "cache", "personal", "system", "unknown", "other"] as const;
type Cat = (typeof CATS)[number];

function categoryOf(f: FolderEntry): Cat {
  switch (entryStatus(f)) {
    case "active_app_data":
    case "portable_app":
      return "apps";
    case "active_game_data":
    case "portable_game":
      return "games";
    case "save_data":
      return "saves";
    case "cache":
      return "cache";
    case "user_data":
      return "personal";
    case "protected":
      return "system";
    case "unknown":
      return "unknown";
    default:
      return "other";
  }
}

/** Real folders only - containers repeat their children's bytes, links
 *  point at data that lives on another drive. */
const isLeaf = (f: FolderEntry) => !f.is_container && !f.is_link && f.exists !== false;

function signedBytes(n: number): string {
  if (n === 0) return "0 B";
  return (n > 0 ? "+" : "−") + fmtBytes(Math.abs(n));
}

export function Dashboard({ navigate }: { navigate: (p: PageId) => void }) {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [data, setData] = useState<DashboardData | null>(null);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [exportMsg, setExportMsg] = useState("");
  const [tab, setTab] = useState<"folders" | "files" | "protected">("folders");
  const [minSize, setMinSize] = useState(0);
  const [scope, setScopeState] = useState("all");
  const [showStructural, setShowStructural] = useState(false);
  const [hideMoved, setHideMoved] = useState(false);
  const [cat, setCat] = useState<Cat | null>(null);
  const [changes, setChanges] = useState<ScanChanges | null>(null);
  const [moved, setMoved] = useState<MovedItem[]>([]);

  const setLocalScope = (v: string) => {
    setScopeState(v);
    // Keep the drive-strip highlight in sync.
    window.dispatchEvent(new CustomEvent("dfm:scope", { detail: v }));
  };

  const saveFilters = (
    patch: Partial<{ ms: number; sc: string; tb: string; st: boolean; hm: boolean }>,
  ) => {
    setSetting(
      "dash.filters",
      JSON.stringify({
        ms: minSize,
        sc: scope,
        tb: tab,
        st: showStructural,
        hm: hideMoved,
        ...patch,
      }),
    );
  };

  useEffect(() => {
    let live = true;
    getDashboard().then((d) => live && setData(d));
    getLastReport().then((r) => live && setReport(r));
    getScanChanges()
      .then((c) => live && setChanges(c))
      .catch(() => {});
    listMovedItems()
      .then((m) => live && setMoved(m))
      .catch(() => {});
    getSetting("dash.filters").then((v) => {
      if (!live || !v) return;
      try {
        const f = JSON.parse(v);
        // The old default was 800 MB; treat it as "not a user choice" and
        // reset to 0 ("All") so existing installs stop looking empty.
        if (typeof f.ms === "number") setMinSize(f.ms === 800 * MB ? 0 : f.ms);
        if (f.sc) setLocalScope(f.sc);
        if (f.tb) setTab(f.tb);
        if (typeof f.st === "boolean") setShowStructural(f.st);
        if (typeof f.hm === "boolean") setHideMoved(f.hm);
      } catch { /* ignore */ }
    });
    // A drive click in the top strip stores the scope here.
    getSetting("dashScope").then((v) => {
      if (v) {
        setLocalScope(v);
        saveFilters({ sc: v });
        setSetting("dashScope", "");
      }
    });
    return () => {
      live = false;
    };
  }, []);

  // A drive click in the top strip narrows the scope while the page is open.
  useEffect(() => {
    const h = (e: Event) => {
      const v = (e as CustomEvent<string>).detail || "all";
      // Only update local state here - re-dispatching "dfm:scope" from
      // inside its own listener recursed until the stack overflowed.
      setScopeState(v);
      saveFilters({ sc: v });
    };
    window.addEventListener("dfm:scope", h);
    return () => window.removeEventListener("dfm:scope", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minSize, scope, tab, showStructural, hideMoved]);

  const doExport = async (format: "txt" | "json") => {
    const path = await save({
      defaultPath: `datafiles-magic-report.${format}`,
      filters:
        format === "txt"
          ? [{ name: "Text", extensions: ["txt"] }]
          : [{ name: "JSON", extensions: ["json"] }],
    });
    if (!path) return;
    try {
      await exportReport(format, path);
      setExportMsg(t("export.done") + ": " + path);
    } catch {
      setExportMsg(t("export.failed"));
    }
  };

  const fCols = folderColumns(t, {
    hide: ["type", "files", "folders", "confidence"],
  });
  const pCols = folderColumns(t, {
    hide: ["modified", "files", "folders", "owner", "confidence"],
  });
  const fileCols = fileColumns(t);
  const hasMissing =
    !!data &&
    (data.top_folders.some((f) => !f.exists) ||
      data.top_files.some((f) => !f.exists));
  const scanState = !data?.last_scan_id
    ? "none"
    : hasMissing
      ? "stale"
      : "done";
  // Largest-folders hides structural containers (AppData, Program Files,
  // drive roots...) - the children of those are what actually matter.
  const targets = report?.targets ?? [];
  // A picked category lists every matching folder of the report, not
  // only the 50 largest overall.
  const folderSource = cat
    ? (report?.folders ?? [])
        .filter((f) => isLeaf(f) && categoryOf(f) === cat)
        .sort((a, b) => b.size_bytes - a.size_bytes)
    : (data?.top_folders ?? []);
  const folderRows = folderSource.filter(
    (f) =>
      f.exists !== false &&
      (showStructural || !isStructuralFolder(f.path, targets)) &&
      !(hideMoved && f.is_link) &&
      f.size_bytes >= minSize &&
      scopeMatches(f.path, scope),
  );

  // Space by category, within the current scope.
  const leaves = (report?.folders ?? []).filter(
    (f) => isLeaf(f) && scopeMatches(f.path, scope),
  );
  const catTotals = CATS.map((c) => {
    const rows = leaves.filter((f) => categoryOf(f) === c);
    return { id: c, bytes: rows.reduce((s, f) => s + f.size_bytes, 0), count: rows.length };
  })
    .filter((c) => c.count > 0)
    .sort((a, b) => b.bytes - a.bytes);
  const scannedBytes = catTotals.reduce((s, c) => s + c.bytes, 0);
  const maxCat = Math.max(1, ...catTotals.map((c) => c.bytes));
  const pct = (b: number) => (scannedBytes ? Math.round((b / scannedBytes) * 100) : 0);

  const delta = changes?.previous_at ? changes.total_after - changes.total_before : null;
  const movedBytes = moved.reduce((s, m) => s + m.size_bytes, 0);
  const movedBroken = moved.filter((m) => !m.ok).length;
  const changeRows = (changes?.changes ?? [])
    .filter((c) => scopeMatches(c.path, scope))
    .slice(0, 12);
  const fileRows = (data?.top_files ?? []).filter(
    (f) =>
      f.exists !== false &&
      f.size_bytes >= Math.min(minSize, 100 * MB) &&
      scopeMatches(f.path, scope),
  );

  // Tab counts show the displayed row count only - totals go to the info line.
  const tabs = [
    {
      id: "folders",
      label: t("dashboard.largestFolders"),
      countText: String(folderRows.length),
    },
    {
      id: "files",
      label: t("dashboard.largestFiles"),
      countText: String(fileRows.length),
    },
    {
      id: "protected",
      label: t("dashboard.protectedAreas"),
      countText: String(data?.protected_areas.length ?? 0),
    },
  ];

  const driveScopes = (data?.drives ?? []).map((d) => ({
    id: d.mount,
    label: d.mount,
  }));

  // Per-drive overview: totals computed from the last report so the user
  // sees the breakdown without switching the top-strip drive.
  const driveRows = (data?.drives ?? [])
    .map((d) => {
      const prefix = d.mount.replace(/[\\/]+$/, "").toLowerCase() + "\\";
      const rows = (report?.folders ?? []).filter(
        (f) => f.path.toLowerCase().startsWith(prefix) && !f.is_container,
      );
      return {
        mount: d.mount,
        bytes: rows.reduce((s, f) => s + f.size_bytes, 0),
        count: rows.length,
      };
    })
    .filter((r) => r.count > 0);
  const fixedScopes = [
    "appdata",
    "appdata_local",
    "appdata_roaming",
    "appdata_locallow",
    "programfiles",
    "programfiles_x86",
    "programdata",
    "documents",
    "downloads",
    "savedgames",
  ].map((id) => ({ id, label: t(`scope.${id}`) }));

  // The dropdown always lists every scope - picking a drive in the top
  // strip narrows the data but must not hide the other options.
  const displayScopes = [...driveScopes, ...fixedScopes];

  // Filter row lives inside the compact table header (items + filters +
  // info + expand, one line).
  const filterRow = (
    <span className="filter-row">
      <label className="muted">{t("dash.sizeFrom")}</label>
      <Select
        className="input"
        style={{ width: 90 }}
        value={minSize}
        onChange={(raw) => {
          const v = Number(raw);
          setMinSize(v);
          saveFilters({ ms: v });
        }}
      >
        {SIZE_OPTIONS.map((v) => (
          <option key={v} value={v}>
            {v === 0 ? t("dash.sizeAll") : fmtBytes(v)}
          </option>
        ))}
      </Select>
      <label className="muted">{t("dash.scope")}</label>
      <Select
        className="input"
        style={{ width: 150 }}
        value={scope}
        onChange={(v) => {
          setLocalScope(v);
          saveFilters({ sc: v });
        }}
      >
        <option value="all">{t("scope.all")}</option>
        {displayScopes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </Select>
      <label className="check" style={{ gap: 4 }}>
        <input
          type="checkbox"
          checked={showStructural}
          onChange={(e) => {
            setShowStructural(e.target.checked);
            saveFilters({ st: e.target.checked });
          }}
        />
        {t("dash.showStructural")}
      </label>
      <label className="check" style={{ gap: 4 }} title={t("dash.hideMovedHint")}>
        <input
          type="checkbox"
          checked={hideMoved}
          onChange={(e) => {
            setHideMoved(e.target.checked);
            saveFilters({ hm: e.target.checked });
          }}
        />
        {t("dash.hideMoved")}
      </label>
      {cat && (
        <button className="btn" onClick={() => setCat(null)} title={t("common.clear")}>
          {t(`dash.cat.${cat}`)} ✕
        </button>
      )}
    </span>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("dashboard.title")}</h1>
          <div className="sub">{t("dashboard.subtitle")}</div>
        </div>
        <div className="row-actions">
          {isTauri && (
            <>
              <button className="btn" onClick={() => doExport("txt")}>
                {t("export.txt")}
              </button>
              <button className="btn" onClick={() => doExport("json")}>
                {t("export.json")}
              </button>
            </>
          )}
          <button className="btn primary" onClick={() => navigate("scan")}>
            {t("dashboard.runScan")}
          </button>
        </div>
      </div>

      <div className="cards dash-cards">
        <div className="card">
          <div className="c-label">{t("dash.scanned")}</div>
          <div className="c-value">{fmtBytes(scannedBytes)}</div>
          <div className="c-sub">
            {t("dash.scannedSub", {
              folders: (data?.total_folders ?? 0).toLocaleString(),
              files: (data?.total_files ?? 0).toLocaleString(),
            })}
          </div>
        </div>
        <div className="card">
          <div className="c-label">{t("dash.change")}</div>
          <div className="c-value">
            {delta == null ? (
              "-"
            ) : (
              <>
                <span className={"delta-mark " + (delta > 0 ? "up" : delta < 0 ? "down" : "")}>
                  {delta > 0 ? "▲" : delta < 0 ? "▼" : "•"}
                </span>{" "}
                {signedBytes(delta)}
              </>
            )}
          </div>
          <div className="c-sub">
            {changes?.previous_at
              ? t("dash.changeSince", { date: fmtDate(changes.previous_at) })
              : t("dash.changeNone")}
          </div>
        </div>
        <button className="card clickable" onClick={() => navigate("cleanup")}>
          <div className="c-label">{t("dashboard.safeToClean")}</div>
          <div className="c-value green">{fmtBytes(data?.green_bytes ?? 0)}</div>
          <div className="c-sub">
            {t("risk.green")} · {data?.green_count ?? 0}
          </div>
        </button>
        <button className="card clickable" onClick={() => navigate("unknown")}>
          <div className="c-label">{t("dashboard.needsReview")}</div>
          <div className="c-value yellow">{fmtBytes(data?.yellow_bytes ?? 0)}</div>
          <div className="c-sub">
            {t("risk.yellow")} · {data?.yellow_count ?? 0}
          </div>
        </button>
        <button className="card clickable" onClick={() => navigate("settings")}>
          <div className="c-label">{t("dash.moved")}</div>
          <div className="c-value">
            <span className="link-badge">⇢</span> {fmtBytes(movedBytes)}
          </div>
          <div className="c-sub">
            {t("dash.movedSub", { n: moved.length })}
            {movedBroken > 0 && (
              <span className="sev-red"> · {t("mv.groupBroken", { n: movedBroken })}</span>
            )}
          </div>
        </button>
        <div className="card">
          <div className="c-label">{t("dashboard.lastScan")}</div>
          <div className="c-value" style={{ fontSize: 13 }}>
            {data?.last_scan_at ? fmtDate(data.last_scan_at) : "-"}
          </div>
          <div className="c-sub">
            {scanState === "none"
              ? t("state.noScan")
              : scanState === "stale"
                ? t("state.stale")
                : t("state.done")}
          </div>
        </div>
      </div>

      {report && (
        <div className="dash-panels">
          <div className="dash-panel">
            <div className="dp-head">
              <span className="dp-title">{t("dash.byCategory")}</span>
              <span className="muted">{t("dash.byCategoryHint")}</span>
            </div>
            <div className="dp-body">
              {catTotals.map((c) => (
                <button
                  key={c.id}
                  className={"cat-row" + (cat === c.id ? " active" : "")}
                  title={t("dash.catTip", {
                    name: t(`dash.cat.${c.id}`),
                    size: fmtBytes(c.bytes),
                    n: c.count,
                    pct: pct(c.bytes),
                  })}
                  onClick={() => {
                    const next = cat === c.id ? null : c.id;
                    setCat(next);
                    if (next) {
                      setTab("folders");
                      saveFilters({ tb: "folders" });
                    }
                  }}
                >
                  <span className="cat-name">{t(`dash.cat.${c.id}`)}</span>
                  <span className="cat-bar">
                    <span style={{ width: `${Math.max(1.5, (c.bytes / maxCat) * 100)}%` }} />
                  </span>
                  <span className="cat-val mono">{fmtBytes(c.bytes)}</span>
                  <span className="cat-pct muted mono">{pct(c.bytes)}%</span>
                </button>
              ))}
            </div>
          </div>
          <div className="dash-panel">
            <div className="dp-head">
              <span className="dp-title">{t("dash.changes")}</span>
              {changes?.previous_at ? (
                <span className="muted">
                  {t("dash.changesSummary", {
                    nn: changes.new_count,
                    ns: fmtBytes(changes.new_bytes),
                    rn: changes.removed_count,
                    rs: fmtBytes(changes.removed_bytes),
                  })}
                </span>
              ) : null}
            </div>
            <div className="dp-body">
              {!changes?.previous_at ? (
                <div className="muted dp-empty">{t("dash.changeNone")}</div>
              ) : changeRows.length === 0 ? (
                <div className="muted dp-empty">{t("dash.noChanges")}</div>
              ) : (
                changeRows.map((c) => (
                  <div
                    key={c.path + c.kind}
                    className="chg-row"
                    title={`${c.path}\n${fmtBytes(c.before)} → ${fmtBytes(c.after)}`}
                  >
                    <span className={"delta-mark " + (c.after > c.before ? "up" : "down")}>
                      {c.after > c.before ? "▲" : "▼"}
                    </span>
                    <span className="chg-name">
                      {c.name}
                      {c.owner_app && <span className="muted"> · {c.owner_app}</span>}
                    </span>
                    <span className={"chg-kind k-" + c.kind}>{t(`dash.kind.${c.kind}`)}</span>
                    <span className="chg-val mono">{signedBytes(c.after - c.before)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {exportMsg && <div className="banner">{exportMsg}</div>}

      {/* Per-drive breakdown shown only in the "All drives" overview. */}
      {scope === "all" && driveRows.length > 1 && (
        <div className="drive-overview">
          <span className="muted">{t("dash.perDrive")}</span>
          {driveRows.map((d) => (
            <button
              key={d.mount}
              className={"drive-chip clickable" + (scope === d.mount ? " active" : "")}
              onClick={() => {
                setLocalScope(d.mount);
                saveFilters({ sc: d.mount });
              }}
            >
              <span className="dc-name">{d.mount}</span>
              <span className="muted mono">
                {fmtBytes(d.bytes)} · {d.count}
              </span>
            </button>
          ))}
        </div>
      )}

      {tab === "files" ? (
        <TableShell
          tableId="dashboard_files"
          tabs={tabs}
          activeTab={tab}
          onTabChange={(id) => {
            setTab(id as typeof tab);
            saveFilters({ tb: id });
          }}
          columns={fileCols}
          rows={fileRows}
          rowKey={(r) => r.path}
          tooltips={settings.tooltips}
          contextMenu={fileContextMenu(t, fileCols)}
          emptyText={t("dash.noScanView")}
          style={{ flex: 1 }}
          headExtra={filterRow}
        />
      ) : (
        <TableShell
          tableId={tab === "folders" ? "dashboard_folders" : "dashboard_protected"}
          tabs={tabs}
          activeTab={tab}
          onTabChange={(id) => {
            setTab(id as typeof tab);
            saveFilters({ tb: id });
          }}
          columns={tab === "folders" ? fCols : pCols}
          rows={
            tab === "folders"
              ? folderRows
              : (data?.protected_areas ?? [])
          }
          rowKey={(r) => r.path}
          tooltips={settings.tooltips}
          contextMenu={pathContextMenu(t, tab === "folders" ? fCols : pCols)}
          emptyText={t("dash.noScanView")}
          style={{ flex: 1 }}
          info={tab === "protected" ? t("cleanup.protectedBanner") : undefined}
          headExtra={tab === "protected" ? undefined : filterRow}
        />
      )}
    </>
  );
}
