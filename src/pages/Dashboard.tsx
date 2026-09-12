import { useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import type { DashboardData, PageId } from "../types";
import { exportReport, fmtBytes, fmtDate, getDashboard, isTauri } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import {
  fileColumns,
  fileContextMenu,
  folderColumns,
  pathContextMenu,
} from "../lib/columns";

export function Dashboard({ navigate }: { navigate: (p: PageId) => void }) {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [data, setData] = useState<DashboardData | null>(null);
  const [exportMsg, setExportMsg] = useState("");
  const [tab, setTab] = useState<"folders" | "files" | "protected">("folders");

  useEffect(() => {
    let live = true;
    getDashboard().then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, []);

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
  // Tab counts show "shown / total" when the list is truncated.
  const topOf = (shown: number, total: number | undefined) =>
    total && total > shown ? `${shown} / ${total.toLocaleString()}` : String(shown);
  const tabs = [
    {
      id: "folders",
      label: t("dashboard.largestFolders"),
      countText: topOf(
        data?.top_folders.length ?? 0,
        data?.total_folders,
      ),
    },
    {
      id: "files",
      label: t("dashboard.largestFiles"),
      countText: topOf(data?.top_files.length ?? 0, data?.total_files),
    },
    {
      id: "protected",
      label: t("dashboard.protectedAreas"),
      countText: String(data?.protected_areas.length ?? 0),
    },
  ];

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

      <div className="cards">
        <div className="card">
          <div className="c-label">{t("dashboard.safeToClean")}</div>
          <div className="c-value green">{fmtBytes(data?.green_bytes ?? 0)}</div>
          <div className="c-sub">
            {t("risk.green")} · {data?.green_count ?? 0}
          </div>
        </div>
        <div className="card">
          <div className="c-label">{t("dashboard.needsReview")}</div>
          <div className="c-value yellow">{fmtBytes(data?.yellow_bytes ?? 0)}</div>
          <div className="c-sub">
            {t("risk.yellow")} · {data?.yellow_count ?? 0}
          </div>
        </div>
        <div className="card">
          <div className="c-label">{t("dashboard.protected")}</div>
          <div className="c-value red">{fmtBytes(data?.red_bytes ?? 0)}</div>
          <div className="c-sub">
            {t("risk.red")} · {data?.red_count ?? 0}
          </div>
        </div>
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

      {exportMsg && <div className="banner">{exportMsg}</div>}

      {tab === "files" ? (
        <TableShell
          tableId="dashboard_files"
          tabs={tabs}
          activeTab={tab}
          onTabChange={(id) => setTab(id as typeof tab)}
          columns={fileCols}
          rows={data?.top_files ?? []}
          rowKey={(r) => r.path}
          tooltips={settings.tooltips}
          contextMenu={fileContextMenu(t, fileCols)}
          emptyText={t("dash.noScanView")}
          style={{ flex: 1 }}
        />
      ) : (
        <TableShell
          tableId={tab === "folders" ? "dashboard_folders" : "dashboard_protected"}
          tabs={tabs}
          activeTab={tab}
          onTabChange={(id) => setTab(id as typeof tab)}
          columns={tab === "folders" ? fCols : pCols}
          rows={
            tab === "folders"
              ? (data?.top_folders ?? [])
              : (data?.protected_areas ?? [])
          }
          rowKey={(r) => r.path}
          tooltips={settings.tooltips}
          contextMenu={pathContextMenu(t, tab === "folders" ? fCols : pCols)}
          emptyText={t("dash.noScanView")}
          style={{ flex: 1 }}
          info={tab === "protected" ? t("cleanup.protectedBanner") : undefined}
        />
      )}
    </>
  );
}
