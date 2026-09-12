import { useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import type { DashboardData, PageId } from "../types";
import { exportReport, fmtBytes, fmtDate, getDashboard, isTauri } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { DataTable } from "../components/DataTable";
import { RiskBadge } from "../components/RiskBadge";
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

  const fCols = folderColumns(t);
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
          <div className="c-value" style={{ fontSize: 14 }}>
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

      <div className="panel">
        <div className="panel-head">{t("dashboard.drives")}</div>
        <div className="table-wrap">
          <table className="dtable">
            <colgroup>
              <col style={{ width: 80 }} />
              <col style={{ width: 80 }} />
              <col style={{ width: 100 }} />
              <col style={{ width: 100 }} />
              <col style={{ width: 100 }} />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th>{t("table.drive")}</th>
                <th>{t("table.type")}</th>
                <th className="num">{t("table.total")}</th>
                <th className="num">{t("table.used")}</th>
                <th className="num">{t("table.free")}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {(data?.drives ?? []).map((d) => {
                const pct = d.total_bytes
                  ? (d.used_bytes / d.total_bytes) * 100
                  : 0;
                return (
                  <tr key={d.mount}>
                    <td>{d.name}</td>
                    <td className="muted">{d.file_system}</td>
                    <td className="num mono-cell">{fmtBytes(d.total_bytes)}</td>
                    <td className="num mono-cell">{fmtBytes(d.used_bytes)}</td>
                    <td className="num mono-cell">{fmtBytes(d.free_bytes)}</td>
                    <td>
                      <div className="progress">
                        <div style={{ width: `${pct}%` }} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {!data?.last_scan_id && (
        <div className="banner">{t("dashboard.noScan")}</div>
      )}

      <DataTable
        tableId="dashboard_largest_folders"
        title={t("dashboard.largestFolders")}
        columns={fCols}
        rows={data?.top_folders ?? []}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, fCols)}
        style={{ flex: 1 }}
      />

      <div className="split">
        <DataTable
          tableId="dashboard_largest_files"
          title={t("dashboard.largestFiles")}
          columns={fileCols}
          rows={data?.top_files ?? []}
          rowKey={(r) => r.path}
          tooltips={settings.tooltips}
          contextMenu={fileContextMenu(t, fileCols)}
          maxHeight={260}
          emptyText={t("largeFiles.empty")}
        />
        <div className="panel">
          <div className="panel-head">{t("dashboard.protectedAreas")}</div>
          <div className="table-wrap" style={{ maxHeight: 260 }}>
            <table className="dtable">
              <colgroup>
                <col style={{ width: 140 }} />
                <col />
                <col style={{ width: 90 }} />
              </colgroup>
              <thead>
                <tr>
                  <th>{t("table.name")}</th>
                  <th>{t("table.path")}</th>
                  <th>{t("table.risk")}</th>
                </tr>
              </thead>
              <tbody>
                {(data?.protected_areas ?? []).map((f) => (
                  <tr key={f.path}>
                    <td title={f.name}>{f.name}</td>
                    <td title={f.path}>
                      <span className="path">{f.path}</span>
                    </td>
                    <td>
                      <RiskBadge risk={f.risk} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
