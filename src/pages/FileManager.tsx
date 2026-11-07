import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DriveInfo, FolderEntry, ScanReport } from "../types";
import {
  createFolder,
  fmtBytes,
  fmtDate,
  getDrives,
  getFileIcons,
  getLastReport,
  getSetting,
  isTauri,
  listDirQuick,
  measureFolder,
  openInDirTree,
  openPath,
  parentOf,
  revealInExplorer,
  setSetting,
  type DirChild,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import type { ColDef } from "../components/DataTable";
import type { CtxItem } from "../components/ContextMenu";
import { RiskBadge } from "../components/RiskBadge";
import { folderActionItems } from "../components/FolderActions";
import { copyText } from "../lib/columns";
import { clearSelection, useBulk, useSelectionsElsewhere } from "../lib/bulk";
import { Select } from "../components/Select";

/** 16px toolbar icons (stroke = currentColor). */
const I = {
  back: <path d="M10 3L5 8l5 5" />,
  fwd: <path d="M6 3l5 5-5 5" />,
  up: <path d="M8 13V3.5M3.5 7.5L8 3l4.5 4.5" />,
  refresh: (
    <>
      <path d="M13 8a5 5 0 1 1-1.6-3.7" />
      <path d="M13 2.5V5h-2.5" />
    </>
  ),
  newFolder: (
    <>
      <path d="M1.5 4.5V13h13V5.5H8L6.5 4H2z" />
      <path d="M8 7.3v4M6 9.3h4" />
    </>
  ),
  measure: (
    <>
      <path d="M2.2 11.3l9.1-9.1 2.5 2.5-9.1 9.1z" />
      <path d="M5 8.5l1.3 1.3M7 6.5l1.3 1.3M9 4.5l1.3 1.3" />
    </>
  ),
  stop: <rect x="4.5" y="4.5" width="7" height="7" rx="1" />,
  explorer: (
    <>
      <path d="M1.5 4.5V13h13V5.5H8L6.5 4H2z" />
      <path d="M1.5 7h13" />
    </>
  ),
  target: (
    <>
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="3" />
      <circle cx="8" cy="8" r="0.6" fill="currentColor" />
    </>
  ),
};

/** Square toolbar button: centered icon, tooltip, optional count badge. */
function IconBtn({
  icon,
  title,
  onClick,
  disabled,
  badge,
}: {
  icon: React.ReactNode;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  badge?: number;
}) {
  return (
    <button className="btn fm-ib" title={title} aria-label={title} disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        {icon}
      </svg>
      {badge != null && badge > 0 && <span className="fm-badge">{badge > 99 ? "99+" : badge}</span>}
    </button>
  );
}

interface Row extends DirChild {
  /** Parent folder, shown for search results. */
  location?: string;
  /** Folder size: measured now, else from the last scan, else unknown. */
  size: number | null;
  entry?: FolderEntry;
  link: boolean;
}

const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
const LAST = "files.last";
/** Folders measured at the same time when "Measure" runs on many. */
const MEASURE_PARALLEL = 3;
/** Pages whose selections are remembered, with their menu label. */
const PAGE_LABELS: Record<string, string> = {
  scan: "nav.scan",
  appdata: "nav.appdata",
  largefiles: "nav.largeFiles",
  unknown: "nav.unknown",
};

/**
 * Explorer-like browser over the scanned locations. Folder sizes come from
 * the last scan, so a listing is instant; "Measure" fills in the rest.
 * Private folders and moved folders (links) are listed too, marked.
 * Apart from "New folder" and the existing "Move to other drive" dialog,
 * nothing is changed on disk here. Selections made on other pages stay
 * listed on the left, so a target folder can be prepared and the user goes
 * back to the same selected rows.
 */
export function FileManager() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);
  const [hist, setHist] = useState<{ list: string[]; i: number }>({ list: [], i: -1 });
  const path = hist.i >= 0 ? hist.list[hist.i] : null;
  const [entries, setEntries] = useState<DirChild[] | null>(null);
  const [measured, setMeasured] = useState<Map<string, number>>(new Map());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const stopMeasure = useRef(false);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [addr, setAddr] = useState("");
  const [newName, setNewName] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const [moveTarget, setMoveTarget] = useState("");
  const elsewhere = useSelectionsElsewhere("files");
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [query, setQuery] = useState("");
  /** Active search (scan results under `path`); null = folder listing. */
  const [found, setFound] = useState<{ q: string; rows: DirChild[] } | null>(null);
  const pendingSelect = useRef<string | null>(null);

  const bulk = useBulk<Row>(t, (r) => rowMenu(r), { id: "files" });

  const go = useCallback((p: string, select?: string) => {
    pendingSelect.current = select ?? null;
    setHist((h) => {
      const cur = h.i >= 0 ? h.list[h.i] : null;
      if (cur && norm(cur) === norm(p)) return { ...h };
      const list = [...h.list.slice(0, h.i + 1), p];
      return { list, i: list.length - 1 };
    });
  }, []);

  /** Opens a folder, or the folder of a file with that file selected. */
  const openAt = useCallback(
    async (p: string) => {
      const parent = parentOf(p);
      if (parent && norm(parent) !== norm(p)) {
        const kids = await listDirQuick(parent, true).catch(() => [] as DirChild[]);
        const hit = kids.find((k) => norm(k.path) === norm(p));
        if (hit && !hit.is_dir) {
          go(parent, hit.path);
          return;
        }
      }
      go(p);
    },
    [go],
  );

  // Start: a path handed over by "Open in File Manager", else the last
  // folder, else the first scanned location.
  useEffect(() => {
    let live = true;
    getSetting("moveTarget").then((v) => live && setMoveTarget(v ?? ""));
    getDrives().then((d) => live && setDrives(d)).catch(() => {});
    getLastReport().then(async (r) => {
      if (!live) return;
      setReport(r);
      const w = window as unknown as { __dfm_files_path?: string };
      const handed = w.__dfm_files_path;
      w.__dfm_files_path = undefined;
      if (handed) return openAt(handed);
      const last = await getSetting(LAST);
      const first = r?.targets?.[0];
      if (last) go(last);
      else if (first) go(first);
    });
    const h = (e: Event) => {
      (window as unknown as { __dfm_files_path?: string }).__dfm_files_path = undefined;
      void openAt((e as CustomEvent<string>).detail);
    };
    window.addEventListener("dfm:files", h);
    return () => {
      live = false;
      window.removeEventListener("dfm:files", h);
    };
  }, [go, openAt]);

  const load = useCallback(
    (p: string) => {
      setEntries(null);
      setFound(null);
      setAddr(p);
      listDirQuick(p, true)
        .then((list) => {
          setEntries(list);
          const sel = pendingSelect.current;
          pendingSelect.current = null;
          if (sel) bulk.onSelectionChange(new Set([sel]));
          // Icons in the background: one per file type, own icons for exe.
          getFileIcons(list.map((c) => ({ path: c.path, is_dir: c.is_dir })))
            .then((got) => setIcons((prev) => ({ ...prev, ...got })))
            .catch(() => {});
        })
        .catch((e) => {
          setEntries([]);
          setMsg({ text: String(e), err: true });
        });
      setSetting(LAST, p);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    if (path) load(path);
  }, [path, load]);

  const byPath = useMemo(
    () => new Map((report?.folders ?? []).map((f) => [norm(f.path), f])),
    [report],
  );

  const rows: Row[] = useMemo(() => {
    const src = found ? found.rows : entries ?? [];
    const list = src.map((c) => {
      const entry = c.is_dir ? byPath.get(norm(c.path)) : undefined;
      const size = c.is_dir
        ? measured.get(norm(c.path)) ?? (entry ? entry.size_bytes : null)
        : c.size_bytes;
      return {
        ...c,
        size,
        entry,
        link: !!(c.is_link || entry?.is_link),
        location: found ? parentOf(c.path) : undefined,
      };
    });
    // Folders first, then by name - like Explorer. Column sorting still works.
    return list.sort(
      (a, b) =>
        Number(b.is_dir) - Number(a.is_dir) ||
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
    );
  }, [entries, found, byPath, measured]);

  /**
   * Searches the last scan (its folders and large files) below the current
   * folder, plus the names in this folder - much faster than Explorer's
   * search because nothing is read from disk.
   */
  const runSearch = () => {
    const q = query.trim().toLowerCase();
    if (!q || !path) {
      setFound(null);
      return;
    }
    const base = norm(path) + "\\";
    const under = (p: string) => norm(p).startsWith(base);
    const hits = new Map<string, DirChild>();
    for (const f of report?.folders ?? []) {
      if (f.is_container || !f.name.toLowerCase().includes(q) || !under(f.path)) continue;
      hits.set(norm(f.path), {
        name: f.name,
        path: f.path,
        is_dir: true,
        size_bytes: f.size_bytes,
        file_count: f.file_count,
        folder_count: f.folder_count,
        modified_at: f.modified_at,
        is_link: f.is_link,
      });
    }
    for (const f of report?.files ?? []) {
      if (!f.name.toLowerCase().includes(q) || !under(f.path)) continue;
      hits.set(norm(f.path), {
        name: f.name,
        path: f.path,
        is_dir: false,
        size_bytes: f.size_bytes,
        file_count: 1,
        folder_count: 0,
        modified_at: f.modified_at,
      });
    }
    for (const c of entries ?? []) {
      if (c.name.toLowerCase().includes(q)) hits.set(norm(c.path), c);
    }
    setFound({ q: query.trim(), rows: [...hits.values()] });
    bulk.onSelectionChange(new Set());
  };

  /**
   * Measures the selected folders; with none selected, every folder here
   * the scan did not size. A few at a time, each row fills in as it ends.
   */
  const measure = async () => {
    const picked = rows.filter((r) => r.is_dir && bulk.selection.has(r.path));
    const todo = (
      picked.length ? picked : rows.filter((r) => r.is_dir && r.size == null && !r.private && !r.link)
    ).map((r) => r.path);
    if (todo.length === 0) {
      setMsg({ text: t("files.nothingToMeasure") });
      return;
    }
    stopMeasure.current = false;
    let done = 0;
    setProgress({ done, total: todo.length });
    const queue = [...todo];
    const worker = async () => {
      while (queue.length && !stopMeasure.current) {
        const p = queue.shift()!;
        try {
          const r = await measureFolder(p);
          setMeasured((prev) => new Map(prev).set(norm(p), r.size_bytes));
        } catch {
          /* unreadable folder - leave it blank */
        }
        done += 1;
        setProgress({ done, total: todo.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(MEASURE_PARALLEL, todo.length) }, worker));
    setProgress(null);
  };

  const makeFolder = async () => {
    if (!path || newName == null) return;
    try {
      const made = await createFolder(path, newName);
      setNewName(null);
      setMsg({ text: t("files.created", { path: made }) });
      pendingSelect.current = made;
      load(path);
    } catch (e) {
      const code = String(e);
      const known = ["bad_name", "exists", "protected", "parent_missing"].find((k) => code.includes(k));
      setMsg({ text: known ? t(`files.err.${known}`) : code, err: true });
    }
  };

  const setAsTarget = async (p: string) => {
    await setSetting("moveTarget", p);
    setMoveTarget(p);
    setMsg({ text: t("files.targetSet", { path: p }) });
  };

  function rowMenu(r: Row): CtxItem[] {
    const items: CtxItem[] = [];
    if (r.is_dir) items.push({ label: t("files.open"), onClick: () => go(r.path) });
    items.push(
      { label: t("files.showInExplorer"), disabled: !isTauri, onClick: () => void revealInExplorer(r.path) },
      { separator: true },
      { label: t("ctx.copyPath"), onClick: () => copyText(r.path) },
      { label: t("ctx.copyName"), onClick: () => copyText(r.name) },
    );
    if (r.is_dir) {
      items.push(
        { separator: true },
        { label: t("files.measureOne"), onClick: () => void measureOne(r.path) },
        { label: t("ctx.openInTree"), onClick: () => openInDirTree(r.path) },
        { label: t("files.useAsTarget"), onClick: () => void setAsTarget(r.path) },
        // Owner assignment, web search and "Move to other drive (link)" /
        // "Move back" - the same dialog as on the other pages, any folder.
        ...folderActionItems(
          t,
          {
            path: r.path,
            name: r.name,
            risk: r.entry?.risk,
            owner_app: r.entry?.owner_app,
            owner_source: r.entry?.owner_source,
            detected_type: r.entry?.detected_type,
            is_link: r.link,
            exists: true,
          },
          () => path && load(path),
        ),
      );
    }
    return items;
  }

  const measureOne = async (p: string) => {
    setProgress({ done: 0, total: 1 });
    try {
      const r = await measureFolder(p);
      setMeasured((prev) => new Map(prev).set(norm(p), r.size_bytes));
    } catch (e) {
      setMsg({ text: String(e), err: true });
    }
    setProgress(null);
  };

  const kindText = (r: Row) => {
    if (r.is_dir) return t("files.folder");
    const ext = r.name.includes(".") ? r.name.split(".").pop()!.toUpperCase() : "";
    return ext ? t("files.fileOf", { ext }) : t("files.file");
  };

  const cols: ColDef<Row>[] = [
    {
      id: "name",
      title: t("table.name"),
      width: 300,
      required: true,
      value: (r) => r.name,
      sortValue: (r) => (r.is_dir ? "0" : "1") + r.name.toLowerCase(),
      render: (r) => (
        <span className="app-name-cell">
          {icons[r.path] ? (
            <img className="app-ico" src={icons[r.path]} alt="" draggable={false} />
          ) : (
            <span className={"fm-glyph" + (r.is_dir ? " dir" : "")} aria-hidden="true" />
          )}
          <span className="app-name-text">{r.name}</span>
          {r.link && (
            <span className="link-badge" title={t("badge.linked")}>
              ⇢
            </span>
          )}
          {r.private && (
            <span className="fm-tag" title={t(`scan.private_${r.private}`)}>
              {t("status.private")}
            </span>
          )}
        </span>
      ),
    },
    {
      id: "size",
      title: t("table.size"),
      width: 90,
      num: true,
      value: (r) => (r.size == null ? "" : fmtBytes(r.size)),
      sortValue: (r) => r.size ?? -1,
    },
    { id: "kind", title: t("table.type"), width: 110, value: kindText },
    ...(found
      ? [{ id: "location", title: t("files.location"), width: 260, value: (r: Row) => r.location ?? "" } as ColDef<Row>]
      : []),
    {
      id: "modified",
      title: t("table.modified"),
      width: 120,
      value: (r) => (r.modified_at ? fmtDate(r.modified_at) : ""),
      sortValue: (r) => r.modified_at,
    },
    { id: "owner", title: t("table.ownerApp"), width: 160, value: (r) => r.entry?.owner_app ?? "" },
    {
      id: "risk",
      title: t("table.risk"),
      width: 80,
      value: (r) => r.entry?.risk ?? "",
      render: (r) => (r.entry ? <RiskBadge risk={r.entry.risk} /> : ""),
    },
  ];

  const up = path ? parentOf(path) : "";
  const canUp = !!path && !!up && norm(up) !== norm(path);
  const back = () => setHist((h) => (h.i > 0 ? { ...h, i: h.i - 1 } : h));
  const fwd = () => setHist((h) => (h.i < h.list.length - 1 ? { ...h, i: h.i + 1 } : h));

  // Explorer keys: Alt+Left/Right, Backspace = up, F5 = refresh.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.altKey && e.key === "ArrowLeft") back();
      else if (e.altKey && e.key === "ArrowRight") fwd();
      else if (e.key === "Backspace" && canUp) go(up);
      else if (e.key === "F5" && path) load(path);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const roots = report?.targets ?? [];
  const folderCount = rows.filter((r) => r.is_dir).length;
  const selectedDirs = rows.filter((r) => r.is_dir && bulk.selection.has(r.path)).length;
  const knownBytes = rows.reduce((s, r) => s + (r.size ?? 0), 0);

  const curDrive = path ? path.slice(0, 2).toUpperCase() + "\\" : "";
  const driveList = drives.map((d) => d.mount.toUpperCase());
  if (curDrive && !driveList.includes(curDrive)) driveList.unshift(curDrive);

  const toolbar = (
    <div className="fm-bar">
      <IconBtn icon={I.back} title={t("files.back")} disabled={hist.i <= 0} onClick={back} />
      <IconBtn icon={I.fwd} title={t("files.forward")} disabled={hist.i >= hist.list.length - 1} onClick={fwd} />
      <IconBtn icon={I.up} title={t("files.up")} disabled={!canUp} onClick={() => go(up)} />
      <IconBtn icon={I.refresh} title={t("files.refresh")} disabled={!path} onClick={() => path && load(path)} />
      <div className="fm-addr-group">
        <Select className="fm-drive" value={curDrive} title={t("files.drive")} onChange={(d) => go(d)}>
          {driveList.map((d) => (
            <option key={d} value={d}>
              {d.slice(0, 2)}
            </option>
          ))}
        </Select>
        <input
          className="input mono fm-addr"
          value={addr}
          spellCheck={false}
          title={t("files.editPath")}
          onChange={(e) => setAddr(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Enter" && addr.trim()) void openAt(addr.trim().replace(/^"|"$/g, ""));
            if (e.key === "Escape") {
              setAddr(path ?? "");
              e.currentTarget.blur();
            }
          }}
          onBlur={() => setAddr(path ?? "")}
        />
      </div>
      <IconBtn icon={I.newFolder} title={t("files.newFolder")} disabled={!path || !isTauri} onClick={() => setNewName("")} />
      {progress ? (
        <IconBtn
          icon={I.stop}
          title={t("files.measuring", { done: progress.done, total: progress.total }) + " - " + t("files.stop")}
          onClick={() => (stopMeasure.current = true)}
          badge={progress.total - progress.done}
        />
      ) : (
        <IconBtn
          icon={I.measure}
          title={
            selectedDirs
              ? t("files.measureSel", { n: selectedDirs }) + " - " + t("files.measureSelHint")
              : t("files.measure") + " - " + t("files.measureHint")
          }
          disabled={!path || !isTauri}
          onClick={() => void measure()}
          badge={selectedDirs}
        />
      )}
      <IconBtn icon={I.explorer} title={t("files.explorer")} disabled={!path || !isTauri} onClick={() => path && void openPath(path)} />
      <IconBtn
        icon={I.target}
        title={t("files.useAsTarget") + " - " + t("files.useAsTargetHint")}
        disabled={!path || norm(path) === norm(moveTarget)}
        onClick={() => path && void setAsTarget(path)}
      />
      <div className="fm-search">
        <input
          className="input"
          value={query}
          placeholder={t("common.search")}
          title={t("files.searchHint")}
          spellCheck={false}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!e.target.value) setFound(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") runSearch();
            if (e.key === "Escape") {
              setQuery("");
              setFound(null);
            }
          }}
        />
        {(query || found) && (
          <button
            className="fm-search-x"
            title={t("common.clear")}
            onClick={() => {
              setQuery("");
              setFound(null);
            }}
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );

  // Under the toolbar: the new-folder row or the last message.
  const notice =
    newName != null ? (
      <div className="fm-new">
        <span className="muted">{t("files.newFolderIn", { path: path ?? "" })}</span>
        <input
          className="input"
          autoFocus
          placeholder={t("files.newFolderPh")}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void makeFolder();
            if (e.key === "Escape") setNewName(null);
          }}
        />
        <button className="btn primary" disabled={!newName.trim()} onClick={() => void makeFolder()}>
          {t("files.create")}
        </button>
        <button className="btn" onClick={() => setNewName(null)}>
          {t("common.cancel")}
        </button>
      </div>
    ) : msg ? (
      <span className={msg.err ? "fm-msg is-err" : "fm-msg"}>
        {msg.text}
        <button className="linklike muted" onClick={() => setMsg(null)}>
          {" "}✕
        </button>
      </span>
    ) : undefined;

  return (
    <div className="fm">
      <aside className="fm-side">
        <div className="fm-sec">{t("files.scanned")}</div>
        {roots.length === 0 && <div className="muted fm-empty">{t("files.noScan")}</div>}
        {roots.map((r) => (
          <button
            key={r}
            className={"fm-root" + (path && norm(path).startsWith(norm(r)) ? " active" : "")}
            title={r}
            onClick={() => go(r)}
          >
            {r}
          </button>
        ))}
        {elsewhere.length > 0 && (
          <>
            <div className="fm-sec">{t("files.selectedElsewhere")}</div>
            {elsewhere.map((g) => (
              <div key={g.id} className="fm-group">
                <div className="fm-group-head">
                  <button
                    className="linklike"
                    title={t("files.backTo")}
                    onClick={() => window.dispatchEvent(new CustomEvent("dfm:navigate", { detail: g.id }))}
                  >
                    ← {t(PAGE_LABELS[g.id] ?? "nav.scan")} ({g.paths.length})
                  </button>
                  <button className="linklike muted" title={t("unknown.bulkClear")} onClick={() => clearSelection(g.id)}>
                    ✕
                  </button>
                </div>
                {g.paths.slice(0, 8).map((p) => (
                  <button key={p} className="fm-root small" title={p} onClick={() => void openAt(p)}>
                    {p.split(/[\\/]/).filter(Boolean).pop()}
                  </button>
                ))}
                {g.paths.length > 8 && <div className="muted fm-empty">+{g.paths.length - 8}</div>}
              </div>
            ))}
          </>
        )}
        <div className="fm-sec">{t("files.moveTarget")}</div>
        <div className={"fm-target" + (moveTarget ? "" : " muted")} title={moveTarget}>
          {moveTarget || t("mv.noTarget")}
        </div>
        {moveTarget && (
          <button className="fm-root small" onClick={() => go(moveTarget)}>
            {t("files.openTarget")}
          </button>
        )}
      </aside>

      <TableShell
        tableId="files"
        style={{ flex: 1, minWidth: 0 }}
        hideCount
        headExtra={toolbar}
        info={notice}
        footer={
          <>
            <span>
              {found && <b>{t("files.searchResults", { q: found.q })} · </b>}
              {progress && `${t("files.measuring", { done: progress.done, total: progress.total })} · `}
              {t("files.items", { folders: folderCount, files: rows.length - folderCount })}
              {knownBytes > 0 && ` · ${fmtBytes(knownBytes)}`}
              {bulk.selection.size > 0 && ` · ${t("unknown.bulkTitle", { n: bulk.selection.size })}`}
            </span>
            <span className="spacer" />
            <span className="fm-hint">{t("files.hint")}</span>
          </>
        }
        columns={cols}
        rows={rows}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={bulk.contextMenu}
        selection={bulk.selection}
        onSelectionChange={bulk.onSelectionChange}
        onRowDblClick={(r) => (r.is_dir ? go(r.path) : void revealInExplorer(r.path))}
        rowClassName={(r) => (r.link ? "is-link" : r.private ? "is-private" : undefined)}
        emptyText={
          found
            ? t("files.noResults")
            : entries === null
              ? t("common.loading")
              : path
                ? t("files.emptyFolder")
                : t("files.noScan")
        }
      />
    </div>
  );
}
