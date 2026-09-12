import { useCallback, useEffect, useState } from "react";
import type { ScanReport } from "../types";
import { getLastReport } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { DataTable } from "../components/DataTable";
import { folderColumns, pathContextMenu } from "../lib/columns";

export function UnknownFolders() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);
  const [notice, setNotice] = useState("");

  const load = useCallback(() => {
    getLastReport().then(setReport);
  }, []);

  useEffect(load, [load]);

  const cols = folderColumns(t);
  const rows = (report?.folders ?? []).filter(
    (f) =>
      f.risk !== "red" &&
      f.exists !== false &&
      (f.detected_type === "unknown" || (!f.owner_app && f.confidence < 50)),
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("unknown.title")}</h1>
          <div className="sub">{t("unknown.subtitle")}</div>
        </div>
        <button className="btn" disabled title={t("unknown.lookupNote")}>
          {t("unknown.lookupDisabled")}
        </button>
      </div>

      <div className="banner">{t("unknown.lookupNote")}</div>
      {notice && <div className="banner">{notice}</div>}

      <DataTable
        tableId="unknown_folders"
        title={t("unknown.title")}
        style={{ flex: 1 }}
        columns={cols}
        rows={rows}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, cols, {
          labels: true,
          onChanged: () => {
            setNotice(t("unknown.labelSaved"));
            load();
          },
        })}
        emptyText={t("unknown.empty")}
      />
    </>
  );
}
