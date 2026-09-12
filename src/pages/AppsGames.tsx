import { useCallback, useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { FolderEntry, InstalledApp, ScanReport } from "../types";
import {
  getLastReport,
  getSetting,
  isStructuralFolder,
  isTauri,
  listInstalledApps,
  listStoreApps,
  parentOf,
  setSetting,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { DetailsModal } from "../components/DetailsModal";
import {
  appColumns,
  appContextMenu,
  folderColumns,
  pathContextMenu,
} from "../lib/columns";

const PORTABLE_KEY = "portableRoots";
type Tab = "installed" | "windows" | "games" | "portable" | "leftovers";

function portableEntry(p: string): FolderEntry {
  const name = p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
  return {
    path: p,
    name,
    parent_path: parentOf(p),
    size_bytes: 0,
    file_count: 0,
    folder_count: 0,
    modified_at: 0,
    detected_type: "portable_root",
    risk: "green",
    owner_app: null,
    confidence: 100,
    is_ignored: false,
    note: null,
    exists: true,
    last_verified_at: 0,
  };
}

export function AppsGames() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [apps, setApps] = useState<InstalledApp[] | null>(null);
  const [storeApps, setStoreApps] = useState<InstalledApp[] | null>(null);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [portable, setPortable] = useState<string[]>([]);
  const [portableInput, setPortableInput] = useState("");
  const [tab, setTab] = useState<Tab>("installed");
  const [detail, setDetail] = useState<FolderEntry | InstalledApp | null>(null);

  useEffect(() => {
    listInstalledApps().then(setApps);
    listStoreApps().then(setStoreApps);
    getLastReport().then(setReport);
    getSetting(PORTABLE_KEY).then((v) => {
      try {
        const list = v ? (JSON.parse(v) as string[]) : [];
        setPortable(Array.isArray(list) ? list : []);
      } catch {
        setPortable([]);
      }
    });
  }, []);

  const savePortable = useCallback((list: string[]) => {
    setPortable(list);
    setSetting(PORTABLE_KEY, JSON.stringify(list));
  }, []);

  const addPortable = useCallback(
    (p: string) => {
      const v = p.trim();
      if (v && !portable.includes(v)) savePortable([...portable, v]);
      setPortableInput("");
    },
    [portable, savePortable],
  );

  const browsePortable = useCallback(async () => {
    if (!isTauri) return;
    const picked = await openDialog({ directory: true });
    if (typeof picked === "string") addPortable(picked);
  }, [addPortable]);

  const folders = report?.folders ?? [];
  // Games tab = game installations/profiles, never AppData save/cache
  // folders (those live under AppData -> Games).
  const gameRows = folders.filter(
    (f) =>
      f.exists !== false &&
      !f.is_ignored &&
      (f.detected_type.includes("game") || f.detected_type === "portable_app") &&
      !/appdata|programdata/i.test(f.path),
  );
  // Leftovers: ownerless lookalikes in AppData/ProgramData - never
  // structural containers, never owned app data.
  const leftoverRows = folders.filter(
    (f) =>
      f.exists !== false &&
      !f.owner_app &&
      !f.is_ignored &&
      f.risk !== "red" &&
      !isStructuralFolder(f.path, report?.targets ?? []) &&
      (["app_data", "unknown", "portable_app"].includes(f.detected_type) ||
        f.detected_type.includes("game") ||
        f.detected_type.includes("save")) &&
      /appdata|programdata/i.test(f.path),
  );
  // Portable roots: merge with real scan entries when already scanned.
  const byPath = new Map(folders.map((f) => [f.path.toLowerCase(), f]));
  const portableRows = portable.map(
    (p) => byPath.get(p.replace(/[\\/]+$/, "").toLowerCase()) ?? portableEntry(p),
  );

  const aCols = appColumns(t);
  const aStoreCols = appColumns(t, { showKind: true });
  const fCols = folderColumns(t, {
    hide: ["files", "folders", "confidence"],
  });
  const lCols = folderColumns(t, {
    hide: ["files", "folders", "confidence"],
    show: ["status"],
    leftover: true,
  });
  const appMenu = appContextMenu(t, aCols, { info: setDetail });
  const appStoreMenu = appContextMenu(t, aStoreCols, { info: setDetail });
  const reload = useCallback(() => getLastReport().then(setReport), []);
  const relatedFor = (name: string) =>
    folders.filter((f) => f.owner_app === name);

  const tabs = [
    { id: "installed", label: t("apps.installed"), count: apps?.length ?? 0 },
    { id: "windows", label: t("apps.store"), count: storeApps?.length ?? 0 },
    { id: "games", label: t("apps.games"), count: gameRows.length },
    { id: "portable", label: t("apps.portable"), count: portableRows.length },
    { id: "leftovers", label: t("apps.leftovers"), count: leftoverRows.length },
  ];

  const portableControls = (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", width: "100%" }}>
      <span>{t("apps.portableHint")}</span>
      <input
        className="input grow"
        style={{ maxWidth: 320 }}
        placeholder="X:\\Apps"
        value={portableInput}
        onChange={(e) => setPortableInput(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && addPortable(portableInput)}
      />
      <button className="btn" onClick={() => addPortable(portableInput)}>
        {t("scan.add")}
      </button>
      <button className="btn" onClick={browsePortable} disabled={!isTauri}>
        {t("scan.browse")}
      </button>
    </span>
  );

  const shellBase = {
    tabs,
    activeTab: tab,
    onTabChange: (id: string) => setTab(id as Tab),
    tooltips: settings.tooltips,
    style: { flex: 1 },
  };

  const summary = t("apps.summary", {
    installed: apps?.length ?? 0,
    store: storeApps?.length ?? 0,
    games: gameRows.length,
    portable: portableRows.length,
    leftovers: leftoverRows.length,
  });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("apps.title")}</h1>
          <div className="sub">
            {t("apps.subtitle")} · {summary}
          </div>
        </div>
      </div>

      {tab === "installed" && (
        <TableShell
          {...shellBase}
          tableId="apps_installed"
          columns={aCols}
          rows={apps ?? []}
          rowKey={(r) => r.name + (r.registry_key ?? "")}
          contextMenu={appMenu}
          onRowDblClick={setDetail}
          emptyText={apps === null ? t("apps.loading") : t("apps.empty")}
        />
      )}
      {tab === "windows" && (
        <TableShell
          {...shellBase}
          tableId="apps_windows"
          columns={aStoreCols}
          rows={storeApps ?? []}
          rowKey={(r) => r.name}
          contextMenu={appStoreMenu}
          onRowDblClick={setDetail}
          emptyText={storeApps === null ? t("apps.loading") : t("apps.empty")}
          info={t("apps.storeInfo")}
        />
      )}
      {tab === "games" && (
        <TableShell
          {...shellBase}
          tableId="apps_games"
          columns={fCols}
          rows={gameRows}
          rowKey={(r) => r.path}
          contextMenu={pathContextMenu(t, fCols, { info: setDetail })}
          onRowDblClick={setDetail}
          emptyText={t("apps.gamesEmpty")}
        />
      )}
      {tab === "portable" && (
        <TableShell
          {...shellBase}
          tableId="apps_portable"
          columns={fCols}
          rows={portableRows}
          rowKey={(r) => r.path}
          contextMenu={pathContextMenu(t, fCols, { info: setDetail })}
          onRowDblClick={setDetail}
          emptyText={t("apps.portableEmpty")}
          info={portableControls}
        />
      )}
      {tab === "leftovers" && (
        <TableShell
          {...shellBase}
          tableId="apps_leftovers"
          columns={lCols}
          rows={leftoverRows}
          rowKey={(r) => r.path}
          contextMenu={pathContextMenu(t, lCols, {
            labels: true,
            info: setDetail,
          })}
          onRowDblClick={setDetail}
          emptyText={t("apps.leftoversEmpty")}
        />
      )}
      <DetailsModal
        entry={detail}
        related={
          detail && !("path" in detail) ? relatedFor(detail.name) : undefined
        }
        onClose={() => setDetail(null)}
        onChanged={reload}
      />
    </>
  );
}
