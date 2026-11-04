import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  dirTree,
  fmtBytes,
  isTauri,
  openPath,
  type TreeNode,
} from "../lib/api";
import { Treemap } from "./Treemap";
import { useI18n } from "../lib/i18n";

/**
 * Treemap with drill navigation on a single recursive measurement:
 * `dir_tree` returns every descendant size in one walk, so clicking a
 * block just re-renders that subtree - nothing is measured twice.
 * ↑ walks back up the breadcrumb stack (stops at the chosen root).
 */
export function TreemapPanel({
  root,
  onPopOut,
  onFocus,
  selected,
}: {
  root: string;
  /** Inline mode only: pops the panel into its own window. */
  onPopOut?: () => void;
  /** Fired when a dir block is clicked - lets the tree highlight it. */
  onFocus?: (node: TreeNode) => void;
  /** Normalized path selected in the folder tree - its block highlights. */
  selected?: string;
}) {
  const { t } = useI18n();
  const [tree, setTree] = useState<TreeNode | null>(null);
  // Breadcrumb of nodes drilled into; focus = last element or the root.
  const [stack, setStack] = useState<TreeNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [measuring, setMeasuring] = useState("");
  const reqId = useRef(0);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setLoading(true);
    setMeasuring("");
    setStack([]);
    dirTree(root)
      .then((n) => {
        if (reqId.current === id) setTree(n);
      })
      .catch(() => {
        if (reqId.current === id) setTree(null);
      })
      .finally(() => {
        if (reqId.current === id) {
          setLoading(false);
          setMeasuring("");
        }
      });
  }, [root]);

  useEffect(() => {
    load();
  }, [load]);

  // "measuring <dir>" progress for the current root only - the event is
  // shared with the DirTree page, so filter by the path being measured.
  useEffect(() => {
    if (!isTauri) return;
    const un = listen<{ for: string; path: string }>("dtree-progress", (e) => {
      if (e.payload.for === root) setMeasuring(e.payload.path);
    });
    return () => {
      un.then((u) => u());
    };
  }, [root]);

  const focus = stack.length > 0 ? stack[stack.length - 1] : tree;

  return (
    <div className="treemap-pane">
      <div className="tm-head">
        <button
          className="btn"
          style={{ padding: "0 8px", fontSize: 11 }}
          disabled={stack.length === 0}
          onClick={() => setStack((s) => s.slice(0, -1))}
          title={t("browse.up")}
        >
          ↑
        </button>
        <span className="path tm-path" title={focus?.path ?? root}>
          {focus?.path ?? root}
        </span>
        <span className="mono muted" style={{ flexShrink: 0 }}>
          {focus ? fmtBytes(focus.size_bytes) : ""}
        </span>
        {loading && (
          <span className="muted tm-measuring" title={measuring}>
            {measuring
              ? `${t("dtree.measuring")} ${measuring.split(/[\\/]/).pop()}`
              : t("dtree.measuring")}
          </span>
        )}
        <span className="spacer" />
        <button
          className="btn"
          style={{ padding: "0 8px", fontSize: 11 }}
          disabled={loading}
          title={t("dtree.reload")}
          onClick={load}
        >
          ⟳
        </button>
        <button
          className="btn"
          style={{ padding: "0 8px", fontSize: 11 }}
          disabled={!isTauri || !focus?.path}
          title={t("ctx.openFolder")}
          onClick={() => focus?.path && openPath(focus.path)}
        >
          ↗
        </button>
        {onPopOut && (
          <button
            className="btn"
            style={{ padding: "0 8px", fontSize: 11 }}
            title={t("dtree.popout")}
            onClick={onPopOut}
          >
            ⧉
          </button>
        )}
      </div>
      <Treemap
        node={focus}
        loading={loading}
        selected={selected}
        onPick={(d) => {
          setStack((s) => [...s, d]);
          onFocus?.(d);
        }}
      />
    </div>
  );
}
