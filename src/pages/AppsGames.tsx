import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { FolderEntry, InstalledApp, PortableFound, ScanReport } from "../types";
import {
  discoverPortables,
  onlineIdentify,
  getLastReport,
  getRegistryOrphans,
  getSetting,
  identifyFolders,
  type FolderIdentity,
  isStructuralFolder,
  isTauri,
  listInstalledApps,
  listLauncherGames,
  listStoreApps,
  parentOf,
  setSetting,
  folderSizes,
  isInstallerArea,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { DetailsModal } from "../components/DetailsModal";
import { UninstallDialog } from "../components/UninstallDialog";
import {
  appColumns,
  appContextMenu,
  folderColumns,
  pathContextMenu,
} from "../lib/columns";

const PORTABLE_KEY = "portableRoots";
const CUSTOM_APPS_KEY = "customApps";
type Tab =
  | "installed"
  | "windows"
  | "games"
  | "pgames"
  | "portable"
  | "leftovers"
  | "regleft";

export interface CustomApp {
  path: string;
  name?: string;
  type: "program" | "game" | "portable";
  publisher?: string;
  note?: string;
  /** Known data roots the user attached to this app. */
  appdata_path?: string;
  documents_path?: string;
}

function customAppEntry(c: CustomApp): FolderEntry {
  const base = { ...portableEntry(c.path), name: c.name || portableEntry(c.path).name };
  base.detected_type =
    c.type === "game"
      ? "custom_game"
      : c.type === "portable"
        ? "portable_app"
        : "custom_app";
  base.owner_app = c.name || base.name;
  base.owner_source = "user_label";
  base.note = c.note ?? null;
  return base;
}

/** Row stub for a launcher-known game that was not scanned yet. */
function launcherGameEntry(g: InstalledApp): FolderEntry {
  const base = portableEntry(g.install_location!);
  base.name = g.name;
  base.detected_type = "game_launcher";
  base.owner_app = g.name;
  base.owner_source = "launcher";
  base.confidence = 90;
  return base;
}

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
  const [launcherGames, setLauncherGames] = useState<InstalledApp[]>([]);
  const [regOrphans, setRegOrphans] = useState<InstalledApp[] | null>(null);
  const [uninst, setUninst] = useState<InstalledApp | null>(null);
  const [found, setFound] = useState<PortableFound[]>([]);
  const [identifying, setIdentifying] = useState(false);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [portable, setPortable] = useState<string[]>([]);
  const [portableInput, setPortableInput] = useState("");
  const [tab, setTab] = useState<Tab>("installed");
  // Installed-tab filters: programs with a folder / registry-only
  // entries (no install folder) / games. Persisted as "1"/"0".
  const [showProg, setShowProg] = useState(true);
  const [showReg, setShowReg] = useState(true);
  const [showGames, setShowGames] = useState(false);
  const [detail, setDetail] = useState<FolderEntry | InstalledApp | null>(null);
  const [customApps, setCustomApps] = useState<CustomApp[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [aPath, setAPath] = useState("");
  const [aType, setAType] = useState<CustomApp["type"]>("game");
  const [aName, setAName] = useState("");
  const [aPub, setAPub] = useState("");
  const [aNote, setANote] = useState("");
  const [aAppData, setAAppData] = useState("");
  const [aDocs, setADocs] = useState("");
  const [aIdent, setAIdent] = useState<FolderIdentity | null>(null);
  const [aBusy, setABusy] = useState(false);
  const [aSugs, setASugs] = useState<{
    appdata: FolderEntry[];
    documents: FolderEntry[];
  }>({ appdata: [], documents: [] });

  useEffect(() => {
    listInstalledApps().then(setApps);
    listStoreApps().then(setStoreApps);
    listLauncherGames().then(setLauncherGames);
    getRegistryOrphans().then(setRegOrphans);
    getLastReport().then(setReport);
    // Unregistered apps/games in X:\Games, X:\Portable, ... + user roots,
    // then a quiet background online lookup for weakly identified ones.
    discoverPortables()
      .then(async (list) => {
        setFound(list);
        const weak = list.filter((f) => f.confidence < 60 || f.via === "none");
        if (weak.length === 0) return;
        setIdentifying(true);
        try {
          const hits = await onlineIdentify(weak.map((w) => w.folder));
          if (hits.length === 0) return;
          const byQ = new Map(hits.map((h) => [h.query, h]));
          setFound((prev) =>
            prev.map((f) => {
              const h = byQ.get(f.folder);
              if (!h || h.kind === "unknown" || !h.title) return f;
              return {
                ...f,
                name: h.title,
                is_game: h.kind === "game" ? true : f.is_game,
                via: h.source,
                confidence: Math.max(f.confidence, h.confidence),
              };
            }),
          );
        } finally {
          setIdentifying(false);
        }
      })
      .catch(() => {});
    getSetting("apps.filter").then((v) => {
      if (!v) return;
      const [p, r, g] = v.split("");
      setShowProg(p !== "0");
      setShowReg(r !== "0");
      setShowGames(g === "1");
    });
    getSetting(PORTABLE_KEY).then((v) => {
      try {
        const list = v ? (JSON.parse(v) as string[]) : [];
        setPortable(Array.isArray(list) ? list : []);
      } catch {
        setPortable([]);
      }
    });
    getSetting(CUSTOM_APPS_KEY).then((v) => {
      try {
        const list = v ? (JSON.parse(v) as CustomApp[]) : [];
        if (Array.isArray(list)) setCustomApps(list);
      } catch { /* ignore */ }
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

  const folders = useMemo(() => report?.folders ?? [], [report]);
  const nrm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  // A registered "game" that holds other games (C:\Games) or has a
  // generic name is a library folder, not a game.
  const isLibrary = (c: CustomApp) => {
    const p = nrm(c.path);
    const name = (c.name || p.split(/[\\/]/).pop() || "").toLowerCase();
    return (
      /^(games?|spēles|игры|steamlibrary|steamapps|common|library|gog games|epic games)$/.test(name) ||
      customApps.some((o) => o !== c && nrm(o.path).startsWith(p + "\\")) ||
      launcherGames.some((g) => g.install_location && nrm(g.install_location).startsWith(p + "\\"))
    );
  };
  const customGames = customApps.filter((c) => c.type === "game" && !isLibrary(c));
  const libraryNames = new Set(
    customApps
      .filter((c) => c.type === "game" && isLibrary(c))
      .map((c) => (c.name || nrm(c.path).split(/[\\/]/).pop() || "").toLowerCase()),
  );
  // Names of user-registered games - scanned children get this owner via
  // install-location matching and count as games too. Launcher-known
  // games (Steam/Epic) count the same way.
  const gameNames = new Set(
    [
      ...customGames
        .map(
          (c) =>
            c.name ||
            c.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ||
            "",
        ),
      ...launcherGames.map((g) => g.name),
      ...(apps ?? []).filter((a) => a.is_game).map((a) => a.name),
    ]
      .map((s) => s.toLowerCase())
      .filter((s) => !libraryNames.has(s)),
  );
  // Registry-installed games (GOG/Ubisoft/standalone installers...) shown
  // in the Games tab like launcher games.
  const registryGames = (apps ?? []).filter(
    (a) => a.is_game && a.install_location,
  );
  const foundNorm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  const normPath = foundNorm;
  const foundEntry = (f: PortableFound): FolderEntry => {
    const e = portableEntry(f.path);
    e.name = f.name;
    e.owner_app = f.name;
    e.owner_source = "portable";
    e.detected_type = f.is_game ? "portable_game" : "portable_app";
    // Discovery skips full-tree walks (slow on big libraries); the last
    // scan usually has the measured size.
    e.size_bytes =
      f.size_bytes ||
      folders.find((x) => foundNorm(x.path) === foundNorm(f.path))?.size_bytes ||
      0;
    e.confidence = f.confidence;
    e.note = f.main_exe ? `${f.main_exe} · ${t("apps.autoFound")}` : t("apps.autoFound");
    return e;
  };
  // Paths that have listed children = containers; the container itself is
  // not a "game", its contents are.
  const hasListedChildren = new Set(
    folders.map((f) => f.parent_path.toLowerCase()),
  );
  // Games tab = installed/registered games only: folders owned by a known
  // (registry/launcher/custom) game, plus user-registered games and
  // launcher stubs. Scanned game dirs with no known owner live in the
  // Portable games tab instead.
  const gameRowsRaw = [
    ...folders.filter(
      (f) =>
        f.exists !== false &&
        !f.is_ignored &&
        !f.is_container &&
        (f.detected_type === "custom_game" ||
          f.owner_source === "launcher" ||
          (f.owner_app != null && gameNames.has(f.owner_app.toLowerCase()))) &&
        !/appdata|programdata/i.test(f.path) &&
        !(report?.targets ?? []).some((x) => normPath(x) === normPath(f.path)),
    ),
    // Manually added games always appear, even before a rescan - unless
    // the folder turned out to be a container with listed children.
    ...customGames
      .map(customAppEntry)
      .filter((e) => !folders.some((f) => normPath(f.path) === normPath(e.path))),
    // Launcher-known games (Steam/Epic) appear even before their install
    // dir lands in a scan report.
    ...[...launcherGames, ...registryGames]
      .filter((g) => !!g.install_location)
      .map(launcherGameEntry),
  ];
  // One row per game: same folder listed twice ("D:\Games\Stray" and
  // "D:\Games\Stray\") keeps the scanned row; sub-folders of a game
  // (Witcher 3\content, \dlc...) are part of that game, not games.
  const gameRows = (() => {
    const seen = new Set<string>();
    const uniq = gameRowsRaw.filter((r) => {
      const k = normPath(r.path);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const keys = uniq.map((r) => normPath(r.path));
    return uniq.filter((r) => {
      const k = normPath(r.path);
      return !keys.some((o) => o !== k && k.startsWith(o + "\\"));
    });
  })();
  // Leftovers: ownerless lookalikes in AppData/ProgramData - never
  // structural containers, never owned app data.
  const leftoverRows = folders.filter(
    (f) =>
      f.exists !== false &&
      !f.owner_app &&
      !f.is_ignored &&
      !f.is_container &&
      f.risk !== "red" &&
      !isStructuralFolder(f.path, report?.targets ?? []) &&
      (["app_data", "unknown", "portable_app"].includes(f.detected_type) ||
        f.detected_type.includes("game") ||
        f.detected_type.includes("save")) &&
      /appdata|programdata/i.test(f.path),
  );
  // Portable games = scanned folders that look like games (game markers,
  // LocalLow/save patterns) but are not owned by any installed/launcher
  // game - standalone or disc-installed titles.
  const scannedPgames = folders.filter(
    (f) =>
      f.exists !== false &&
      !f.is_ignored &&
      !f.is_container &&
      (f.detected_type.includes("game") || f.detected_type.includes("save")) &&
      !(f.owner_app && gameNames.has(f.owner_app.toLowerCase())) &&
      f.owner_source !== "launcher" &&
      !/appdata|programdata/i.test(f.path),
  );
  const pgameRows = [
    // Discovered entries replace their scanned twin (better name/kind).
    ...scannedPgames.filter(
      (f) => !found.some((x) => x.is_game && foundNorm(x.path) === foundNorm(f.path)),
    ),
    ...found.filter((f) => f.is_game).map(foundEntry),
  ];
  // Portable tab = user-added roots + user-registered non-game apps merged
  // with scanned `portable_app` entries (folders with app markers that
  // are not registry-installed).
  const byPath = new Map(folders.map((f) => [f.path.toLowerCase(), f]));
  const portableNorm = new Set(
    portable.map((p) => p.replace(/[\\/]+$/, "").toLowerCase()),
  );
  // Measured sizes from the last scan fill in the often-missing (or
  // stale) registry EstimatedSize for installed apps.
  const byNormPath = new Map(folders.map((f) => [normPath(f.path), f]));
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const enrichedApps = useMemo(
    () =>
      (apps ?? []).map((a) => {
        const m = a.install_location
          ? byNormPath.get(normPath(a.install_location))
          : undefined;
        const measured = a.install_location ? sizes[normPath(a.install_location)] ?? 0 : 0;
        const best = Math.max(m?.size_bytes ?? 0, measured);
        return best > (a.estimated_size_bytes ?? 0) ? { ...a, estimated_size_bytes: best } : a;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [apps, folders, sizes],
  );
  const portableRowsRaw = [
    ...portable.map(
      (p) =>
        byPath.get(p.replace(/[\\/]+$/, "").toLowerCase()) ?? portableEntry(p),
    ),
    ...customApps
      .filter((c) => c.type !== "game")
      .map(customAppEntry)
      .filter(
        (e) =>
          !portableNorm.has(e.path.toLowerCase()) &&
          !folders.some((f) => f.path.toLowerCase() === e.path.toLowerCase()) &&
          !hasListedChildren.has(e.path.toLowerCase()),
      ),
    ...folders.filter(
      (f) =>
        f.exists !== false &&
        !f.is_ignored &&
        !f.is_container &&
        f.detected_type === "portable_app" &&
        !portableNorm.has(f.path.toLowerCase()) &&
        !found.some((x) => foundNorm(x.path) === foundNorm(f.path)),
    ),
    ...found
      .filter(
        (f) =>
          !f.is_game &&
          !portableNorm.has(foundNorm(f.path)) &&
          !customApps.some((c) => foundNorm(c.path) === foundNorm(f.path)),
      )
      .map(foundEntry),
  ].filter(
    // Installer areas are not portable unless the user added that root.
    (r) => !isInstallerArea(r.path) || portableNorm.has(normPath(r.path)),
  );

  // Measured sizes for rows the scan did not size (registry EstimatedSize
  // missing, folders deeper than the scan listed). Measured in the
  // background in batches; cached by the backend.
  const withSize = <T extends FolderEntry>(rows: T[]): T[] =>
    rows.map((r) => {
      const v = sizes[normPath(r.path)];
      return v && v > r.size_bytes ? { ...r, size_bytes: v } : r;
    });
  const portableRows = withSize(portableRowsRaw);

  // What still has no size: install folders and listed game/app folders.
  const unsized = [
    ...(apps ?? []).filter((a) => a.install_location && !a.estimated_size_bytes).map((a) => a.install_location!),
    ...(storeApps ?? []).filter((a) => a.install_location && !a.estimated_size_bytes).map((a) => a.install_location!),
    ...[...gameRows, ...pgameRows, ...portableRowsRaw].filter((r) => r.size_bytes === 0).map((r) => r.path),
  ]
    .filter((x) => x && !(normPath(x) in sizes))
    .filter((x, i, arr) => arr.indexOf(x) === i);
  const unsizedKey = unsized.slice(0, 400).join("|");
  useEffect(() => {
    if (!unsizedKey) return;
    let stop = false;
    (async () => {
      const list = unsizedKey.split("|");
      for (let i = 0; i < list.length && !stop; i += 25) {
        const chunk = list.slice(i, i + 25);
        const got = await folderSizes(chunk).catch(() => ({}) as Record<string, number>);
        if (stop) return;
        setSizes((prev) => {
          const next = { ...prev };
          // Mark every asked path so it is not asked again (0 = unreadable).
          for (const c of chunk) next[normPath(c)] = 0;
          for (const [k, v] of Object.entries(got)) next[normPath(k)] = v;
          return next;
        });
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unsizedKey]);
  const storeSized = (storeApps ?? []).map((a) => {
    const v = a.install_location ? sizes[normPath(a.install_location)] : 0;
    return v && v > (a.estimated_size_bytes ?? 0) ? { ...a, estimated_size_bytes: v } : a;
  });

  const newGameNames = new Set(
    [...(apps ?? []), ...launcherGames]
      .filter((a) => a.is_new)
      .map((a) => a.name.toLowerCase()),
  );
  const gameIsNew = (r: FolderEntry) =>
    !!r.is_new || newGameNames.has((r.owner_app ?? r.name).toLowerCase());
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
  const appMenu = appContextMenu(t, aCols, { info: setDetail, uninstall: setUninst });
  // Folder rows (games / portable): find the installed record behind the
  // row, or build one from the folder so leftovers can still be searched.
  const allApps = [...(apps ?? []), ...launcherGames];
  const appForRow = (r: FolderEntry): InstalledApp => {
    const p = foundNorm(r.path);
    const hit =
      allApps.find((x) => x.install_location && foundNorm(x.install_location) === p) ??
      (r.owner_app
        ? allApps.find((x) => x.name.toLowerCase() === r.owner_app!.toLowerCase())
        : undefined);
    return (
      hit ?? {
        name: r.owner_app || r.name,
        publisher: null,
        version: null,
        install_location: r.path,
        uninstall_command: null,
        estimated_size_bytes: r.size_bytes,
        registry_key: null,
        install_date: null,
        kind: "portable",
      }
    );
  };
  const uninstRow = (r: FolderEntry) => setUninst(appForRow(r));
  const appStoreMenu = appContextMenu(t, aStoreCols, { info: setDetail });
  const reload = useCallback(() => getLastReport().then(setReport), []);

  // ---------- Add game/app dialog ----------

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

  const closeAdd = useCallback(() => {
    setAddOpen(false);
    setAPath("");
    setAName("");
    setAPub("");
    setANote("");
    setAAppData("");
    setADocs("");
    setAIdent(null);
    setABusy(false);
    setASugs({ appdata: [], documents: [] });
  }, []);

  /**
   * Identifies the picked folder (exe VERSIONINFO, manifests) and looks
   * for already-scanned AppData/Documents folders that belong to it.
   * Confident owner/name matches fill the fields; weaker hits are shown
   * as clickable suggestions.
   */
  const probeFolder = useCallback(
    async (raw: string) => {
      const path = raw.trim();
      setAIdent(null);
      setASugs({ appdata: [], documents: [] });
      if (!path || !isTauri) return;
      setABusy(true);
      try {
        const [id] = await identifyFolders([path]);
        if (id) {
          setAIdent(id);
          if (id.product_name) setAName(id.product_name);
          if (id.publisher) setAPub(id.publisher);
          setAType(id.kind === "game" ? "game" : "portable");
        }
        const base =
          path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
        const cands = [norm(id?.product_name ?? ""), norm(base)].filter(
          (s) => s.length >= 3,
        );
        if (cands.length === 0) return;
        const isAppdata = (x: string) => /\\appdata\\|\\programdata/i.test(x);
        const isDocs = (x: string) =>
          /\\documents|\\my games|\\saved games/i.test(x);
        const scored = folders
          .filter(
            (f) => f.path.toLowerCase() !== path.toLowerCase() && !f.is_container,
          )
          .map((f) => {
            const fn = norm(f.name);
            const own = norm(f.owner_app ?? "");
            let score = 0;
            for (const c of cands) {
              if (own === c) score = Math.max(score, 100);
              if (fn === c) score = Math.max(score, 80);
              else if (
                fn.length >= 4 &&
                c.length >= 4 &&
                (fn.includes(c) || c.includes(fn))
              )
                score = Math.max(score, 60);
            }
            return { f, score };
          })
          .filter((x) => x.score >= 60);
        const appdataSugs = scored
          .filter((x) => isAppdata(x.f.path))
          .sort((a, b) => b.score - a.score);
        const docSugs = scored
          .filter((x) => isDocs(x.f.path))
          .sort((a, b) => b.score - a.score);
        setASugs({
          appdata: appdataSugs.slice(0, 4).map((x) => x.f),
          documents: docSugs.slice(0, 4).map((x) => x.f),
        });
        const auto = appdataSugs.find((x) => x.score >= 80)?.f.path;
        const doc = docSugs.find((x) => x.score >= 80)?.f.path;
        if (auto) setAAppData(auto);
        if (doc) setADocs(doc);
      } finally {
        setABusy(false);
      }
    },
    [folders],
  );

  /** Opens the add dialog, optionally prefilled with a scanned path. */
  const openAdd = useCallback(
    (path?: string) => {
      setAddOpen(true);
      setAPath("");
      setAName("");
      setAPub("");
      setANote("");
      setAAppData("");
      setADocs("");
      setAIdent(null);
      setASugs({ appdata: [], documents: [] });
      if (path) {
        setAPath(path);
        void probeFolder(path);
      }
    },
    [probeFolder],
  );

  const relatedFor = useCallback(
    (name: string) => {
      const rows = folders.filter((f) => f.owner_app === name);
      // User-registered data roots (AppData/Documents fields) show up even
      // before a rescan lists them.
      const ca = customApps.find(
        (c) =>
          (
            c.name ||
            c.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ||
            ""
          ).toLowerCase() === name.toLowerCase(),
      );
      for (const p of [ca?.appdata_path, ca?.documents_path]) {
        if (!p) continue;
        const np = p.replace(/[\\/]+$/, "").toLowerCase();
        if (
          !rows.some(
            (r) => r.path.replace(/[\\/]+$/, "").toLowerCase() === np,
          )
        ) {
          rows.push(portableEntry(p));
        }
      }
      return rows;
    },
    [folders, customApps],
  );

  const isRegOnly = (x: InstalledApp) => x.kind === "desktop" && !x.install_location;
  const installedRows = enrichedApps.filter((x) =>
    x.is_game ? showGames : isRegOnly(x) ? showReg : showProg,
  );
  const setFilter = (p: boolean, r: boolean, g: boolean) => {
    setShowProg(p);
    setShowReg(r);
    setShowGames(g);
    setSetting("apps.filter", `${p ? 1 : 0}${r ? 1 : 0}${g ? 1 : 0}`);
  };
  const filterBox = (
    <span className="row" style={{ gap: 10, alignItems: "center" }}>
      <label className="row" style={{ gap: 4 }} title={t("apps.fltProgHint")}>
        <input type="checkbox" checked={showProg} onChange={(e) => setFilter(e.target.checked, showReg, showGames)} />
        {t("apps.fltProg")} ({enrichedApps.filter((x) => !x.is_game && !isRegOnly(x)).length})
      </label>
      <label className="row" style={{ gap: 4 }} title={t("apps.fltRegHint")}>
        <input type="checkbox" checked={showReg} onChange={(e) => setFilter(showProg, e.target.checked, showGames)} />
        {t("apps.fltReg")} ({enrichedApps.filter((x) => !x.is_game && isRegOnly(x)).length})
      </label>
      <label className="row" style={{ gap: 4 }}>
        <input type="checkbox" checked={showGames} onChange={(e) => setFilter(showProg, showReg, e.target.checked)} />
        {t("apps.games")} ({enrichedApps.filter((x) => x.is_game).length})
      </label>
    </span>
  );
  const tabs = [
    {
      id: "installed",
      label: t("apps.installed"),
      count: installedRows.length,
    },
    { id: "windows", label: t("apps.store"), count: storeApps?.length ?? 0 },
    { id: "games", label: t("apps.games"), count: gameRows.length },
    { id: "pgames", label: t("apps.pgames"), count: pgameRows.length },
    { id: "portable", label: t("apps.portable"), count: portableRows.length },
    { id: "leftovers", label: t("apps.leftovers"), count: leftoverRows.length },
    { id: "regleft", label: t("apps.regleft"), count: regOrphans?.length ?? 0 },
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

  const newApps = (apps ?? []).filter((x) => x.is_new).length;
  return (
    <>
      {newApps > 0 && <div className="page-note">{t("apps.newCount", { n: newApps })}</div>}

      {tab === "installed" && (
        <TableShell
          {...shellBase}
          tableId="apps_installed"
          columns={aCols}
          rows={installedRows}
          headExtra={filterBox}
          rowKey={(r) => r.name + (r.registry_key ?? "")}
          rowClassName={(r) =>
            r.is_new
              ? "is-new"
              : r.kind === "desktop" && !r.install_location
                ? "is-registry"
                : undefined
          }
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
          rows={storeSized}
          rowKey={(r) => r.name + "|" + (r.install_location ?? "")}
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
          rows={withSize(gameRows)}
          rowKey={(r) => r.path}
          rowClassName={(r) => (gameIsNew(r) ? "is-new" : undefined)}
          contextMenu={pathContextMenu(t, fCols, { info: setDetail, uninstall: uninstRow })}
          onRowDblClick={setDetail}
          emptyText={t("apps.gamesEmpty")}
          headExtra={
            <>
              <span className="spacer" />
              <button className="btn" onClick={() => openAdd()}>
                {t("apps.addGame")}
              </button>
            </>
          }
        />
      )}
      {tab === "pgames" && (
        <TableShell
          {...shellBase}
          tableId="apps_pgames"
          columns={fCols}
          rows={withSize(pgameRows)}
          rowKey={(r) => r.path}
          contextMenu={pathContextMenu(t, fCols, {
            info: setDetail,
            labels: true,
            register: (r) => openAdd(r.path),
            onChanged: reload,
            uninstall: uninstRow,
          })}
          onRowDblClick={setDetail}
          emptyText={identifying ? t("apps.identifying") : t("apps.pgamesEmpty")}
          info={t("apps.pgamesHint")}
        />
      )}
      {tab === "portable" && (
        <TableShell
          {...shellBase}
          tableId="apps_portable"
          columns={fCols}
          rows={portableRows}
          rowKey={(r) => r.path}
          contextMenu={pathContextMenu(t, fCols, {
            info: setDetail,
            register: (r) => openAdd(r.path),
            uninstall: uninstRow,
          })}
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
      {tab === "regleft" && (
        <TableShell
          {...shellBase}
          tableId="apps_regleft"
          columns={aCols}
          rows={regOrphans ?? []}
          rowKey={(r) => r.registry_key ?? r.name}
          contextMenu={appContextMenu(t, aCols, { info: setDetail })}
          onRowDblClick={setDetail}
          emptyText={
            regOrphans === null ? t("apps.loading") : t("apps.regleftEmpty")
          }
          info={t("apps.regleftInfo")}
        />
      )}
      <UninstallDialog
        app={uninst}
        onClose={() => setUninst(null)}
        onDone={() => {
          listInstalledApps().then(setApps);
          listLauncherGames().then(setLauncherGames);
          discoverPortables().then(setFound).catch(() => {});
          reload();
        }}
      />
      <DetailsModal
        entry={detail}
        related={
          detail
            ? "path" in detail
              ? relatedFor(detail.owner_app ?? detail.name).filter(
                  (r) => r.path !== detail.path,
                )
              : relatedFor(detail.name)
            : undefined
        }
        onClose={() => setDetail(null)}
        onChanged={reload}
      />

      {addOpen && (
        <div className="modal-backdrop" onClick={closeAdd}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">{t("apps.addGame")}</div>
            <div className="modal-body">
              <div className="filter-row">
                <input
                  className="input grow"
                  placeholder="D:\\Games\\MyGame"
                  value={aPath}
                  onChange={(e) => setAPath(e.target.value)}
                  onBlur={() => void probeFolder(aPath)}
                  onKeyDown={(e) =>
                    e.key === "Enter" && void probeFolder(aPath)
                  }
                />
                <button
                  className="btn"
                  disabled={!isTauri}
                  onClick={async () => {
                    const p = await openDialog({ directory: true });
                    if (typeof p === "string") {
                      setAPath(p);
                      void probeFolder(p);
                    }
                  }}
                >
                  {t("scan.browse")}
                </button>
              </div>
              {(aBusy || aIdent) && (
                <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                  {aBusy
                    ? t("apps.identifying")
                    : aIdent &&
                      t("apps.identifiedVia", {
                        via: aIdent.via,
                        confidence: aIdent.confidence,
                      }) +
                        (aIdent.main_exe ? ` · ${aIdent.main_exe}` : "")}
                </div>
              )}
              <div className="modal-sec">{t("apps.addType")}</div>
              <div className="filter-row">
                {(["program", "game", "portable"] as const).map((k) => (
                  <label className="check" key={k}>
                    <input
                      type="radio"
                      name="apptype"
                      checked={aType === k}
                      onChange={() => setAType(k)}
                    />
                    {t(`apps.type.${k}`)}
                  </label>
                ))}
              </div>
              <input
                className="input"
                style={{ marginTop: 8 }}
                placeholder={t("apps.addName")}
                value={aName}
                onChange={(e) => setAName(e.target.value)}
              />
              <input
                className="input"
                style={{ marginTop: 6 }}
                placeholder={t("table.publisher")}
                value={aPub}
                onChange={(e) => setAPub(e.target.value)}
              />
              <div className="modal-sec">{t("apps.dataFolders")}</div>
              <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>
                {t("apps.dataFoldersHint")}
              </div>
              <div className="filter-row">
                <input
                  className="input grow"
                  placeholder={t("apps.addAppData")}
                  value={aAppData}
                  onChange={(e) => setAAppData(e.target.value)}
                />
                <button
                  className="btn"
                  disabled={!isTauri}
                  onClick={async () => {
                    const p = await openDialog({ directory: true });
                    if (typeof p === "string") setAAppData(p);
                  }}
                >
                  {t("scan.browse")}
                </button>
              </div>
              {aSugs.appdata.length > 0 && (
                <div className="filter-row" style={{ marginTop: 4 }}>
                  {aSugs.appdata
                    .filter((s) => s.path !== aAppData)
                    .map((s) => (
                      <button
                        key={s.path}
                        className="btn"
                        style={{ height: 20, fontSize: 11, padding: "0 8px" }}
                        title={s.path}
                        onClick={() => setAAppData(s.path)}
                      >
                        {s.name}
                      </button>
                    ))}
                </div>
              )}
              <div className="filter-row" style={{ marginTop: 6 }}>
                <input
                  className="input grow"
                  placeholder={t("apps.addDocuments")}
                  value={aDocs}
                  onChange={(e) => setADocs(e.target.value)}
                />
                <button
                  className="btn"
                  disabled={!isTauri}
                  onClick={async () => {
                    const p = await openDialog({ directory: true });
                    if (typeof p === "string") setADocs(p);
                  }}
                >
                  {t("scan.browse")}
                </button>
              </div>
              {aSugs.documents.length > 0 && (
                <div className="filter-row" style={{ marginTop: 4 }}>
                  {aSugs.documents
                    .filter((s) => s.path !== aDocs)
                    .map((s) => (
                      <button
                        key={s.path}
                        className="btn"
                        style={{ height: 20, fontSize: 11, padding: "0 8px" }}
                        title={s.path}
                        onClick={() => setADocs(s.path)}
                      >
                        {s.name}
                      </button>
                    ))}
                </div>
              )}
              <input
                className="input"
                style={{ marginTop: 6 }}
                placeholder={t("detail.note")}
                value={aNote}
                onChange={(e) => setANote(e.target.value)}
              />
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={closeAdd}>
                {t("detail.close")}
              </button>
              <button
                className="btn primary"
                disabled={!aPath.trim()}
                onClick={() => {
                  const next = [
                    ...customApps.filter(
                      (c) =>
                        c.path.toLowerCase() !== aPath.trim().toLowerCase(),
                    ),
                    {
                      path: aPath.trim(),
                      name: aName.trim() || undefined,
                      type: aType,
                      publisher: aPub.trim() || undefined,
                      note: aNote.trim() || undefined,
                      appdata_path: aAppData.trim() || undefined,
                      documents_path: aDocs.trim() || undefined,
                    },
                  ];
                  setCustomApps(next);
                  setSetting(CUSTOM_APPS_KEY, JSON.stringify(next));
                  closeAdd();
                }}
              >
                {t("detail.saveLabel")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
