import { useEffect, useState } from "react";
import type { ScanReport } from "../types";
import { getLastReport } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { fileColumns, fileContextMenu } from "../lib/columns";

export function LargeFiles() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);

  useEffect(() => {
    getLastReport().then(setReport);
  }, []);

  const cols = fileColumns(t);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("largeFiles.title")}</h1>
          <div className="sub">{t("largeFiles.subtitle")}</div>
        </div>
      </div>
      <TableShell
        tableId="large_files"
        title={t("largeFiles.title")}
        style={{ flex: 1 }}
        columns={cols}
        rows={report?.files ?? []}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={fileContextMenu(t, cols)}
        emptyText={t("largeFiles.empty")}
      />
    </>
  );
}
