import { useCallback, useEffect, useState } from "react";
import {
  fmtBytes,
  fmtDate,
  isTauri,
  listDirChildren,
  openPath,
} from "../lib/api";
import type { DirChild } from "../lib/api";
import { useI18n } from "../lib/i18n";

interface Props {
  /** Folder to start browsing at. */
  root: { path: string; name?: string } | null;
  onClose: () => void;
}

/**
 * TreeSize-lite modal: browse a folder's children with recursive sizes,
 * drill into subfolders, open in Explorer. Read-only.
 */
export function FolderBrowser({ root, onClose }: Props) {
  const { t } = useI18n();
  const [cur, setCur] = useState<string>("");
  const [children, setChildren] = useState<DirChild[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (p: string) => {
    setCur(p);
    setLoading(true);
    setError(null);
    try {
      const list = await listDirChildren(p);
      setChildren(list);
    } catch (e) {
      setChildren([]);
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (root?.path) load(root.path);
  }, [root, load]);

  if (!root) return null;

  const total = children.reduce((s, c) => s + c.size_bytes, 0);
  const crumbs = cur.split(/[\\/]/).filter(Boolean);
  const crumbPath = (i: number) =>
    i === 0 && /^[a-z]:$/i.test(crumbs[0])
      ? crumbs[0] + "\\"
      : crumbs.slice(0, i + 1).join("\\");

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        style={{ width: "min(860px, 94vw)", maxHeight: "86vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          {t("browse.title")} — {root.name || cur}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="filter-row" style={{ marginBottom: 8 }}>
            <span className="muted">{t("browse.path")}</span>
            <span className="mono">
              {crumbs.map((seg, i) => (
                <span key={i}>
                  {i > 0 && " \\ "}
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      load(crumbPath(i));
                    }}
                  >
                    {seg}
                  </a>
                </span>
              ))}
            </span>
            <span className="spacer" />
            <button
              className="btn"
              style={{ fontSize: 11 }}
              onClick={() => {
                const parent = cur.replace(/[\\/]+$/, "").replace(/[\\/][^\\/]+$/, "");
                if (parent && parent !== cur) load(parent);
              }}
            >
              ↑ {t("browse.up")}
            </button>
          </div>
          {loading && (
            <div className="progress indeterminate">
              <div />
            </div>
          )}
          {error && <div className="muted">{error}</div>}
          {!loading && !error && children.length === 0 && (
            <div className="empty-state">{t("browse.empty")}</div>
          )}
          {!loading &&
            children.map((c) => {
              const pct = total > 0 ? (c.size_bytes / total) * 100 : 0;
              return (
                <div
                  className="browse-row"
                  key={c.path}
                  onDoubleClick={() => c.is_dir && load(c.path)}
                >
                  <span className="mono" style={{ flex: 1 }} title={c.path}>
                    {c.is_dir ? "📁" : "📄"} {c.name}
                  </span>
                  <span className="browse-bar">
                    <span
                      className="browse-bar-fill"
                      style={{ width: `${Math.max(1, pct)}%` }}
                    />
                  </span>
                  <span className="num" style={{ width: 80, textAlign: "right" }}>
                    {fmtBytes(c.size_bytes)}
                  </span>
                  <span className="muted num" style={{ width: 70, textAlign: "right" }}>
                    {pct.toFixed(0)}%
                  </span>
                  <span className="muted" style={{ width: 110, fontSize: 11 }}>
                    {c.is_dir
                      ? t("common.items", {
                          count: c.file_count + c.folder_count,
                        })
                      : fmtDate(c.modified_at)}
                  </span>
                  <button
                    className="btn"
                    style={{ padding: "0 8px", fontSize: 11 }}
                    disabled={!isTauri}
                    onClick={() => openPath(c.path)}
                  >
                    {t("ctx.openFolder")}
                  </button>
                  {/* Files get an invisible twin so all rows line up. */}
                  <button
                    className="btn"
                    style={{
                      padding: "0 8px",
                      fontSize: 11,
                      visibility: c.is_dir ? "visible" : "hidden",
                    }}
                    tabIndex={c.is_dir ? 0 : -1}
                    onClick={() => c.is_dir && load(c.path)}
                  >
                    ›
                  </button>
                </div>
              );
            })}
        </div>
        <div className="modal-foot">
          <span className="muted">
            {t("common.items", { count: children.length })} · {fmtBytes(total)}
          </span>
          <span className="spacer" />
          <button
            className="btn"
            disabled={!isTauri}
            onClick={() => openPath(cur)}
          >
            {t("ctx.openFolder")}
          </button>
          <button className="btn" onClick={onClose}>
            {t("common.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
