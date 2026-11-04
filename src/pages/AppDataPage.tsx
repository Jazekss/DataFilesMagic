import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type {
  FolderEntry,
  InstalledApp,
  ScanProgress,
  ScanReport,
} from "../types";
import {
  cancelScan,
  fmtBytes,
  fmtDate,
  getAppDataRoots,
  getLastReport,
  getPrimaryProfile,
  isTauri,
  listInstalledApps,
  listLauncherGames,
  openPath,
  startScan,
} from "../lib/api";
import { UninstallDialog } from "../components/UninstallDialog";
import { useI18n } from "../lib/i18n";
import { ContextMenu, type CtxState } from "../components/ContextMenu";
import { DetailsModal } from "../components/DetailsModal";
import { FolderBrowser } from "../components/FolderBrowser";
import { copyText } from "../lib/columns";
import { folderActionItems } from "../components/FolderActions";
import { collapseOwned } from "../lib/collapse";

type Zone = { key: string; label: string; root: string };
type Profile = { name: string; path: string; zones: Zone[]; primary: boolean };

const ZONE_KEYS: [string, string][] = [
  ["local", "Local"],
  ["locallow", "LocalLow"],
  ["roaming", "Roaming"],
];

/** Groups raw `appdata_roots()` paths into per-profile zone sets. */
function buildProfiles(roots: string[], primaryPath: string): Profile[] {
  const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  const map = new Map<string, Profile>();
  for (const r of roots) {
    const m = r.replace(/[\\/]+$/, "").match(/^(.*)\\appdata\\[^\\]+$/i);
    const profPath = m ? m[1] : r;
    const key = norm(profPath);
    let p = map.get(key);
    if (!p) {
      p = {
        name:
          profPath.split(/[\\/]/).filter(Boolean).pop() || profPath,
        path: profPath,
        zones: [],
        primary: norm(profPath) === norm(primaryPath),
      };
      map.set(key, p);
    }
    const zk = ZONE_KEYS.find(([, l]) =>
      r.toLowerCase().endsWith(`\\${l.toLowerCase()}`),
    );
    p.zones.push({ key: zk?.[0] ?? "local", label: zk?.[1] ?? "?", root: r });
  }
  const out = [...map.values()];
  out.sort((a, b) =>
    a.primary === b.primary ? a.name.localeCompare(b.name) : a.primary ? -1 : 1,
  );
  return out;
}

/** FolderEntry rows directly under a zone root (all known owners). */
function zoneRows(folders: FolderEntry[], zoneRoot: string): FolderEntry[] {
  const lp = zoneRoot.replace(/[\\/]+$/, "").toLowerCase();
  return folders.filter((f) => {
    const p = f.path.replace(/[\\/]+$/, "").toLowerCase();
    // The zone's own entry and deeper-nested rows are all wanted: the
    // immediate children plus listed sub-dirs, but not the root itself.
    return p.startsWith(lp + "\\") && p !== lp;
  });
}

export function AppDataPage() {
  const { t } = useI18n();
  const [roots, setRoots] = useState<string[]>([]);
  const [primary, setPrimary] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [ctx, setCtx] = useState<CtxState | null>(null);
  const [detail, setDetail] = useState<FolderEntry | null>(null);
  const [browse, setBrowse] = useState<FolderEntry | null>(null);
  const [uninst, setUninst] = useState<InstalledApp | null>(null);
  const unlisten = useRef<(() => void) | null>(null);

  useEffect(() => {
    getAppDataRoots().then(setRoots);
    getPrimaryProfile().then(setPrimary);
    getLastReport().then(setReport);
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
          getLastReport().then(setReport);
        }
      }).then((u) => {
        unlisten.current = u;
      });
    }
    return () => unlisten.current?.();
  }, []);

  const run = useCallback(async () => {
    setRunning(true);
    try {
      await startScan(roots, true);
      if (!isTauri) {
        setRunning(false);
        getLastReport().then(setReport);
      }
    } catch {
      setRunning(false);
    }
  }, [roots]);

  const folders = report?.folders ?? [];
  const profiles = buildProfiles(roots, primary);

  const appByOwner = new Map(
    apps.map((a) => [a.name.toLowerCase(), a] as const),
  );
  const appFor = (f: FolderEntry) =>
    f.owner_app ? appByOwner.get(f.owner_app.toLowerCase()) : undefined;
  const relatedFor = (f: FolderEntry) =>
    folders.filter(
      (x) => x.owner_app && x.owner_app === f.owner_app && x.path !== f.path,
    );

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const rowMenu = (f: FolderEntry) => {
    const app = appFor(f);
    return [
      { label: t("ctx.openFolder"), onClick: () => openPath(f.path) },
      {
        label: t("ctx.openAppFolder"),
        disabled: !app?.install_location,
        onClick: () => app?.install_location && openPath(app.install_location),
      },
      { label: t("ctx.browse"), onClick: () => setBrowse(f) },
      { separator: true },
      {
        label: t("ctx.copyName"),
        onClick: () => copyText(f.name),
      },
      { label: t("ctx.copyPath"), onClick: () => copyText(f.path) },
      ...folderActionItems(
        t,
        f,
        () => getLastReport().then(setReport),
        app?.install_location,
      ),
      {
        label: t("ctx.uninstallClean"),
        disabled: !app,
        onClick: () => app && setUninst(app),
      },
      { separator: true },
      { label: t("ctx.details"), onClick: () => setDetail(f) },
    ];
  };

  const zoneBlock = (prof: Profile, z: Zone) => {
    const key = `${prof.path}|${z.key}`;
    const isOpen = open.has(key);
    const rows = collapseOwned(zoneRows(folders, z.root)).rows;
    const bytes = rows.reduce((s, r) => s + r.size_bytes, 0);
    return (
      <div key={key}>
        <div className="og-head" onClick={() => toggle(key)}>
          <span style={{ width: 14 }}>{isOpen ? "▾" : "▸"}</span>
          <span>{z.label}</span>
          <span className="muted">
            {rows.length} {t("table.folders").toLowerCase()}
          </span>
          <span className="spacer" />
          <span className="num">{fmtBytes(bytes)}</span>
        </div>
        {isOpen && (
          <div className="og-rows">
            <div className="ad-row ad-head">
              <span className="ad-name">{t("table.name")}</span>
              <span className="ad-owner">{t("table.ownerApp")}</span>
              <span className="ad-created">{t("table.created")}</span>
              <span className="ad-size num">{t("table.size")}</span>
              <span className="ad-link" />
            </div>
            {rows.map((f) => {
              const app = appFor(f);
              const leftover = !f.owner_app;
              return (
                <div
                  className={
                    "ad-row" +
                    (leftover ? " is-leftover" : "") +
                    (f.is_new ? " is-new" : "")
                  }
                  key={f.path}
                  onDoubleClick={() => setDetail(f)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtx({
                      x: e.clientX,
                      y: e.clientY,
                      items: rowMenu(f),
                    });
                  }}
                >
                  <span className="ad-name fname">
                    <b>{f.name}</b>
                    {f.is_new && <span className="badge-new">{t("badge.new")}</span>}
                    <span className="ftip">
                      <b>{f.name}</b>{" "}
                      <span className="muted">{f.path}</span>
                    </span>
                  </span>
                  <span className="ad-owner" title={app?.install_location ?? ""}>
                    {f.owner_app ?? (
                      <span className="lo-tag">{t("appdata.leftover")}</span>
                    )}
                  </span>
                  <span className="ad-created muted">
                    {f.created_at ? fmtDate(f.created_at) : "-"}
                  </span>
                  <span className="ad-size num">{fmtBytes(f.size_bytes)}</span>
                  <span className="ad-link">
                    {f.is_link && (
                      <span className="link-badge" title={t("appdata.linked")}>
                        ⇢
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
            {rows.length === 0 && (
              <div className="muted" style={{ padding: "4px 8px" }}>
                {t("appdata.empty")}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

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
            <button
              className="btn primary"
              onClick={run}
              disabled={roots.length === 0}
            >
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

      <div className="panel" style={{ flex: 1, minHeight: 0 }}>
        <div style={{ flex: 1, overflow: "auto", minHeight: 0, padding: "4px 0" }}>
          {profiles.map((prof) => {
            const pkey = `prof|${prof.path}`;
            // Primary profile shows its zones directly; other profiles
            // sit collapsed at the bottom under their username.
            if (prof.primary) {
              return (
                <div key={pkey}>
                  <div className="prof-title">{t("appdata.primary")}</div>
                  {prof.zones.map((z) => zoneBlock(prof, z))}
                </div>
              );
            }
            const isOpen = open.has(pkey);
            return (
              <div key={pkey}>
                <div className="og-head" onClick={() => toggle(pkey)}>
                  <span style={{ width: 14 }}>{isOpen ? "▾" : "▸"}</span>
                  <span className="muted">{prof.name}</span>
                  <span className="muted">{prof.path}</span>
                </div>
                {isOpen && prof.zones.map((z) => zoneBlock(prof, z))}
              </div>
            );
          })}
          {profiles.length === 0 && (
            <div className="empty-state">{t("appdata.empty")}</div>
          )}
        </div>
      </div>

      <ContextMenu state={ctx} onClose={() => setCtx(null)} />
      <DetailsModal
        entry={detail}
        related={detail ? relatedFor(detail) : undefined}
        onClose={() => setDetail(null)}
        onChanged={() => getLastReport().then(setReport)}
      />
      <FolderBrowser root={browse} onClose={() => setBrowse(null)} />
      <UninstallDialog
        app={uninst}
        onClose={() => setUninst(null)}
        onDone={() => getLastReport().then(setReport)}
      />
    </>
  );
}
