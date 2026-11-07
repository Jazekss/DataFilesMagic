import { SearchBox } from "../components/SearchBox";
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { FolderEntry, ScanProgress, ScanReport, ScanTarget } from "../types";
import {
  cancelScan,
  fmtBytes,
  fmtDate,
  getLastReport,
  getScanTargets,
  getSetting,
  isInstallerArea,
  identifyFolders,
  isTauri,
  isStructuralFolder,
  markIdentifiedApp,
  openExternal,
  pauseScan,
  registerCustomApp,
  resumeScan,
  setFolderOverride,
  setSetting,
  startScan,
} from "../lib/api";
import type { FolderIdentity } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useBulk } from "../lib/bulk";
import { useSettings } from "../lib/settings";
import type { TFunction } from "../lib/types";
import { DataTable } from "../components/DataTable";
import { DetailsModal } from "../components/DetailsModal";
import { FolderBrowser } from "../components/FolderBrowser";
import { ContextMenu, type CtxState } from "../components/ContextMenu";
import { Tabs } from "../components/Tabs";
import { folderColumns, pathContextMenu } from "../lib/columns";
import {
  drainLookups,
  enqueueLookup,
  lookupQueueSize,
} from "../lib/lookup/lookupQueue";
import { parentOf } from "../lib/api";
import { buildFolderTree } from "../lib/collapse";

/** Short localized label for well-known scan targets, else the basename. */
function targetLabel(t: TFunction, tgt: ScanTarget): string {
  const p = tgt.path.replace(/[\\/]+$/, "").toLowerCase();
  if (tgt.kind === "drive") return t("scan.wholeDrive");
  if (p.endsWith("\\appdata\\local")) return t("scope.appdata_local");
  if (p.endsWith("\\appdata\\roaming")) return t("scope.appdata_roaming");
  if (p.endsWith("\\appdata\\locallow")) return t("scope.appdata_locallow");
  if (p.endsWith("\\documents")) return t("scope.documents");
  if (p.endsWith("\\downloads")) return t("scope.downloads");
  if (p.endsWith("\\saved games")) return t("scope.savedgames");
  if (p.endsWith("\\programdata")) return t("scope.programdata");
  if (p.endsWith("\\program files (x86)")) return t("scope.programfiles_x86");
  if (p.endsWith("\\program files")) return t("scope.programfiles");
  if (/\\users\\[^\\]+$/.test(p)) return t("scan.userProfile");
  return tgt.path.split(/[\\/]/).filter(Boolean).pop() || tgt.path;
}

export function Scan() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [targets, setTargets] = useState<ScanTarget[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [customTargets, setCustomTargets] = useState<string[]>([]);
  const [customApps, setCustomApps] = useState<{ path: string }[]>([]);
  const [privates, setPrivates] = useState<{ path: string; mode: string }[]>([]);
  const [allUsers, setAllUsers] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const [fPath, setFPath] = useState("");
  const [fName, setFName] = useState("");
  const [fOwner, setFOwner] = useState("");
  const [fNote, setFNote] = useState("");
  const [fTarget, setFTarget] = useState(true);
  const [fApp, setFApp] = useState(false);
  const [fGame, setFGame] = useState(false);
  const [fPrivate, setFPrivate] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [scope, setScope] = useState("all");
  const [view, setView] = useState<"flat" | "owner">("flat");
  const [query, setQuery] = useState("");
  const [onlyNew, setOnlyNew] = useState(false);
  // Hidden files/folders are shown by default; the choice is remembered.
  const [showHidden, setShowHidden] = useState(true);
  useEffect(() => {
    getSetting("scan.showHidden").then((v) => v === "0" && setShowHidden(false));
  }, []);
  const [showSub, setShowSub] = useState(false);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [gctx, setGctx] = useState<CtxState | null>(null);
  const [detail, setDetail] = useState<FolderEntry | null>(null);
  const [deniedOpen, setDeniedOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [browse, setBrowse] = useState<FolderEntry | null>(null);
  // path -> offline identification (filled in the background)
  const [ids, setIds] = useState<Record<string, FolderIdentity>>({});
  const [identifying, setIdentifying] = useState(false);
  const unlisten = useRef<(() => void) | null>(null);

  useEffect(() => {
    Promise.all([
      getScanTargets(),
      getSetting("customTargets"),
      getSetting("scan.checked"),
    ]).then(([rawList, customRaw, checkedRaw]) => {
      // Profile sub-folders (Documents, Downloads, Saved Games) are covered
      // by the user-folder target - only the profile itself is offered.
      const list = rawList.filter(
        (x) => !/\\users\\[^\\]+\\(downloads|saved games)$/i.test(x.path),
      );
      setTargets(list);
      let custom: string[] = [];
      try {
        const parsed = customRaw ? (JSON.parse(customRaw) as string[]) : [];
        if (Array.isArray(parsed)) custom = parsed;
      } catch { /* ignore */ }
      setCustomTargets(custom);
      // Restore the persisted selection; default = system drive only.
      const known = new Set([...list.map((x) => x.path), ...custom]);
      try {
        const saved = checkedRaw ? (JSON.parse(checkedRaw) as string[]) : null;
        if (Array.isArray(saved) && saved.length) {
          setChecked(new Set(saved.filter((p) => known.has(p))));
          return;
        }
      } catch { /* ignore */ }
      const sysDrive = list.find((x) => x.kind === "drive");
      setChecked(new Set(sysDrive ? [sysDrive.path] : []));
    });
    getLastReport().then(setReport);
    getSetting("scan.allUsers").then((v) => setAllUsers(v === "1"));
    getSetting("customApps").then((v) => {
      try {
        const list = v ? (JSON.parse(v) as { path: string }[]) : [];
        if (Array.isArray(list)) setCustomApps(list);
      } catch { /* ignore */ }
    });
    getSetting("privateFolders").then((v) => {
      try {
        const list = v ? (JSON.parse(v) as { path: string; mode: string }[]) : [];
        if (Array.isArray(list)) setPrivates(list);
      } catch { /* ignore */ }
    });
    if (isTauri) {
      listen<ScanProgress>("scan-progress", (e) => {
        setProgress(e.payload);
        if (e.payload.done) {
          setRunning(false);
          setScanOpen(false);
          getLastReport().then((r) => {
            setReport(r);
            // Queue sanitized names of unowned folders for the lookup
            // pipeline (offline rules now; online provider stays off).
            for (const f of r?.folders ?? []) {
              if (!f.owner_app && f.risk !== "red") {
                enqueueLookup(
                  f.name,
                  parentOf(f.path).split(/[\\/]/).pop(),
                );
              }
            }
            drainLookups();
            // Background identification of portable/unregistered folders:
            // reads exe metadata/manifests on a worker thread so results
            // are ready before the user opens "Help to find".
            const paths = (r?.folders ?? [])
              .filter((f) => f.detected_type === "portable_app")
              .map((f) => f.path);
            if (paths.length) {
              setIdentifying(true);
              identifyFolders(paths)
                .then(async (list) => {
                  setIds((prev) => {
                    const next = { ...prev };
                    for (const x of list) next[x.path.toLowerCase()] = x;
                    return next;
                  });
                  // Autonomy: strong identifications (exe version info,
                  // Steam manifest, package.json) are registered straight
                  // away - the user only reviews what stays unknown.
                  const strong = list.filter(
                    (x) => x.confidence >= 80 && x.product_name,
                  );
                  if (strong.length) {
                    for (const x of strong) {
                      await markIdentifiedApp(
                        { path: x.path, name: x.product_name! },
                        x,
                      );
                    }
                    getLastReport().then(setReport);
                    getSetting("customApps").then((v) => {
                      try {
                        const l = v ? (JSON.parse(v) as { path: string }[]) : [];
                        if (Array.isArray(l)) setCustomApps(l);
                      } catch { /* ignore */ }
                    });
                  }
                })
                .finally(() => setIdentifying(false));
            }
          });
        }
      }).then((u) => {
        unlisten.current = u;
      });
    }
    return () => unlisten.current?.();
  }, []);

  const paused = !!progress?.paused && running;

  const start = useCallback(async (merge = false) => {
    const hidden = new Set(
      allUsers ? [] : targets.filter((x) => x.kind === "other_user").map((x) => x.path),
    );
    const all = [...checked].filter((p) => p && !hidden.has(p));
    if (all.length === 0) return;
    setRunning(true);
    setProgress(null);
    setScanOpen(true);
    try {
      await startScan(all, merge);
      if (!isTauri) {
        // Demo mode: show the bundled report immediately.
        setRunning(false);
        setScanOpen(false);
        getLastReport().then(setReport);
      }
    } catch {
      setRunning(false);
      setScanOpen(false);
    }
  }, [checked, allUsers, targets]);

  const cancel = useCallback(async () => {
    await cancelScan();
    setRunning(false);
  }, []);

  const togglePause = useCallback(async () => {
    if (paused) await resumeScan();
    else await pauseScan();
  }, [paused]);

  const resetFolderForm = () => {
    setFPath("");
    setFName("");
    setFOwner("");
    setFNote("");
    setFTarget(true);
    setFApp(false);
    setFGame(false);
    setFPrivate(false);
  };

  const openFolderModal = (priv: boolean) => {
    resetFolderForm();
    setFTarget(!priv);
    setFPrivate(priv);
    setFolderOpen(true);
  };

  // "Scan & add": registers the folder per the chosen type(s) and runs a
  // merge scan on just that path so it shows up in results immediately.
  const addFolder = useCallback(async () => {
    const v = fPath.trim();
    if (!v) {
      setFolderOpen(false);
      return;
    }
    if (fPrivate) {
      if (!privates.some((x) => x.path === v)) {
        // "count": the folder's size is measured (so disk usage is honest)
        // but its contents are never listed as individual entries.
        const next = [...privates, { path: v, mode: "count" }];
        setPrivates(next);
        setSetting("privateFolders", JSON.stringify(next));
      }
    } else {
      if (fTarget && !customTargets.includes(v)) {
        const next = [...customTargets, v];
        setCustomTargets(next);
        setSetting("customTargets", JSON.stringify(next));
      }
      if (fTarget) {
        setChecked((prev) => {
          const next = new Set(prev).add(v);
          setSetting("scan.checked", JSON.stringify([...next]));
          return next;
        });
      }
      if (fApp || fGame) {
        await registerCustomApp({
          path: v,
          name: fName.trim() || undefined,
          type: fGame ? "game" : "program",
          publisher: fOwner.trim() || undefined,
          note: fNote.trim() || undefined,
        });
      } else if (fNote.trim()) {
        await setFolderOverride(v, "", "", fNote.trim());
      }
      if (isTauri) {
        setRunning(true);
        setProgress(null);
        setScanOpen(true);
        startScan([v], true).catch(() => {
          setRunning(false);
          setScanOpen(false);
        });
      }
    }
    setFolderOpen(false);
    resetFolderForm();
  }, [fPath, fPrivate, fTarget, fApp, fGame, fName, fOwner, fNote, privates, customTargets]);

  const removeCustom = useCallback((p: string) => {
    setCustomTargets((prev) => {
      const next = prev.filter((x) => x !== p);
      setSetting("customTargets", JSON.stringify(next));
      return next;
    });
  }, []);

  const removePrivate = useCallback((p: string) => {
    setPrivates((prev) => {
      const next = prev.filter((x) => x.path !== p);
      setSetting("privateFolders", JSON.stringify(next));
      return next;
    });
  }, []);

  const fCols = folderColumns(t, {
    show: ["status"],
    hide: ["files", "folders", "confidence"],
  });

  const reload = useCallback(() => {
    getLastReport().then(setReport);
    getSetting("customApps").then((v) => {
      try {
        const list = v ? (JSON.parse(v) as { path: string }[]) : [];
        if (Array.isArray(list)) setCustomApps(list);
      } catch { /* ignore */ }
    });
  }, []);

  // Portable candidates: folders with app markers (.exe, engine files)
  // not yet registered - offered for one-click "Add" after a scan.
  const portableCandidates = (report?.folders ?? []).filter(
    (f) =>
      f.detected_type === "portable_app" &&
      f.exists !== false &&
      !f.is_ignored &&
      !f.is_container &&
      // Program Files / ProgramData / Windows: installed, never portable.
      !isInstallerArea(f.path) &&
      !customApps.some((c) => c.path.toLowerCase() === f.path.toLowerCase()),
  );

  const addCandidate = useCallback(
    (f: FolderEntry) => {
      markIdentifiedApp(f, ids[f.path.toLowerCase()]).then(reload);
    },
    [ids, reload],
  );

  // Identify any candidates missing from the background pass when the
  // "Help to find" modal opens.
  useEffect(() => {
    if (!findOpen) return;
    const missing = portableCandidates
      .filter((f) => !ids[f.path.toLowerCase()])
      .map((f) => f.path);
    if (!missing.length) return;
    setIdentifying(true);
    identifyFolders(missing)
      .then((list) =>
        setIds((prev) => {
          const next = { ...prev };
          for (const x of list) next[x.path.toLowerCase()] = x;
          return next;
        }),
      )
      .finally(() => setIdentifying(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findOpen]);

  // Live search (name, path, owner) and the "new since last scan" filter.
  const ql = query.trim().toLowerCase();
  const passes = (f: FolderEntry) =>
    (showHidden || !f.is_hidden) &&
    (!onlyNew || f.is_new) &&
    (!ql ||
      f.name.toLowerCase().includes(ql) ||
      f.path.toLowerCase().includes(ql) ||
      (f.owner_app ?? "").toLowerCase().includes(ql) ||
      (f.owner_vendor ?? "").toLowerCase().includes(ql));
  const filtering = !!ql || onlyNew;
  // Scope tabs: one per scan target; custom targets get an accent tint.
  const isCustomScope = (p: string) =>
    customTargets.some((c) => c.replace(/[\\/]+$/, "") === p.replace(/[\\/]+$/, ""));
  const targetTabs = (report?.targets ?? []).map((tgt) => {
      const clean = tgt.replace(/[\\/]+$/, "");
      const prof = clean.match(/\\Users\\([^\\]+)\\AppData\\([^\\]+)$/i);
      const label = tgt === clean + "\\" || /^[a-z]:\\$/i.test(tgt)
        ? tgt
        : prof
          ? `${prof[1]} · ${prof[2]}`
          : clean.split(/[\\/]/).pop() || tgt;
      const rows = (report?.folders ?? []).filter((f) =>
        f.path.toLowerCase().startsWith(tgt.toLowerCase()),
      );
      return {
        id: tgt,
        label,
        countText: String(rows.length),
        hitCount: filtering ? rows.filter(passes).length : undefined,
        custom: isCustomScope(tgt),
      };
    });
  // One scanned area = one tab; "All" only appears once a second area
  // (another drive / folder) has been scanned.
  const scopeTabs =
    targetTabs.length === 1
      ? [{ ...targetTabs[0], id: "all" }]
      : [
          {
            id: "all",
            label: t("scope.all"),
            countText: String(report?.folders.length ?? 0),
            hitCount: filtering ? (report?.folders ?? []).filter(passes).length : undefined,
          },
          ...targetTabs,
        ];
  const activeScope = scopeTabs.some((x) => x.id === scope) ? scope : "all";
  const scopeRowsScoped =
    activeScope === "all"
      ? (report?.folders ?? [])
      : (report?.folders ?? []).filter((f) =>
          f.path.toLowerCase().startsWith(scope.toLowerCase()),
        );
  const newCount = scopeRowsScoped.filter((f) => f.is_new).length;
  const hiddenCount = scopeRowsScoped.filter((f) => f.is_hidden).length;
  const scopeRowsAll =
    !ql && !onlyNew && showHidden
      ? scopeRowsScoped
      : scopeRowsScoped.filter(passes);
  const searchBox = (
    <SearchBox value={query} onChange={setQuery} placeholder={t("scan.searchPh")} />
  );
  const hiddenToggle =
    hiddenCount > 0 ? (
      <label className="row" style={{ gap: 4, fontWeight: 400 }} title={t("scan.showHiddenHint")}>
        <input
          type="checkbox"
          checked={showHidden}
          onChange={(e) => {
            setShowHidden(e.target.checked);
            setSetting("scan.showHidden", e.target.checked ? "1" : "0");
          }}
        />
        <span>{t("scan.showHidden", { n: hiddenCount })}</span>
      </label>
    ) : null;
  const newToggle =
    newCount > 0 || onlyNew ? (
      <button
        className={"btn chip-toggle" + (onlyNew ? " on" : "")}
        title={t("scan.onlyNewHint")}
        onClick={() => setOnlyNew((v) => !v)}
      >
        {t("scan.onlyNew", { n: newCount })}
      </button>
    ) : null;
  // Tree: subfolders nest under their parent (collapsed by default);
  // vendor folders that were not listed get a synthesized group row.
  const tree = buildFolderTree(
    scopeRowsAll,
    (p) => isStructuralFolder(p, report?.targets ?? []),
    (path, kids): FolderEntry => ({
      path,
      name: path.split("\\").pop() || path,
      parent_path: path.slice(0, path.lastIndexOf("\\")),
      size_bytes: kids.reduce((s, k) => s + k.size_bytes, 0),
      file_count: kids.reduce((s, k) => s + k.file_count, 0),
      folder_count: kids.reduce((s, k) => s + k.folder_count + 1, 0),
      modified_at: Math.max(...kids.map((k) => k.modified_at)),
      detected_type: "container",
      risk: kids.some((k) => k.risk === "red") ? "red" : kids[0].risk,
      owner_app: kids.every((k) => k.owner_vendor && k.owner_vendor === kids[0].owner_vendor)
        ? kids[0].owner_vendor!
        : kids.every((k) => k.owner_app && k.owner_app === kids[0].owner_app)
          ? kids[0].owner_app
          : null,
      owner_vendor: kids[0].owner_vendor ?? null,
      confidence: 0,
      is_ignored: false,
      note: null,
      exists: true,
      last_verified_at: 0,
      is_container: true,
    }),
  );
  // While searching/filtering the hits are shown flat: their parents are
  // filtered out, and a collapsed tree would hide them.
  const flatMode = !!ql || onlyNew;
  const scopeRows = flatMode ? scopeRowsAll : tree.rows;
  // Count of top-level entries (what the user sees collapsed).
  const topCount = flatMode
    ? scopeRows.length
    : scopeRows.filter((r) => tree.parentOf(r) === null).length;
  void showSub;
  void setShowSub;
  const subToggle = null;
  // Owner grouping for the collapsible results view - same rows, one
  // expandable section per VENDOR (all NVIDIA products under "NVIDIA",
  // Steam under "Valve", ...) falling back to the app name.
  const ownerGroups = (() => {
    const m = new Map<string, FolderEntry[]>();
    for (const f of scopeRows) {
      const k = f.owner_vendor || f.owner_app || "";
      const g = m.get(k);
      if (g) g.push(f);
      else m.set(k, [f]);
    }
    return [...m.entries()]
      .map(([owner, rows]) => ({
        owner: owner || t("appdata.noOwner"),
        rows: [...rows].sort((a, b) => b.size_bytes - a.size_bytes),
        bytes: rows
          .filter((r) => !r.is_container)
          .reduce((s, r) => s + r.size_bytes, 0),
        count: rows.filter((r) => !r.is_container).length,
      }))
      .sort((a, b) => b.bytes - a.bytes);
  })();
  const persistChecked = (next: Set<string>) =>
    setSetting("scan.checked", JSON.stringify([...next]));

  const toggle = (target: string, on: boolean) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(target);
      else next.delete(target);
      persistChecked(next);
      return next;
    });
  };

  const toggleMany = (paths: string[], on: boolean) => {
    setChecked((prev) => {
      const next = new Set(prev);
      for (const p of paths) {
        if (on) next.add(p);
        else next.delete(p);
      }
      persistChecked(next);
      return next;
    });
  };

  // Compact layout: drive roots in one row; below them the system-drive
  // folders (AppData is one item covering Local/Roaming/LocalLow).
  const driveTargets = targets.filter((x) => x.kind === "drive");
  const folderTargets = targets.filter((x) => x.kind !== "drive");
  const isAppData = (x: ScanTarget) =>
    /\\appdata\\(local|roaming|locallow)$/i.test(x.path);
  const appdataPaths = folderTargets.filter(isAppData).map((x) => x.path);
  const isProfileRoot = (x: ScanTarget) =>
    /\\users\\[^\\]+$/.test(x.path.toLowerCase());
  const profileTargets = folderTargets.filter(isProfileRoot);
  const sysOrder = (p: string) => {
    const lp = p.toLowerCase();
    if (lp.endsWith("\\program files")) return 0;
    if (lp.endsWith("\\program files (x86)")) return 1;
    if (lp.endsWith("\\programdata")) return 2;
    return 3;
  };
  // Defaults grid: system targets first, then per-profile user folders
  // (Documents/Downloads/Saved Games for each profile).
  const otherFolderTargets = folderTargets
    .filter((x) => !isAppData(x) && !isProfileRoot(x))
    .sort((a, b) => {
      const ka = a.kind === "system" ? 0 : 1;
      const kb = b.kind === "system" ? 0 : 1;
      return ka - kb || sysOrder(a.path) - sysOrder(b.path);
    });

  const profName = (p: string) => {
    const m = p.match(/\\users\\([^\\]+)/i);
    return m ? m[1] : "";
  };
  // Primary user: profile, AppData Local/LocalLow/Roaming, Documents;
  // other users (only with "All users"): just their profile folder.
  const primaryTargets = folderTargets.filter((x) => x.kind === "user");
  const otherUsers = folderTargets.filter((x) => x.kind === "other_user");
  const folderBlock: { path: string; label: string; other?: boolean }[] = [
    ...primaryTargets.filter(isProfileRoot).map((pt) => ({
      path: pt.path,
      label: `${t("scan.userProfile")} (${profName(pt.path)})`,
    })),
    ...primaryTargets
      .filter(isAppData)
      .map((x) => ({ path: x.path, label: `AppData/${x.path.split(/[\\/]/).pop() ?? ""}` })),
    ...primaryTargets
      .filter((x) => !isAppData(x) && !isProfileRoot(x))
      .map((x) => ({ path: x.path, label: targetLabel(t, x) })),
    ...folderTargets
      .filter((x) => x.kind === "system")
      .sort((a, b) => sysOrder(a.path) - sysOrder(b.path))
      .map((x) => ({ path: x.path, label: targetLabel(t, x) })),
    ...(allUsers
      ? otherUsers.map((x) => ({
          path: x.path,
          label: `${t("scan.userProfile")} (${profName(x.path)})`,
          other: true,
        }))
      : []),
  ];
  void otherFolderTargets;
  void profileTargets;
  void appdataPaths;
  void toggleMany;

  const progressBody = (
    <>
      <div className={running && !paused ? "progress indeterminate" : "progress"}>
        <div style={{ width: running ? undefined : "100%" }} />
      </div>
      <div className="scan-current" style={{ marginTop: 6 }}>
        {paused ? t("scan.paused") : progress?.current_path || ""}
      </div>
      <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
        {progress
          ? `${t("table.folders")}: ${progress.dirs_scanned} · ${t("table.files")}: ${progress.files_seen} · ${t("common.items", { count: progress.entries_found })}`
          : ""}
      </div>
      {report && !running && (
        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
          {t("scan.knownOwners", {
            count: report.folders.filter((f) => f.owner_app).length,
          })}{" "}
          ·{" "}
          {t("scan.unknownFolders", {
            count: report.folders.filter(
              (f) => !f.owner_app && f.risk !== "red",
            ).length,
          })}{" "}
          ·{" "}
          {t("scan.portableFound", {
            count: report.folders.filter(
              (f) => f.detected_type === "portable_app",
            ).length,
          })}{" "}
          ·{" "}
          {t("lookup.queue", { count: lookupQueueSize() })}{" "}
          · {t("scan.restrictedCount", { count: privates.length })} ·{" "}
          {t("scan.skippedCount", {
            count: report.folders.filter(
              (f) => f.note?.startsWith("private") || f.is_ignored,
            ).length,
          })}{" "}
          ·{" "}
          {settings.onlineLookup
            ? t("lookup.enabled")
            : t("lookup.disabled")}
        </div>
      )}
    </>
  );

  const scanBulk = useBulk(
    t,
    pathContextMenu(t, fCols, { info: setDetail, portable: true, browse: setBrowse, onChanged: reload }),
    { ignore: true, onChanged: reload, id: "scan" },
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("scan.title")}</h1>
          <div className="sub">{t("scan.subtitle")}</div>
        </div>
        <div className="row-actions">
          {running ? (
            <>
              <button className="btn" onClick={() => setScanOpen(true)}>
                {t("scan.showProgress")}
              </button>
              <button className="btn" onClick={togglePause}>
                {paused ? t("scan.resume") : t("scan.pause")}
              </button>
              <button className="btn danger" onClick={cancel}>
                {t("scan.cancel")}
              </button>
            </>
          ) : (
            <button
              className="btn primary"
              onClick={() => start()}
              disabled={checked.size === 0}
            >
              {t("scan.start")}
            </button>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          {t("scan.targets")}
          <span className="spacer" />
          <button
            className="btn"
            onClick={() => {
              const next = new Set([
                ...targets
                  .filter((x) => allUsers || x.kind !== "other_user")
                  .map((x) => x.path),
                ...customTargets,
              ]);
              setChecked(next);
              persistChecked(next);
            }}
          >
            {t("scan.selectAll")}
          </button>
          {otherUsers.length > 0 && (
            <label className="check" title={otherUsers.map((x) => x.path).join("\n")}>
              <input
                type="checkbox"
                checked={allUsers}
                onChange={(e) => {
                  setAllUsers(e.target.checked);
                  setSetting("scan.allUsers", e.target.checked ? "1" : "0");
                }}
              />
              <span>{t("scan.allUsers", { n: otherUsers.length })}</span>
            </label>
          )}
          <button
            className="btn"
            onClick={() => {
              setChecked(new Set());
              persistChecked(new Set());
            }}
          >
            {t("scan.selectNone")}
          </button>
          <button
            className="btn"
            onClick={() => setDeniedOpen(true)}
            disabled={!report || report.denied_paths.length === 0}
          >
            {t("scan.deniedBtn", { count: report?.denied_paths.length ?? 0 })}
          </button>
          <button
            className="btn"
            onClick={() => openFolderModal(true)}
            title={t("scan.addPrivateHover")}
          >
            + {t("scan.addPrivate")}
          </button>
          <button
            className="btn"
            onClick={() => openFolderModal(false)}
            title={t("scan.addCustomHover")}
          >
            + {t("scan.addCustom")}
          </button>
        </div>
        <div className="panel-body">
          {/* Three stacked bands: defaults wrap into two grid rows,
              custom targets live on their own scrollable row, private
              exclusions are always the last band. Each band scrolls
              sideways (never vertically); full path = tooltip. */}
          <div className="tgt-blocks">
            <div className="tgt-block">
              <div className="tgt-block-h">{t("scan.blockDrives")}</div>
              <div className="tgt-grid">
                {driveTargets.map((d) => (
                  <label className="check tgt-chip" key={d.path} title={d.path}>
                    <input
                      type="checkbox"
                      checked={checked.has(d.path)}
                      onChange={(e) => toggle(d.path, e.target.checked)}
                    />
                    <span className="mono">{d.path}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="tgt-block">
              <div className="tgt-block-h">{t("scan.blockFolders")}</div>
              <div className="tgt-grid">
                {folderBlock.map((x) => (
                  <label className="check tgt-chip" key={x.path} title={x.path}>
                    <input
                      type="checkbox"
                      checked={checked.has(x.path)}
                      onChange={(e) => toggle(x.path, e.target.checked)}
                    />
                    <span>{x.label}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="tgt-block">
              <div className="tgt-block-h">{t("scan.blockCustom")}</div>
              <div className="tgt-grid">
                {customTargets.map((c) => (
                  <label className="check tgt-chip is-custom" key={c} title={c}>
                    <input
                      type="checkbox"
                      checked={checked.has(c)}
                      onChange={(e) => toggle(c, e.target.checked)}
                    />
                    <span className="mono">
                      {c.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || c}
                    </span>
                    <button
                      className="tgt-x"
                      title={t("scan.remove")}
                      onClick={(e) => {
                        e.preventDefault();
                        removeCustom(c);
                        toggle(c, false);
                      }}
                    >
                      ✕
                    </button>
                  </label>
                ))}
                {customTargets.length === 0 && (
                  <span className="muted small">{t("scan.noCustom")}</span>
                )}
              </div>
            </div>
          </div>
          <div className="tgt-private">
            <span className="tgt-block-h">{t("scan.blockPrivate")}</span>
            {privates.map((p) => (
              <div
                className="tgt-chip is-private"
                key={p.path}
                title={`${p.path} — ${t(`scan.private_${p.mode}`)}`}
              >
                <span className="mono">
                  {p.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p.path}
                </span>
                <button
                  className="tgt-x"
                  title={t("scan.remove")}
                  onClick={() => removePrivate(p.path)}
                >
                  ✕
                </button>
              </div>
            ))}
            {privates.length === 0 && <span className="muted small">-</span>}
          </div>
        </div>
      </div>

      {/* Compact status when the scan modal was dismissed mid-run. */}
      {running && !scanOpen && (
        <div className="panel">
          <div className="panel-head">
            {paused ? t("scan.paused") : t("scan.scanning")}
            <span className="count">
              {progress ? `${progress.dirs_scanned} dirs` : ""}
            </span>
            <span className="spacer" />
            <button className="btn" onClick={() => setScanOpen(true)}>
              {t("scan.showProgress")}
            </button>
            <button className="btn" onClick={togglePause}>
              {paused ? t("scan.resume") : t("scan.pause")}
            </button>
            <button className="btn danger" onClick={cancel}>
              {t("scan.cancel")}
            </button>
          </div>
        </div>
      )}

      {!running && progress && (
        <div className="panel">
          <div className="panel-head">
            {progress.cancelled ? t("scan.cancelled") : t("scan.done")}
            <span className="spacer" />
            {progress.cancelled ? (
              <button className="btn primary" onClick={() => start(true)}>
                {t("scan.resumeScan")}
              </button>
            ) : (
              <>
                {portableCandidates.length > 0 && (
                  <button className="btn" onClick={() => setFindOpen(true)}>
                    {t("scan.helpFind")} ({portableCandidates.length})
                  </button>
                )}
                <button className="btn" onClick={() => start()}>
                  {t("scan.rescan")}
                </button>
              </>
            )}
          </div>
          <div className="panel-body">
            {progressBody}
            {portableCandidates.length > 0 && (
              <>
                <div className="modal-sec" style={{ marginTop: 10 }}>
                  {t("scan.portableCandidates")}
                </div>
                {portableCandidates.slice(0, 8).map((f) => (
                  <div className="check" key={f.path}>
                    <span className="mono">{f.path}</span>
                    <button
                      className="btn"
                      style={{ padding: "0 8px", fontSize: 11 }}
                      onClick={() => addCandidate(f)}
                    >
                      {t("scan.add")}
                    </button>
                  </div>
                ))}
                {portableCandidates.length > 8 && (
                  <div className="muted" style={{ fontSize: 11 }}>
                    +{portableCandidates.length - 8} {t("common.more")}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {view === "flat" ? (
        <DataTable
          tableId="scan_results"
          title={
            report
              ? `${t("scan.results")} (${topCount})`
              : t("scan.results")
          }
          columns={fCols}
          tabs={scopeTabs}
          activeTab={activeScope}
          onTabChange={setScope}
          rows={scopeRows}
          rowKey={(r) => r.path}
          treeParent={flatMode ? undefined : tree.parentOf}
          tooltips={settings.tooltips}
          selection={scanBulk.selection}
          onSelectionChange={scanBulk.onSelectionChange}
          contextMenu={scanBulk.contextMenu}
          onRowDblClick={setDetail}
          rowClassName={(r) => (r.is_new ? "is-new" : undefined)}
          headCenter={searchBox}
          headExtra={
            <>
              {subToggle}
              <button className="btn" onClick={() => setView("owner")}>
                {t("scan.groupByOwner")}
              </button>
              {newToggle}
              {hiddenToggle}
            </>
          }
          style={{ flex: 1 }}
        />
      ) : (
        <div className="panel" style={{ flex: 1, minHeight: 0 }}>
          <div className="panel-head">
            {t("scan.results")} ({scopeRows.length})
            {newToggle}
            {hiddenToggle}
            <span className="spacer" />
            {searchBox}
            <span className="spacer" />
            {subToggle}
            <button className="btn" onClick={() => setView("flat")}>
              {t("scan.viewFlat")}
            </button>
          </div>
          <Tabs tabs={scopeTabs} active={activeScope} onChange={setScope} />
          <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
            {ownerGroups.map((g) => {
              const open = openGroups.has(g.owner);
              return (
                <div key={g.owner}>
                  <div
                    className="og-head"
                    onClick={() => {
                      setOpenGroups((prev) => {
                        const next = new Set(prev);
                        if (next.has(g.owner)) next.delete(g.owner);
                        else next.add(g.owner);
                        return next;
                      });
                    }}
                  >
                    <span style={{ width: 14 }}>{open ? "▾" : "▸"}</span>
                    <span>{g.owner}</span>
                    <span className="muted">
                      {g.count} {t("table.folders").toLowerCase()}
                    </span>
                    <span className="spacer" />
                    <span className="num">{fmtBytes(g.bytes)}</span>
                  </div>
                  {open &&
                    g.rows.map((f) => (
                      <div
                        className="og-row"
                        key={f.path}
                        onDoubleClick={() => setDetail(f)}
                        onContextMenu={(e) => {
                          const items = pathContextMenu(t, fCols, {
                            info: setDetail,
                            portable: true,
                            browse: setBrowse,
                            onChanged: reload,
                          })(f, null);
                          if (items?.length) {
                            e.preventDefault();
                            setGctx({ x: e.clientX, y: e.clientY, items });
                          }
                        }}
                      >
                        <span
                          className="mono"
                          style={{ flex: 1 }}
                          title={f.path}
                        >
                          {f.name}
                          <span className="muted"> — {f.path}</span>
                        </span>
                        <span
                          className="num"
                          style={{ width: 80, textAlign: "right" }}
                        >
                          {fmtBytes(f.size_bytes)}
                        </span>
                        <span
                          className="muted"
                          style={{ width: 100, fontSize: 11 }}
                        >
                          {fmtDate(f.modified_at)}
                        </span>
                      </div>
                    ))}
                </div>
              );
            })}
            {ownerGroups.length === 0 && (
              <div className="empty-state">{t("scan.noResults")}</div>
            )}
          </div>
        </div>
      )}
      <ContextMenu state={gctx} onClose={() => setGctx(null)} />
      <DetailsModal
        entry={detail}
        onClose={() => setDetail(null)}
        onChanged={reload}
      />
      <FolderBrowser root={browse} onClose={() => setBrowse(null)} />

      {/* "Help to find": identify portable/unregistered folders - per-item
          web search (opens the browser) and one-click registration. */}
      {findOpen && (
        <div className="modal-backdrop" onClick={() => setFindOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              {t("scan.helpFind")}
              <span className="spacer" />
              <button className="btn" onClick={() => setFindOpen(false)}>
                ✕
              </button>
            </div>
            <div className="modal-body">
              <div className="muted" style={{ marginBottom: 8 }}>
                {t("scan.helpFindHint")}
                {identifying && ` ${t("scan.identifying")}`}
              </div>
              {portableCandidates.length === 0 && (
                <div className="empty-state">{t("scan.noCandidates")}</div>
              )}
              {portableCandidates.map((f) => {
                const id = ids[f.path.toLowerCase()];
                const label = id?.product_name || f.name;
                return (
                  <div className="check" key={f.path}>
                    <span className="mono" title={f.path}>
                      {label}
                      <span
                        className="muted"
                        style={{
                          margin: "0 6px",
                          fontSize: 10,
                          color: id?.kind === "game" ? "var(--accent)" : undefined,
                        }}
                      >
                        [{id?.kind === "game" ? t("scan.asGame") : t("apps.portable")}]
                      </span>
                      {id?.publisher && (
                        <span className="muted">{id.publisher} · </span>
                      )}
                      <span className="muted">{f.path}</span>
                    </span>
                    <button
                      className="btn"
                      style={{ padding: "0 8px", fontSize: 11 }}
                      onClick={() =>
                        openExternal(
                          `https://www.bing.com/search?q=${encodeURIComponent(
                            `${label} ${id?.publisher ?? ""} windows program`,
                          )}`,
                        )
                      }
                    >
                      {t("scan.searchWeb")}
                    </button>
                    <button
                      className="btn"
                      style={{ padding: "0 8px", fontSize: 11 }}
                      onClick={() => addCandidate(f)}
                    >
                      {t("scan.add")}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="modal-foot">
              <button
                className="btn primary"
                disabled={portableCandidates.length === 0}
                onClick={async () => {
                  for (const f of portableCandidates) {
                    await markIdentifiedApp(f, ids[f.path.toLowerCase()]);
                  }
                  reload();
                }}
              >
                {t("scan.addAll")} ({portableCandidates.length})
              </button>
              <button className="btn" onClick={() => setFindOpen(false)}>
                {t("common.close")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Scan progress lives in an in-app modal while running. */}
      {scanOpen && running && (
        <div className="modal-backdrop" onClick={() => setScanOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              {paused ? t("scan.paused") : t("scan.scanning")}
              <span className="spacer" />
              <button className="btn" onClick={() => setScanOpen(false)}>
                ✕
              </button>
            </div>
            <div className="modal-body">{progressBody}</div>
            <div className="modal-foot">
              <button className="btn primary" onClick={togglePause}>
                {paused ? t("scan.resume") : t("scan.pause")}
              </button>
              <button className="btn danger" onClick={cancel}>
                {t("scan.cancel")}
              </button>
            </div>
          </div>
        </div>
      )}

      {folderOpen && (
        <div className="modal-backdrop" onClick={() => setFolderOpen(false)}>
          <div
            className={"modal" + (fPrivate ? " private-modal" : "")}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              {fPrivate ? t("scan.addPrivate") : t("scan.addCustom")}
              <button className="btn" onClick={() => setFolderOpen(false)}>
                ✕
              </button>
            </div>
            <div className="modal-body">
              <div className="filter-row">
                <input
                  className="input grow"
                  placeholder="D:\Games\MyGame"
                  value={fPath}
                  onChange={(e) => setFPath(e.target.value)}
                />
                <button
                  className="btn"
                  disabled={!isTauri}
                  onClick={async () => {
                    const p = await openDialog({ directory: true });
                    if (typeof p === "string") setFPath(p);
                  }}
                >
                  {t("scan.browse")}
                </button>
              </div>
              <div className="modal-sec">{t("scan.addAs")}</div>
              <div className="filter-row">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={fTarget}
                    disabled={fPrivate}
                    onChange={(e) => setFTarget(e.target.checked)}
                  />
                  {t("scan.asFolder")}
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={fApp}
                    disabled={fPrivate}
                    onChange={(e) => setFApp(e.target.checked)}
                  />
                  {t("scan.asApp")}
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={fGame}
                    disabled={fPrivate}
                    onChange={(e) => setFGame(e.target.checked)}
                  />
                  {t("scan.asGame")}
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={fPrivate}
                    onChange={(e) => {
                      setFPrivate(e.target.checked);
                      if (e.target.checked) {
                        setFTarget(false);
                        setFApp(false);
                        setFGame(false);
                      }
                    }}
                  />
                  {t("scan.asPrivate")}
                </label>
              </div>
              {!fPrivate && (fApp || fGame) && (
                <>
                  <input
                    className="input"
                    style={{ marginTop: 8 }}
                    placeholder={t("scan.customName")}
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                  />
                  <input
                    className="input"
                    style={{ marginTop: 6 }}
                    placeholder={t("table.publisher")}
                    value={fOwner}
                    onChange={(e) => setFOwner(e.target.value)}
                  />
                </>
              )}
              {!fPrivate && (
                <input
                  className="input"
                  style={{ marginTop: 6 }}
                  placeholder={t("detail.note")}
                  value={fNote}
                  onChange={(e) => setFNote(e.target.value)}
                />
              )}
              {fPrivate && (
                <div className="muted" style={{ marginTop: 8, fontSize: 11 }}>
                  {t("scan.privateNote")}
                </div>
              )}
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setFolderOpen(false)}>
                {t("detail.close")}
              </button>
              <button
                className="btn primary"
                onClick={addFolder}
                disabled={!fPath.trim() || (!fPrivate && !fTarget && !fApp && !fGame)}
              >
                {fPrivate ? t("scan.add") : t("scan.scanAndAdd")}
              </button>
            </div>
          </div>
        </div>
      )}

      {deniedOpen && report && report.denied_paths.length > 0 && (
        <div className="modal-backdrop" onClick={() => setDeniedOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              {t("scan.deniedTitle")}
              <button className="btn" onClick={() => setDeniedOpen(false)}>
                ✕
              </button>
            </div>
            <div className="modal-body">
              <div className="table-wrap" style={{ maxHeight: 400 }}>
                <table className="dtable">
                  <tbody>
                    {report.denied_paths.map((p) => (
                      <tr key={p}>
                        <td>
                          <span className="path">{p}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setDeniedOpen(false)}>
                {t("detail.close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
