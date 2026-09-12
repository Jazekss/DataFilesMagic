import { useEffect, useState } from "react";
import type { ScanReport } from "../types";
import { fmtBytes, getLastReport } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { DataTable } from "../components/DataTable";
import { folderColumns, pathContextMenu } from "../lib/columns";

export function SafeCleanup() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);

  useEffect(() => {
    getLastReport().then(setReport);
  }, []);

  // Hard rule: only GREEN, existing paths, never ignored, never RED/YELLOW.
  const rows = (report?.folders ?? []).filter(
    (f) => f.risk === "green" && !f.is_ignored && f.exists !== false,
  );
  const total = rows.reduce((s, f) => s + f.size_bytes, 0);
  const cols = folderColumns(t);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("cleanup.title")}</h1>
          <div className="sub">{t("cleanup.subtitle")}</div>
        </div>
      </div>

      <div className="cards" style={{ gridTemplateColumns: "1fr 2fr" }}>
        <div className="card">
          <div className="c-label">{t("cleanup.reclaimable")}</div>
          <div className="c-value green">{fmtBytes(total)}</div>
          <div className="c-sub">{t("cleanup.greenItems", { count: rows.length })}</div>
        </div>
        <div className="card" style={{ borderColor: "var(--risk-red)" }}>
          <div className="c-label" style={{ color: "var(--risk-red)" }}>
            {t("cleanup.protectedTitle")}
          </div>
          <div style={{ marginTop: 6, fontSize: 12.5, color: "var(--risk-red)", fontWeight: 600 }}>
            {t("cleanup.protectedBanner")}
          </div>
        </div>
      </div>

      <div className="banner warn">{t("cleanup.planned")}</div>

      <DataTable
        tableId="safe_cleanup_candidates"
        title={t("cleanup.candidates")}
        columns={cols}
        rows={rows}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, cols, { placeholders: true })}
        emptyText={t("cleanup.empty")}
        style={{ flex: 1 }}
        headExtra={
          <button className="btn" disabled title={t("cleanup.actionDisabled")}>
            {t("cleanup.actionDisabled")}
          </button>
        }
      />
    </>
  );
}
