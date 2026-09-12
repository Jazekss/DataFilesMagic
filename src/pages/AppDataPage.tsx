import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type { FolderEntry, ScanProgress, ScanReport } from "../types";
import {
  cancelScan,
  getAppDataRoots,
  getLastReport,
  isStructuralFolder,
  isTauri,
  startScan,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { DetailsModal } from "../components/DetailsModal";
import { folderColumns, pathContextMenu } from "../lib/columns";

export function AppDataPage() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [roots, setRoots] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [report, setReport] = useState<ScanReport | null>(null);
  const unlisten = useRef<(() => void) | null>(null);

  useEffect(() => {
    getAppDataRoots().then(setRoots);
    getLastReport().then(setReport);
    if (isTauri) {
      listen<ScanProgress>("scan-progress", (e) => {
        setProgress(e.payload);
        if (e.payload.done) {
          setRunning(false);
          getLastReport().then(setReport);
        }
      }).then((u) => {
        unlisten.current = u;
      });
    }
    return () => unlisten.current?.();
  }, []);

  const run = useCallback(async () => {
    setRunning(true);
    try {
      await startScan(roots);
      if (!isTauri) {
        setRunning(false);
        getLastReport().then(setReport);
      }
    } catch {
      setRunning(false);
    }
  }, [roots]);

  const fCols = folderColumns(t, {
    show: ["status"],
    hide: ["files", "folders", "confidence"],
  });
  const lCols = folderColumns(t, {
    show: ["status"],
    hide: ["files", "folders", "confidence"],
    leftover: true,
  });
  const [tab, setTab] = useState<
    "all" | "apps" | "games" | "cache" | "saves" | "unknown" | "leftover" | "ignored"
  >("all");
  const [subScope, setSubScope] = useState<"all" | "local" | "roaming" | "locallow">(
    "all",
  );
  const [detail, setDetail] = useState<FolderEntry | null>(null);
  const reload = () => getLastReport().then(setReport);

  // What it IS matters more than where it sits - tabs split by content.
  const all = (report?.folders ?? []).filter(
    (f) => f.path.toLowerCase().includes("appdata") && f.exists !== false,
  );
  const isGameish = (f: FolderEntry) =>
    f.detected_type.includes("game") ||
    f.detected_type.includes("save") ||
    f.detected_type.includes("renpy");
  const isCache = (f: FolderEntry) =>
    f.risk === "green" || f.detected_type.includes("cache");
  const isLeftover = (f: FolderEntry) =>
    !f.owner_app && !f.is_ignored && f.risk !== "red" && !isStructuralFolder(f.path);
  const byTabAll: Record<string, FolderEntry[]> = {
    all,
    apps: all.filter((f) => f.owner_app && !isGameish(f) && !f.is_ignored),
    games: all.filter((f) => isGameish(f) && !f.is_ignored),
    cache: all.filter((f) => isCache(f) && !isGameish(f) && !f.is_ignored),
    saves: all.filter((f) => f.detected_type.includes("save") && !f.is_ignored),
    unknown: all.filter(
      (f) => !f.owner_app && f.detected_type === "unknown" && !f.is_ignored,
    ),
    leftover: all.filter(isLeftover),
    ignored: all.filter((f) => f.is_ignored),
  };
  const scoped =
    subScope === "all"
      ? undefined
      : (f: FolderEntry) =>
          f.path.toLowerCase().includes(`\\appdata\\${subScope}\\`);
  const rowsFor = (k: keyof typeof byTabAll) =>
    scoped ? byTabAll[k].filter(scoped) : byTabAll[k];
  const tabs = (Object.keys(byTabAll) as (keyof typeof byTabAll)[]).map((id) => ({
    id,
    label: t(`appdata.tab.${id}`),
    countText: String(rowsFor(id).length),
  }));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("appdata.title")}</h1>
          <div className="sub">{t("appdata.subtitle")}</div>
        </div>
        <div className="row-actions">
          {running ? (
            <button className="btn danger" onClick={() => cancelScan()}>
              {t("scan.cancel")}
            </button>
          ) : (
            <button className="btn primary" onClick={run} disabled={roots.length === 0}>
              {t("appdata.scan")}
            </button>
          )}
        </div>
      </div>

      {running && (
        <div className="panel">
          <div className="panel-body">
            <div className="progress indeterminate">
              <div />
            </div>
            <div className="scan-current" style={{ marginTop: 6 }}>
              {progress?.current_path || ""}
            </div>
          </div>
        </div>
      )}

      <TableShell
        tableId={`appdata_${tab}`}
        tabs={tabs}
        activeTab={tab}
        onTabChange={(id) => setTab(id as typeof tab)}
        columns={tab === "leftover" ? lCols : fCols}
        rows={rowsFor(tab)}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, tab === "leftover" ? lCols : fCols, {
          labels: true,
          info: setDetail,
        })}
        onRowDblClick={setDetail}
        emptyText={t("appdata.empty")}
        info={
          <div className="filter-row">
            <label className="muted">{t("dash.scope")}</label>
            <select
              className="input"
              style={{ width: 110 }}
              value={subScope}
              onChange={(e) => setSubScope(e.target.value as typeof subScope)}
            >
              <option value="all">{t("appdata.scopeAll")}</option>
              <option value="local">Local</option>
              <option value="roaming">Roaming</option>
              <option value="locallow">LocalLow</option>
            </select>
            <span className="muted">{t("appdata.note")}</span>
          </div>
        }
        style={{ flex: 1 }}
      />
      <DetailsModal
        entry={detail}
        onClose={() => setDetail(null)}
        onChanged={reload}
      />
    </>
  );
}
