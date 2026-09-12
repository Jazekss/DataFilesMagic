import { useCallback, useEffect, useState } from "react";
import type { FolderEntry, ScanReport } from "../types";
import { getLastReport, isStructuralFolder } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { DetailsModal } from "../components/DetailsModal";
import { folderColumns, pathContextMenu } from "../lib/columns";

type Tab = "unknown" | "appdata" | "gamedata" | "cache" | "ignored" | "empty";

export function UnknownFolders() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>("unknown");
  const [detail, setDetail] = useState<FolderEntry | null>(null);

  const load = useCallback(() => {
    getLastReport().then(setReport);
  }, []);

  useEffect(load, [load]);

  const cols = folderColumns(t);
  const folders = report?.folders ?? [];
  const live = folders.filter((f) => f.exists !== false);

  const byTab: Record<Tab, typeof folders> = {
    unknown: live.filter(
      (f) =>
        !f.is_ignored &&
        f.risk !== "red" &&
        !isStructuralFolder(f.path, report?.targets ?? []) &&
        (f.detected_type === "unknown" ||
          (!f.owner_app && f.confidence < 50)),
    ),
    appdata: live.filter((f) => f.detected_type === "app_data" && !f.is_ignored),
    gamedata: live.filter(
      (f) =>
        !f.is_ignored &&
        (f.detected_type.includes("game") || f.detected_type.includes("save")),
    ),
    cache: live.filter((f) => f.risk === "green" && !f.is_ignored),
    ignored: folders.filter((f) => f.is_ignored),
    empty: [],
  };

  const tabs = [
    { id: "unknown", label: t("unknown.tabUnknown"), count: byTab.unknown.length },
    { id: "appdata", label: t("unknown.tabAppData"), count: byTab.appdata.length },
    { id: "gamedata", label: t("unknown.tabGameData"), count: byTab.gamedata.length },
    { id: "cache", label: t("unknown.tabCache"), count: byTab.cache.length },
    { id: "ignored", label: t("unknown.tabIgnored"), count: byTab.ignored.length },
    {
      id: "empty",
      label: t("unknown.tabEmpty"),
      count: 0,
      disabled: true,
    },
  ];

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

      {notice && <div className="banner">{notice}</div>}

      <TableShell
        tableId={`unknown_${tab}`}
        tabs={tabs}
        activeTab={tab}
        onTabChange={(id) => setTab(id as Tab)}
        style={{ flex: 1 }}
        columns={cols}
        rows={byTab[tab]}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, cols, {
          labels: true,
          info: setDetail,
          onChanged: () => {
            setNotice(t("unknown.labelSaved"));
            load();
          },
        })}
        onRowDblClick={setDetail}
        emptyText={t("unknown.empty")}
        info={t("unknown.lookupNote")}
      />
      <DetailsModal
        entry={detail}
        onClose={() => setDetail(null)}
        onChanged={load}
      />
    </>
  );
}
