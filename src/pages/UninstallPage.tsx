import { useCallback, useEffect, useMemo, useState } from "react";
import type { FolderEntry, InstalledApp, PortableFound, ScanReport } from "../types";
import {
  discoverPortables,
  fmtBytes,
  fmtDate,
  getAppIcons,
  getLastReport,
  listInstalledApps,
  listLauncherGames,
  openPath,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import type { ColDef } from "../components/DataTable";
import type { CtxItem } from "../components/ContextMenu";
import { UninstallDialog } from "../components/UninstallDialog";
import { copyText } from "../lib/columns";

type Kind = "program" | "game" | "portable";

interface Row {
  key: string;
  app: InstalledApp;
  kind: Kind;
  appBytes: number;
  dataBytes: number;
  dataFolders: FolderEntry[];
}

const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
/** Steam app id of a registry entry ("...\\Steam App 730") or a launcher game. */
const steamId = (a: InstalledApp) =>
  a.registry_key?.match(/\\steam app (\d+)$/i)?.[1] ??
  a.uninstall_command?.match(/steam:\/\/uninstall\/(\d+)/i)?.[1];
/** "7-Zip 26.03 (x64)" -> "7-zip" for matching owner names. */
const baseName = (n: string) =>
  n
    .split(/[([,]/)[0]
    .split(/\s+/)
    .filter((w) => !/^v?\d[\d.+]*$/i.test(w) && !/^(x64|x86|64-bit|32-bit)$/i.test(w))
    .join(" ")
    .trim()
    .toLowerCase();

/**
 * Every program and game in one list with what it really occupies:
 * the install folder (measured by the last scan, else the registry
 * estimate) PLUS its data folders elsewhere (AppData, Documents, Saved
 * Games, ProgramData) attributed to it by the scan. Right-click /
 * double-click -> uninstall + leftovers dialog.
 */
export function UninstallPage() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [apps, setApps] = useState<InstalledApp[] | null>(null);
  const [games, setGames] = useState<InstalledApp[]>([]);
  const [found, setFound] = useState<PortableFound[]>([]);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [tab, setTab] = useState<"all" | Kind>("all");
  const [uninst, setUninst] = useState<InstalledApp | null>(null);
  const [icons, setIcons] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    listInstalledApps().then(setApps).catch(() => setApps([]));
    listLauncherGames().then(setGames).catch(() => {});
    discoverPortables().then(setFound).catch(() => {});
    getLastReport().then(setReport);
  }, []);
  useEffect(load, [load]);

  const rows: Row[] = useMemo(() => {
    const folders = (report?.folders ?? []).filter((f) => f.exists !== false && !f.is_container);
    const byPath = new Map(folders.map((f) => [norm(f.path), f]));
    // Owner name -> top-most folders owned by it.
    const owned = new Map<string, FolderEntry[]>();
    for (const f of folders) {
      if (!f.owner_app) continue;
      const k = baseName(f.owner_app);
      const l = owned.get(k);
      if (l) l.push(f);
      else owned.set(k, [f]);
    }
    const all: { app: InstalledApp; kind: Kind }[] = [
      ...(apps ?? [])
        .filter((a) => a.kind !== "store")
        .map((a) => ({ app: a, kind: (a.is_game ? "game" : "program") as Kind })),
      ...games
        .filter(
          (g) =>
            !(apps ?? []).some(
              (a) =>
                (steamId(g) !== undefined && steamId(a) === steamId(g)) ||
                (a.install_location &&
                  g.install_location &&
                  norm(a.install_location) === norm(g.install_location)),
            ),
        )
        .map((g) => ({ app: g, kind: "game" as Kind })),
      ...found.map((f) => ({
        kind: "portable" as Kind,
        app: {
          name: f.name,
          publisher: f.publisher,
          version: null,
          install_location: f.path,
          uninstall_command: null,
          estimated_size_bytes: f.size_bytes || null,
          registry_key: null,
          install_date: null,
          kind: "portable",
          is_game: f.is_game,
        } as InstalledApp,
      })),
    ];
    return all.map(({ app, kind }) => {
      const loc = app.install_location ? norm(app.install_location) : "";
      const inst = loc ? byPath.get(loc) : undefined;
      const appBytes = inst?.size_bytes || app.estimated_size_bytes || 0;
      const mine = (owned.get(baseName(app.name)) ?? []).filter((f) => {
        const p = norm(f.path);
        return !loc || (p !== loc && !p.startsWith(loc + "\\"));
      });
      // Only top-most folders (nested ones are inside their parent's size).
      const top = mine.filter(
        (f) => !mine.some((o) => o !== f && norm(f.path).startsWith(norm(o.path) + "\\")),
      );
      return {
        key: `${kind}|${app.name}|${app.registry_key ?? loc}`,
        app,
        kind,
        appBytes,
        dataBytes: top.reduce((s, f) => s + f.size_bytes, 0),
        dataFolders: top,
      };
    });
  }, [apps, games, found, report]);

  // Icons load in the background after the list is shown; rows without an
  // icon get a letter tile, so nothing jumps when they arrive.
  useEffect(() => {
    if (!settings.showIcons) return;
    const missing = rows.filter((r) => !(r.key in icons));
    if (missing.length === 0) return;
    let live = true;
    getAppIcons(
      missing.map((r) => ({
        id: r.key,
        registry_key: r.app.registry_key,
        install_location: r.app.install_location,
        name: r.app.name,
      })),
    )
      .then((got) => {
        if (!live) return;
        // Remember misses too, so they are not asked for again.
        setIcons((prev) => {
          const next = { ...prev };
          for (const r of missing) next[r.key] = got[r.key] ?? "";
          return next;
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, settings.showIcons]);

  const kindLabel = (k: Kind) =>
    k === "game" ? t("uninstPage.game") : k === "portable" ? t("uninstPage.portable") : t("uninstPage.program");

  const cols: ColDef<Row>[] = [
    {
      id: "name",
      title: t("table.name"),
      width: 240,
      required: true,
      value: (r) => r.app.name,
      render: (r) => (
        <span className="app-name-cell">
          {settings.showIcons && <AppIcon src={icons[r.key]} name={r.app.name} />}
          <span className="app-name-text">{r.app.name}</span>
          {r.app.is_new && <span className="badge-new">{t("badge.new")}</span>}
        </span>
      ),
    },
    { id: "kind", title: t("uninstPage.kind"), width: 90, value: (r) => kindLabel(r.kind) },
    { id: "publisher", title: t("table.publisher"), width: 150, value: (r) => r.app.publisher ?? "" },
    { id: "version", title: t("table.version"), width: 90, value: (r) => r.app.version ?? "" },
    {
      id: "app",
      title: t("uninstPage.appSize"),
      width: 90,
      num: true,
      value: (r) => (r.appBytes ? fmtBytes(r.appBytes) : ""),
      sortValue: (r) => r.appBytes,
    },
    {
      id: "data",
      title: t("uninstPage.dataSize"),
      width: 90,
      num: true,
      value: (r) => (r.dataBytes ? "+ " + fmtBytes(r.dataBytes) : ""),
      sortValue: (r) => r.dataBytes,
      render: (r) =>
        r.dataBytes ? (
          <span title={r.dataFolders.map((f) => `${fmtBytes(f.size_bytes)}  ${f.path}`).join("\n")}>
            + {fmtBytes(r.dataBytes)}
          </span>
        ) : (
          ""
        ),
    },
    {
      id: "total",
      title: t("uninstPage.total"),
      width: 90,
      num: true,
      value: (r) => fmtBytes(r.appBytes + r.dataBytes),
      sortValue: (r) => r.appBytes + r.dataBytes,
    },
    {
      id: "installed",
      title: t("uninstPage.installed"),
      width: 90,
      value: (r) => formatInstallDate(r.app.install_date),
    },
    {
      id: "location",
      title: t("table.installLocation"),
      width: 260,
      value: (r) => r.app.install_location ?? "",
    },
  ];

  const menu = (r: Row): CtxItem[] => [
    { label: t("ctx.uninstallClean"), onClick: () => setUninst(r.app) },
    { separator: true },
    {
      label: t("ctx.openFolder"),
      disabled: !r.app.install_location,
      onClick: () => r.app.install_location && openPath(r.app.install_location),
    },
    ...r.dataFolders.slice(0, 8).map((f) => ({
      label: `${t("ctx.openFolder")}: ${f.path.split("\\").slice(-2).join("\\")}`,
      onClick: () => openPath(f.path),
    })),
    { separator: true },
    { label: t("ctx.copyName"), onClick: () => copyText(r.app.name) },
  ];

  const shown = tab === "all" ? rows : rows.filter((r) => r.kind === tab);
  const sum = (l: Row[]) => fmtBytes(l.reduce((s, r) => s + r.appBytes + r.dataBytes, 0));
  const tabs = [
    { id: "all", label: t("scan.selectAll"), countText: `${rows.length} · ${sum(rows)}` },
    ...(["program", "game", "portable"] as Kind[]).map((k) => {
      const l = rows.filter((r) => r.kind === k);
      return { id: k, label: kindLabel(k), countText: `${l.length} · ${sum(l)}` };
    }),
  ];

  return (
    <>
      <TableShell
        tableId="uninstall_all"
        tabs={tabs}
        activeTab={tab}
        onTabChange={(id) => setTab(id as "all" | Kind)}
        style={{ flex: 1 }}
        columns={cols}
        rows={shown}
        rowKey={(r) => r.key}
        tooltips={settings.tooltips}
        contextMenu={(r) => menu(r)}
        onRowDblClick={(r) => setUninst(r.app)}
        rowClassName={(r) => (r.app.is_new ? "is-new" : undefined)}
        emptyText={apps === null ? t("apps.loading") : t("apps.empty")}
        info={report ? t("uninstPage.hint") : t("uninstPage.noScan")}
      />
      <UninstallDialog app={uninst} onClose={() => setUninst(null)} onDone={load} />
    </>
  );
}

/** 18px program icon; a letter tile while loading or when the program has none. */
function AppIcon({ src, name }: { src: string | undefined; name: string }) {
  if (src) return <img className="app-ico" src={src} alt="" draggable={false} />;
  const letter = (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();
  return (
    <span className="app-ico app-ico-letter" aria-hidden="true">
      {letter}
    </span>
  );
}

/** Registry InstallDate is "YYYYMMDD". */
function formatInstallDate(d: string | null): string {
  if (!d) return "";
  const m = d.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return d;
  return fmtDate(new Date(+m[1], +m[2] - 1, +m[3]).getTime() / 1000);
}
