import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { emit, listen } from "@tauri-apps/api/event";
import type { DriveInfo } from "../types";
import {
  closeTreemapWindow,
  fmtBytes,
  fmtDate,
  getDrives,
  getSetting,
  isTauri,
  listDirChildren,
  listDirQuick,
  openPath,
  openTreemapWindow,
  parentOf,
  setSetting,
  treemapWindowExists,
  type DirChild,
} from "../lib/api";
import { copyText } from "../lib/columns";
import { useI18n } from "../lib/i18n";
import { ContextMenu, type CtxState } from "../components/ContextMenu";
import { TreemapPanel } from "../components/TreemapPanel";

const ROOT_SETTING = "dtreeRoot";

/** Lowercased, trailing-slash-free path for matching. */
function normPath(s: string): string {
  return s.replace(/[\\/]+$/, "").toLowerCase();
}

/**
 * Directory Tree - a WizTree-style lazily expanded folder tree on top and
 * a squarified treemap below (draggable splitter between them). Sizes are
 * measured on demand by the backend (`list_dir_children`): expanding a
 * node measures only that level and children stay cached.
 */
export function DirTree() {
  const { t } = useI18n();
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [root, setRoot] = useState<string | null>(null);
  const [rootInput, setRootInput] = useState("");
  const [ctx, setCtx] = useState<CtxState | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [popped, setPopped] = useState(false);
  // Pending measurements: expanded dir -> currently measured child path.
  const [measuring, setMeasuring] = useState<Record<string, string>>({});
  const pending = useRef(new Set<string>());
  const [, setBusyTick] = useState(0);
  // Selected folder (normalized path). When set from a treemap click the
  // tree reveals it by auto-expanding the ancestor chain.
  const [selected, setSelected] = useState("");
  const [reveal, setReveal] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(55); // % height for the tree pane

  const setRootPath = useCallback((p: string) => {
    setRoot(p);
    setRootInput(p);
    setSetting(ROOT_SETTING, p);
    // Keep the pop-out window in sync when it is open.
    void emit("treemap:root", p);
  }, []);

  useEffect(() => {
    getDrives().then(setDrives);
    // Cross-page entry points ("Open in Directory Tree" context menus):
    // a pending root may be stashed before this page mounted.
    const w = window as unknown as { __dfm_dirtree_root?: string };
    if (w.__dfm_dirtree_root) {
      setRootPath(w.__dfm_dirtree_root);
      delete w.__dfm_dirtree_root;
    }
    const h = (e: Event) => {
      const p = (e as CustomEvent<string>).detail;
      if (p) setRootPath(p);
    };
    window.addEventListener("dfm:dtree", h);
    return () => window.removeEventListener("dfm:dtree", h);
  }, [setRootPath]);

  // Restore the last root on first mount.
  useEffect(() => {
    getSetting(ROOT_SETTING).then((v) => {
      if (v) setRoot((r) => r ?? v);
    });
  }, []);

  // Pop-out treemap window state: exists check at mount + close event.
  useEffect(() => {
    if (!isTauri) return;
    treemapWindowExists().then(setPopped);
    const un = listen("treemap-closed", () => setPopped(false));
    return () => {
      un.then((u) => u());
    };
  }, []);

  // "measuring X" progress feed from the backend, one event per dir.
  useEffect(() => {
    if (!isTauri) return;
    const un = listen<{ for: string; path: string }>(
      "dtree-progress",
      (e) => {
        setMeasuring((m) => ({ ...m, [e.payload.for]: e.payload.path }));
      },
    );
    return () => {
      un.then((u) => u());
    };
  }, []);

  const openRowMenu = useCallback(
    (e: React.MouseEvent, c: DirChild) => {
      e.preventDefault();
      e.stopPropagation();
      setCtx({
        x: e.clientX,
        y: e.clientY,
        items: [
          { label: t("ctx.copyName"), onClick: () => copyText(c.name) },
          { label: t("ctx.copyPath"), onClick: () => copyText(c.path) },
          {
            label: t("ctx.copyParent"),
            onClick: () => copyText(parentOf(c.path)),
          },
          { separator: true },
          {
            label: t("ctx.openFolder"),
            disabled: !isTauri,
            onClick: () => openPath(c.path),
          },
          {
            label: t("dtree.setRoot"),
            disabled: !c.is_dir,
            onClick: () => setRootPath(c.path),
          },
        ],
      });
    },
    [t, setRootPath],
  );

  const pickRoot = useCallback(async () => {
    if (!isTauri) return;
    const p = await openDialog({ directory: true });
    if (typeof p === "string") setRootPath(p);
  }, [setRootPath]);

  // Splitter drag: tree height as % of the wrap.
  const startSplit = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    const el = wrapRef.current;
    if (!el) return;
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const pct = ((ev.clientY - r.top) / r.height) * 100;
      setSplit(Math.min(85, Math.max(15, pct)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, []);

  const popOut = useCallback(() => {
    setPopped(true);
    void openTreemapWindow();
    // Give the window a tick to mount, then send the current root.
    setTimeout(() => void emit("treemap:root", root ?? ""), 400);
  }, [root]);

  const rootNode: DirChild | null = useMemo(() => {
    if (!root) return null;
    // When the root is a drive mount, real "used space" includes hidden
    // system areas our walk never reaches - show the drive truth.
    const drive = drives.find(
      (d) =>
        d.mount.replace(/[\\/]+$/, "").toLowerCase() ===
        root.replace(/[\\/]+$/, "").toLowerCase(),
    );
    return {
      name: root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || root,
      path: root,
      is_dir: true,
      size_bytes: drive?.used_bytes ?? 0,
      file_count: 0,
      folder_count: 0,
      modified_at: 0,
    };
  }, [root, drives]);

  const rootDrive = useMemo(
    () =>
      root
        ? drives.find(
            (d) =>
              d.mount.replace(/[\\/]+$/, "").toLowerCase() ===
              root.replace(/[\\/]+$/, "").toLowerCase(),
          )
        : undefined,
    [root, drives],
  );

  // Stable callback: an inline one would re-create every child's load()
  // on each parent render (and re-trigger measurements).
  const onBusy = useCallback((p: string, busy: boolean) => {
    if (busy) {
      pending.current.add(p);
    } else {
      pending.current.delete(p);
      setMeasuring((m) => {
        const n = { ...m };
        delete n[p];
        return n;
      });
    }
    setBusyTick((x) => x + 1);
  }, []);

  const busyCount = pending.current.size;
  const measuringLine = Object.values(measuring).pop();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("dtree.title")}</h1>
          <div className="sub">{t("dtree.subtitle")}</div>
        </div>
      </div>

      <div className="filter-row">
        {drives.map((d) => (
          <button
            key={d.mount}
            className="btn"
            title={d.label || d.mount}
            onClick={() => setRootPath(d.mount)}
          >
            {d.mount}
          </button>
        ))}
        <input
          className="input grow"
          style={{ maxWidth: 380 }}
          placeholder={t("dtree.rootPlaceholder")}
          value={rootInput}
          onChange={(e) => setRootInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && rootInput.trim())
              setRoot(rootInput.trim());
          }}
        />
        <button
          className="btn"
          disabled={!rootInput.trim()}
          onClick={() => setRoot(rootInput.trim())}
        >
          {t("dtree.open")}
        </button>
        <button className="btn" disabled={!isTauri} onClick={pickRoot}>
          {t("scan.browse")}
        </button>
        <span className="spacer" />
        <button
          className="btn"
          disabled={!root}
          onClick={() => setReloadKey((k) => k + 1)}
        >
          {t("dtree.reload")}
        </button>
      </div>

      {rootDrive && (
        <div className="dtree-drive">
          <span className="mono">{rootDrive.mount}</span>
          <span>
            {t("dtree.driveUsed", {
              used: fmtBytes(rootDrive.used_bytes),
              total: fmtBytes(rootDrive.total_bytes),
              free: fmtBytes(rootDrive.free_bytes),
            })}
          </span>
          <span className="dtree-drive-bar">
            <span
              style={{
                width: `${rootDrive.total_bytes > 0 ? (rootDrive.used_bytes / rootDrive.total_bytes) * 100 : 0}%`,
              }}
            />
          </span>
        </div>
      )}

      {(busyCount > 0 || measuringLine) && (
        <div className="muted dtree-status" title={measuringLine ?? ""}>
          {t("dtree.measuring")}{" "}
          {measuringLine
            ? measuringLine.split(/[\\/]/).filter(Boolean).pop()
            : ""}
          {busyCount > 1 ? ` · ${busyCount}` : ""}
        </div>
      )}

      <div className="dtree-wrap" ref={wrapRef}>
        <div
          className="dtree"
          style={{ flex: "none", height: `${split}%` }}
        >
          {rootNode ? (
            <TreeDir
              key={`${rootNode.path}|${reloadKey}`}
              node={rootNode}
              depth={0}
              parentTotal={0}
              startOpen
              onMenu={openRowMenu}
              onNavigate={setRootPath}
              reveal={reveal}
              selected={selected}
              onSelect={(p) => setSelected(normPath(p))}
              onBusy={onBusy}
            />
          ) : (
            <div className="empty-state">{t("dtree.pick")}</div>
          )}
        </div>
        <div className="dtree-split" onPointerDown={startSplit} />
        <div className="treemap-slot" style={{ flex: 1 }}>
          {popped ? (
            <div className="treemap-popped muted">
              {t("dtree.poppedMsg")}
              <button
                className="btn"
                onClick={() => {
                  void closeTreemapWindow();
                  setPopped(false);
                }}
              >
                {t("dtree.popIn")}
              </button>
            </div>
          ) : root ? (
            <TreemapPanel
              root={root}
              onPopOut={popOut}
              selected={selected}
              onFocus={(n) => {
                const p = normPath(n.path);
                setSelected(p);
                setReveal(p);
              }}
            />
          ) : null}
        </div>
      </div>
      <ContextMenu state={ctx} onClose={() => setCtx(null)} />
    </>
  );
}

/** Sort dirs before files, each group by size descending. */
function orderChildren(list: DirChild[]): DirChild[] {
  return [...list].sort((a, b) =>
    a.is_dir === b.is_dir ? b.size_bytes - a.size_bytes : a.is_dir ? -1 : 1,
  );
}

/**
 * One expandable directory node. The row's size/percent come from the
 * measurement the parent already did; expanding loads only this level and
 * caches it, so collapsing/re-expanding never re-measures.
 */
function TreeDir({
  node,
  depth,
  parentTotal,
  startOpen,
  onMenu,
  onNavigate,
  onSelect,
  reveal,
  selected,
  onBusy,
}: {
  node: DirChild;
  depth: number;
  parentTotal: number;
  startOpen?: boolean;
  onMenu: (e: React.MouseEvent, c: DirChild) => void;
  onNavigate: (p: string) => void;
  onSelect: (p: string) => void;
  /** Normalized path the tree should reveal (auto-expand ancestors). */
  reveal: string;
  /** Normalized path of the currently selected row. */
  selected: string;
  onBusy: (path: string, busy: boolean) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(!!startOpen);
  const [children, setChildren] = useState<DirChild[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // Children listed instantly but folder sizes still being measured.
  const [sizing, setSizing] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const me = normPath(node.path);
  const isSel = selected === me;
  const isAncestor = me !== "" && reveal.startsWith(me + "\\");

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    onBusy(node.path, true);
    // 1) instant structure, 2) measured sizes replace it when ready.
    let quickShown = false;
    listDirQuick(node.path)
      .then((q) => {
        if (!alive.current || q.length === 0) return;
        setChildren((cur) => (cur === null ? orderChildren(q) : cur));
        quickShown = true;
        setSizing(true);
        setLoading(false);
      })
      .catch(() => {});
    try {
      const full = await listDirChildren(node.path);
      if (!alive.current) return;
      setChildren(orderChildren(full));
    } catch {
      if (!alive.current) return;
      if (!quickShown) setChildren([]);
      setFailed(!quickShown);
    } finally {
      if (alive.current) {
        setLoading(false);
        setSizing(false);
      }
      onBusy(node.path, false);
    }
  }, [node.path, onBusy]);

  useEffect(() => {
    if (startOpen && children === null && !loading) void load();
  }, [startOpen, children, loading, load]);

  // A treemap block was clicked: auto-expand the ancestor chain so the
  // selected folder becomes visible in the tree.
  useEffect(() => {
    if (isAncestor && !open) {
      if (children === null) void load();
      setOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAncestor]);

  useEffect(() => {
    if (isSel && reveal === me) {
      rowRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [isSel, reveal, me]);

  const toggle = () => {
    if (!open && children === null) void load();
    setOpen(!open);
  };

  // The root node has no pre-measured size - once its children load,
  // their total approximates the whole tree (unless a drive mount gave
  // the real used-bytes figure already).
  const size =
    node.size_bytes > 0 || children === null
      ? node.size_bytes
      : children.reduce((s, c) => s + c.size_bytes, 0);
  const pct =
    parentTotal > 0 ? (size / parentTotal) * 100 : size > 0 ? 100 : 0;
  const total = total0(children);

  return (
    <>
      <div
        ref={rowRef}
        className={"dtree-row is-dir" + (isSel ? " sel" : "")}
        onClick={() => onSelect(node.path)}
        onContextMenu={(e) => onMenu(e, { ...node, size_bytes: size })}
        onDoubleClick={() => onNavigate(node.path)}
      >
        <span className="dtree-indent" style={{ width: depth * 16 }} />
        <span
          className="dtree-tw"
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
        >
          {loading ? (
            <span className="dtree-spin" />
          ) : open ? (
            "▾"
          ) : (
            "▸"
          )}
        </span>
        <span className="dtree-name" title={node.path}>
          {node.name}
        </span>
        <SizeBar pct={pct} />
        <span className="num" style={{ width: 86, textAlign: "right" }}>
          {size > 0 ? fmtBytes(size) : ""}
        </span>
        <span className="muted num" style={{ width: 70, textAlign: "right" }}>
          {pct > 0 ? `${pct >= 1 ? pct.toFixed(0) : "<1"}%` : ""}
        </span>
        <span className="muted" style={{ width: 90, fontSize: 11 }}>
          {sizing
            ? t("dtree.measuring")
            : children !== null
              ? t("common.items", { count: children.length })
              : fmtDate(node.modified_at)}
        </span>
      </div>
      {open && failed && (
        <div className="dtree-row">
          <span className="dtree-indent" style={{ width: (depth + 1) * 16 }} />
          <span className="dtree-tw" />
          <span className="muted">{t("browse.empty")}</span>
        </div>
      )}
      {open &&
        (children ?? []).map((c) =>
          c.is_dir ? (
            <TreeDir
              key={c.path}
              node={c}
              depth={depth + 1}
              parentTotal={total}
              onMenu={onMenu}
              onNavigate={onNavigate}
              onSelect={onSelect}
              reveal={reveal}
              selected={selected}
              onBusy={onBusy}
            />
          ) : (
            <TreeFile
              key={c.path}
              node={c}
              depth={depth + 1}
              parentTotal={total}
              onMenu={onMenu}
            />
          ),
        )}
    </>
  );
}

function total0(children: DirChild[] | null): number {
  return (children ?? []).reduce((s, c) => s + c.size_bytes, 0);
}

/** Leaf row (file) inside a directory node. */
function TreeFile({
  node,
  depth,
  parentTotal,
  onMenu,
}: {
  node: DirChild;
  depth: number;
  parentTotal: number;
  onMenu: (e: React.MouseEvent, c: DirChild) => void;
}) {
  const pct = parentTotal > 0 ? (node.size_bytes / parentTotal) * 100 : 0;
  return (
    <div className="dtree-row" onContextMenu={(e) => onMenu(e, node)}>
      <span className="dtree-indent" style={{ width: depth * 16 }} />
      <span className="dtree-tw" />
      <span className="dtree-name muted" title={node.path}>
        {node.name}
      </span>
      <SizeBar pct={pct} />
      <span className="num" style={{ width: 86, textAlign: "right" }}>
        {fmtBytes(node.size_bytes)}
      </span>
      <span className="muted num" style={{ width: 70, textAlign: "right" }}>
        {pct >= 1 ? `${pct.toFixed(0)}%` : "<1%"}
      </span>
      <span className="muted" style={{ width: 90, fontSize: 11 }}>
        {fmtDate(node.modified_at)}
      </span>
    </div>
  );
}

/** Horizontal size bar, same look as the browse dialog. */
function SizeBar({ pct }: { pct: number }) {
  return (
    <span className="browse-bar">
      <span
        className="browse-bar-fill"
        style={{ width: `${Math.min(100, Math.max(0.5, pct))}%` }}
      />
    </span>
  );
}
