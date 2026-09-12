import { useEffect, useState } from "react";
import type { FolderEntry, ScanReport } from "../types";
import { fmtBytes, getLastReport } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { DetailsModal } from "../components/DetailsModal";
import { folderColumns, pathContextMenu } from "../lib/columns";

type Tab = "green" | "ignored" | "planned";

export function SafeCleanup() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);
  const [tab, setTab] = useState<Tab>("green");
  const [detail, setDetail] = useState<FolderEntry | null>(null);

  const load = () => getLastReport().then(setReport);
  useEffect(() => {
    load();
  }, []);

  const folders = report?.folders ?? [];
  // Hard rule: only GREEN, existing paths, never ignored, never RED/YELLOW.
  const green = folders.filter(
    (f) => f.risk === "green" && !f.is_ignored && f.exists !== false,
  );
  const ignored = folders.filter((f) => f.is_ignored);
  const total = green.reduce((s, f) => s + f.size_bytes, 0);
  const cols = folderColumns(t, {
    hide: ["files", "folders", "confidence"],
  });

  const tabs = [
    { id: "green", label: t("cleanup.tabGreen"), count: green.length },
    { id: "ignored", label: t("cleanup.tabIgnored"), count: ignored.length },
    { id: "planned", label: t("cleanup.tabPlanned"), count: 0 },
  ];

  const rows = tab === "green" ? green : tab === "ignored" ? ignored : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("cleanup.title")}</h1>
          <div className="sub">
            {t("cleanup.statusLine")} · {fmtBytes(total)}
          </div>
        </div>
      </div>

      <TableShell
        tableId={
          tab === "green"
            ? "safe_cleanup_green"
            : tab === "ignored"
              ? "safe_cleanup_ignored"
              : "safe_cleanup_planned"
        }
        title={t("cleanup.candidates")}
        tabs={tabs}
        activeTab={tab}
        onTabChange={(id) => setTab(id as Tab)}
        columns={cols}
        rows={rows}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, cols, {
          placeholders: true,
          info: setDetail,
        })}
        onRowDblClick={setDetail}
        emptyText={
          tab === "planned" ? t("cleanup.planned") : t("cleanup.empty")
        }
        style={{ flex: 1 }}
        info={t("cleanup.protectedBanner")}
        headExtra={
          <button className="btn" disabled title={t("cleanup.actionDisabled")}>
            {t("cleanup.actionDisabled")}
          </button>
        }
      />
      <DetailsModal
        entry={detail}
        onClose={() => setDetail(null)}
        onChanged={load}
      />
    </>
  );
}
