import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type {
  FolderEntry,
  InstalledApp,
  Leftover,
  ScanProgress,
  ScanReport,
} from "../types";
import {
  cancelScan,
  cleanupLeftovers,
  fmtBytes,
  getAppDataRoots,
  getLastReport,
  getPrimaryProfile,
  isStructuralFolder,
  isTauri,
  listInstalledApps,
  listLauncherGames,
  openPath,
  startScan,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useBulk } from "../lib/bulk";
import { useSettings } from "../lib/settings";
import type { CtxItem } from "../components/ContextMenu";
import { TableShell } from "../components/TableShell";
import { DetailsModal } from "../components/DetailsModal";
import { FolderBrowser } from "../components/FolderBrowser";
import { copyText, folderColumns } from "../lib/columns";
import { folderActionItems } from "../components/FolderActions";
import { buildFolderTree } from "../lib/collapse";
import { UninstallDialog } from "../components/UninstallDialog";

type Zone = { id: string; label: string; root: string; primary: boolean };

const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();

/** One tab per AppData zone: primary profile first, other profiles after. */
function buildZones(roots: string[], primaryPath: string): Zone[] {
  const prim = norm(primaryPath);
  const out: Zone[] = roots.map((r) => {
    const m = r.replace(/[\\/]+$/, "").match(/^(.*)\\appdata\\([^\\]+)$/i);
    const prof = m ? m[1] : r;
    const zone = m ? m[2] : r;
    const primary = norm(prof) === prim;
    const user = prof.split(/[\\/]/).filter(Boolean).pop() ?? "";
    return {
      id: r,
      root: r,
      primary,
      label: primary ? zone : `${user} · ${zone}`,
    };
  });
  const order = (z: Zone) =>
    (z.primary ? 0 : 10) +
    (["local", "locallow", "roaming"].indexOf(z.label.split(" · ").pop()!.toLowerCase()) + 1);
  return out.sort((a, b) => order(a) - order(b) || a.label.localeCompare(b.label));
}

/** Rows strictly under a zone root. */
function zoneRows(folders: FolderEntry[], zoneRoot: string): FolderEntry[] {
  const lp = norm(zoneRoot);
  return folders.filter((f) => {
    const p = norm(f.path);
    return p.startsWith(lp + "\\") && f.exists !== false;
  });
}

export function AppDataPage() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [roots, setRoots] = useState<string[]>([]);
  const [primary, setPrimary] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [tab, setTab] = useState("");
  const [detail, setDetail] = useState<FolderEntry | null>(null);
  const [browse, setBrowse] = useState<FolderEntry | null>(null);
  const [uninst, setUninst] = useState<InstalledApp | null>(null);
  const [del, setDel] = useState<FolderEntry | null>(null);
  const [delMsg, setDelMsg] = useState("");
  const unlisten = useRef<(() => void) | null>(null);

  const reload = useCallback(() => getLastReport().then(setReport), []);

  useEffect(() => {
    getAppDataRoots().then(setRoots);
    getPrimaryProfile().then(setPrimary);
    reload();
    listInstalledApps()
      .then(setApps)
      .catch(() => setApps([]));
    listLauncherGames()
      .then((g) => setApps((prev) => [...prev, ...g]))
      .catch(() => {});
    if (isTauri) {
      listen<ScanProgress>("scan-progress", (e) => {
        setProgress(e.payload);
        if (e.payload.done) {
          setRunning(false);
          reload();
        }
      }).then((u) => {
        unlisten.current = u;
      });
    }
    return () => unlisten.current?.();
  }, [reload]);

  const folders = useMemo(() => report?.folders ?? [], [report]);
  // Zones of other profiles only appear when the scan has data for them.
  const zones = buildZones(roots, primary).filter(
    (z) => z.primary || zoneRows(folders, z.root).length > 0,
  );
  const active = zones.find((z) => z.id === tab) ?? zones[0];

  const run = useCallback(async () => {
    const primaryRoots = buildZones(roots, primary)
      .filter((z) => z.primary)
      .map((z) => z.root);
    setRunning(true);
    try {
      await startScan(primaryRoots.length ? primaryRoots : roots, true);
      if (!isTauri) {
        setRunning(false);
        reload();
      }
    } catch {
      setRunning(false);
    }
  }, [roots, primary, reload]);

  const appByOwner = new Map(apps.map((a) => [a.name.toLowerCase(), a] as const));
  const appFor = (f: FolderEntry) =>
    f.owner_app ? appByOwner.get(f.owner_app.toLowerCase()) : undefined;
  const relatedFor = (f: FolderEntry) =>
    folders.filter((x) => x.owner_app && x.owner_app === f.owner_app && x.path !== f.path);
  // Safe to delete: no owner (leftover) or pure cache, never RED, never
  // a zone root/container. The backend re-validates every path.
  const deletable = (f: FolderEntry) =>
    !f.is_container &&
    !f.is_link &&
    f.risk !== "red" &&
    (!f.owner_app || f.risk === "green") &&
    !isStructuralFolder(f.path, report?.targets ?? []);

  const rows = active ? zoneRows(folders, active.root) : [];
  const tree = buildFolderTree(
    rows,
    (p) => isStructuralFolder(p, report?.targets ?? []) || (!!active && norm(p) === norm(active.root)),
    (path, kids) => ({
      ...kids[0],
      path,
      name: path.split("\\").pop() || path,
      parent_path: path.slice(0, path.lastIndexOf("\\")),
      size_bytes: kids.reduce((s, k) => s + k.size_bytes, 0),
      owner_app: kids[0].owner_vendor ?? null,
      is_container: true,
      detected_type: "container",
    }),
  );
  const cols = folderColumns(t, {
    hide: ["files", "folders", "confidence", "modified"],
    show: ["owner", "created"],
  });

  const rowMenu = (f: FolderEntry): CtxItem[] => {
    const app = appFor(f);
    const items: CtxItem[] = [
      { label: t("ctx.info"), onClick: () => setDetail(f) },
      { label: t("ctx.openFolder"), onClick: () => openPath(f.path) },
      {
        label: t("ctx.openAppFolder"),
        disabled: !app?.install_location,
        onClick: () => app?.install_location && openPath(app.install_location),
      },
      { label: t("ctx.browse"), onClick: () => setBrowse(f) },
      { separator: true },
      { label: t("ctx.copyName"), onClick: () => copyText(f.name) },
      { label: t("ctx.copyPath"), onClick: () => copyText(f.path) },
      ...folderActionItems(t, f, reload, app?.install_location),
    ];
    if (app) {
      items.push({ label: t("ctx.uninstallClean"), onClick: () => setUninst(app) });
    }
    if (deletable(f)) {
      items.push(
        { separator: true },
        { label: t("appdata.delete"), onClick: () => setDel(f) },
      );
    }
    return items;
  };

  const doDelete = async (f: FolderEntry) => {
    const l: Leftover = {
      path: f.path,
      kind: "folder",
      zone: "appdata",
      source: "user",
      size_bytes: f.size_bytes,
      file_count: f.file_count,
      strong: true,
      saves: false,
      is_link: !!f.is_link,
      link_target: null,
    };
    const pseudo: InstalledApp = {
      name: f.owner_app || f.name,
      publisher: null,
      version: null,
      install_location: null,
      uninstall_command: null,
      estimated_size_bytes: null,
      registry_key: null,
      install_date: null,
      kind: "leftover",
    };
    const r = await cleanupLeftovers(pseudo, [l], [], null);
    setDel(null);
    setDelMsg(r.errors.length ? r.errors.join("\n") : t("appdata.deleted", { name: f.name }));
    reload();
  };

  const zoneBytes = (z: Zone) =>
    zoneRows(folders, z.root)
      .filter((f) => !f.is_container && norm(f.parent_path) === norm(z.root))
      .reduce((s, f) => s + f.size_bytes, 0);

  const adBulk = useBulk<FolderEntry>(t, (r) => rowMenu(r), { ignore: true, onChanged: reload, id: "appdata" });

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
      {delMsg && <div className="banner" style={{ whiteSpace: "pre-wrap" }}>{delMsg}</div>}

      <TableShell
        tableId="appdata_zone"
        tabs={zones.map((z) => ({
          id: z.id,
          label: z.label,
          countText: fmtBytes(zoneBytes(z)),
        }))}
        activeTab={active?.id ?? ""}
        onTabChange={setTab}
        style={{ flex: 1 }}
        columns={cols}
        rows={tree.rows}
        treeParent={tree.parentOf}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        selection={adBulk.selection}
        onSelectionChange={adBulk.onSelectionChange}
        contextMenu={adBulk.contextMenu}
        onRowDblClick={setDetail}
        rowClassName={(r) =>
          r.is_new ? "is-new" : !r.owner_app && !r.is_container ? "is-leftover" : undefined
        }
        emptyText={t("appdata.empty")}
        info={t("appdata.hint")}
      />

      {del && (
        <div className="modal-backdrop" onClick={() => setDel(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">{t("appdata.delete")}</div>
            <div className="modal-body">
              <p>{t("appdata.deleteConfirm", { name: del.name, size: fmtBytes(del.size_bytes) })}</p>
              <p className="muted small">{del.path}</p>
              <p className="muted small">{t("uninst.safety")}</p>
            </div>
            <div className="modal-foot">
              <button className="btn danger" onClick={() => void doDelete(del)}>
                {t("appdata.delete")}
              </button>
              <span className="spacer" />
              <button className="btn" onClick={() => setDel(null)}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        </div>
      )}

      <DetailsModal
        entry={detail}
        related={detail ? relatedFor(detail) : undefined}
        onClose={() => setDetail(null)}
        onChanged={reload}
      />
      <FolderBrowser root={browse} onClose={() => setBrowse(null)} />
      <UninstallDialog app={uninst} onClose={() => setUninst(null)} onDone={reload} />
    </>
  );
}
