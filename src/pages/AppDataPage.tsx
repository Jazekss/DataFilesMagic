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
import { DataTable } from "../components/DataTable";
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

  const fCols = folderColumns(t);
  const rows = (report?.folders ?? []).filter(
    (f) => f.path.toLowerCase().includes("appdata") && f.exists !== false,
  );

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

      <div className="banner">{t("appdata.note")}</div>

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

      <DataTable
        tableId="appdata_results"
        title={t("scan.results")}
        columns={fCols}
        rows={rows}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, fCols)}
        emptyText={t("appdata.empty")}
        style={{ flex: 1 }}
      />
    </>
  );
}
