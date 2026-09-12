import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type { ScanProgress, ScanReport } from "../types";
import {
  cancelScan,
  getAppDataRoots,
  getLastReport,
  isTauri,
  startScan,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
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
  const [tab, setTab] = useState<"local" | "roaming" | "locallow">("local");
  const all = (report?.folders ?? []).filter(
    (f) => f.path.toLowerCase().includes("appdata") && f.exists !== false,
  );
  const sub = (key: string) =>
    all.filter((f) => f.parent_path.toLowerCase().replace(/[\\/]+$/, "").endsWith(`\\${key}`));
  const byTab: Record<string, typeof all> = {
    local: sub("local"),
    roaming: sub("roaming"),
    locallow: sub("locallow"),
  };
  const tabs = [
    { id: "local", label: "Local", count: byTab.local.length },
    { id: "roaming", label: "Roaming", count: byTab.roaming.length },
    { id: "locallow", label: "LocalLow", count: byTab.locallow.length },
  ];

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
        columns={fCols}
        rows={byTab[tab]}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, fCols)}
        emptyText={t("appdata.empty")}
        info={t("appdata.note")}
        style={{ flex: 1 }}
      />
    </>
  );
}
