import { useCallback, useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { FolderEntry, InstalledApp, ScanReport } from "../types";
import {
  getLastReport,
  getSetting,
  isTauri,
  listInstalledApps,
  listStoreApps,
  parentOf,
  setSetting,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import {
  appColumns,
  copyText,
  folderColumns,
  pathContextMenu,
} from "../lib/columns";
import type { CtxItem } from "../components/ContextMenu";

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
  const gameRows = folders.filter(
    (f) =>
      f.exists !== false &&
      ["game_data", "saves"].includes(f.detected_type),
  );
  // Leftovers: folders that look like app/game data but have no installed
  // owner app (e.g. stale AppData dirs after uninstall).
  const leftoverRows = folders.filter(
    (f) =>
      f.exists !== false &&
      !f.owner_app &&
      !f.is_ignored &&
      ["app_data", "game_data", "saves", "unknown"].includes(f.detected_type) &&
      /appdata|programdata/i.test(f.path),
  );
  const portableRows = portable.map(portableEntry);

  const aCols = appColumns(t);
  const fCols = folderColumns(t);
  const appMenu = (row: InstalledApp): CtxItem[] => [
    { label: t("ctx.copyName"), onClick: () => copyText(row.name) },
    {
      label: t("ctx.copyPath"),
      disabled: !row.install_location,
      onClick: () => copyText(row.install_location ?? ""),
    },
  ];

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
    title: t("apps.title"),
    tabs,
    activeTab: tab,
    onTabChange: (id: string) => setTab(id as Tab),
    tooltips: settings.tooltips,
    style: { flex: 1 },
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("apps.title")}</h1>
          <div className="sub">{t("apps.subtitle")}</div>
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
          emptyText={apps === null ? t("apps.loading") : t("apps.empty")}
        />
      )}
      {tab === "windows" && (
        <TableShell
          {...shellBase}
          tableId="apps_windows"
          columns={aCols}
          rows={storeApps ?? []}
          rowKey={(r) => r.name}
          contextMenu={appMenu}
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
          contextMenu={pathContextMenu(t, fCols)}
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
          contextMenu={pathContextMenu(t, fCols)}
          emptyText={t("apps.portableEmpty")}
          info={portableControls}
        />
      )}
      {tab === "leftovers" && (
        <TableShell
          {...shellBase}
          tableId="apps_leftovers"
          columns={fCols}
          rows={leftoverRows}
          rowKey={(r) => r.path}
          contextMenu={pathContextMenu(t, fCols, { labels: true })}
          emptyText={t("apps.leftoversEmpty")}
        />
      )}
    </>
  );
}
