import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { FolderEntry, ScanProgress, ScanReport } from "../types";
import {
  cancelScan,
  getDefaultTargets,
  getLastReport,
  getSetting,
  isTauri,
  setSetting,
  startScan,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { DataTable } from "../components/DataTable";
import { DetailsModal } from "../components/DetailsModal";
import { folderColumns, pathContextMenu } from "../lib/columns";
import {
  drainLookups,
  enqueueLookup,
  lookupQueueSize,
} from "../lib/lookup/lookupQueue";
import { parentOf } from "../lib/api";

export function Scan() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [targets, setTargets] = useState<string[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [custom, setCustom] = useState("");
  const [customTargets, setCustomTargets] = useState<string[]>([]);
  const [privates, setPrivates] = useState<{ path: string; mode: string }[]>([]);
  const [restrictOpen, setRestrictOpen] = useState(false);
  const [rPath, setRPath] = useState("");
  const [rHide, setRHide] = useState(false);
  const [rShowSize, setRShowSize] = useState(true);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [scope, setScope] = useState("all");
  const [detail, setDetail] = useState<FolderEntry | null>(null);
  const unlisten = useRef<(() => void) | null>(null);

  useEffect(() => {
    getDefaultTargets().then((list) => {
      setTargets(list);
      setChecked(new Set(list.slice(0, 2))); // default: drive + user profile
    });
    getLastReport().then(setReport);
    getSetting("customTargets").then((v) => {
      try {
        const list = v ? (JSON.parse(v) as string[]) : [];
        if (Array.isArray(list)) setCustomTargets(list);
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
          });
        }
      }).then((u) => {
        unlisten.current = u;
      });
    }
    return () => unlisten.current?.();
  }, []);

  const start = useCallback(async () => {
    const all = [...checked, ...customTargets].filter(Boolean);
    if (all.length === 0) return;
    setRunning(true);
    setProgress(null);
    try {
      await startScan(all);
      if (!isTauri) {
        // Demo mode: show the bundled report immediately.
        setRunning(false);
        getLastReport().then(setReport);
      }
    } catch {
      setRunning(false);
    }
  }, [checked, customTargets]);

  const cancel = useCallback(async () => {
    await cancelScan();
    setRunning(false);
  }, []);

  const addCustom = useCallback((p: string) => {
    const v = p.trim();
    if (v && !customTargets.includes(v)) {
      const next = [...customTargets, v];
      setCustomTargets(next);
      setSetting("customTargets", JSON.stringify(next));
    }
    setCustom("");
  }, [customTargets]);

  const removeCustom = useCallback((p: string) => {
    setCustomTargets((prev) => {
      const next = prev.filter((x) => x !== p);
      setSetting("customTargets", JSON.stringify(next));
      return next;
    });
  }, []);

  // Restrict dialog -> mode: hide+showSize = "count", hide+noSize = "ignore",
  // not hidden = "noscan" (listed, contents not scanned).
  const addRestricted = useCallback(() => {
    const v = rPath.trim();
    if (!v || privates.some((x) => x.path === v)) {
      setRestrictOpen(false);
      return;
    }
    const mode = rHide ? (rShowSize ? "count" : "ignore") : "noscan";
    const next = [...privates, { path: v, mode }];
    setPrivates(next);
    setSetting("privateFolders", JSON.stringify(next));
    setRestrictOpen(false);
    setRPath("");
  }, [rPath, rHide, rShowSize, privates]);

  const removePrivate = useCallback((p: string) => {
    setPrivates((prev) => {
      const next = prev.filter((x) => x.path !== p);
      setSetting("privateFolders", JSON.stringify(next));
      return next;
    });
  }, []);

  const browse = useCallback(async () => {
    if (!isTauri) return;
    const picked = await openDialog({ directory: true });
    if (typeof picked === "string") addCustom(picked);
  }, [addCustom]);

  const fCols = folderColumns(t, {
    show: ["status"],
    hide: ["files", "folders", "confidence"],
  });

  // Scope tabs: one per scan target; custom targets get an accent tint.
  const isCustomScope = (p: string) =>
    customTargets.some((c) => c.replace(/[\\/]+$/, "") === p.replace(/[\\/]+$/, ""));
  const scopeTabs = [
    {
      id: "all",
      label: t("scope.all"),
      countText: String(report?.folders.length ?? 0),
    },
    ...(report?.targets ?? []).map((tgt) => {
      const clean = tgt.replace(/[\\/]+$/, "");
      const label = tgt === clean + "\\" || /^[a-z]:\\$/i.test(tgt)
        ? tgt
        : clean.split(/[\\/]/).pop() || tgt;
      const rows = (report?.folders ?? []).filter((f) =>
        f.path.toLowerCase().startsWith(tgt.toLowerCase()),
      );
      return {
        id: tgt,
        label,
        countText: String(rows.length),
        custom: isCustomScope(tgt),
      };
    }),
  ];
  const scopeRows =
    scope === "all"
      ? (report?.folders ?? [])
      : (report?.folders ?? []).filter((f) =>
          f.path.toLowerCase().startsWith(scope.toLowerCase()),
        );
  const toggle = (target: string, on: boolean) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(target);
      else next.delete(target);
      return next;
    });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("scan.title")}</h1>
          <div className="sub">{t("scan.subtitle")}</div>
        </div>
        <div className="row-actions">
          {running ? (
            <button className="btn danger" onClick={cancel}>
              {t("scan.cancel")}
            </button>
          ) : (
            <button
              className="btn primary"
              onClick={start}
              disabled={checked.size + customTargets.length === 0}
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
            onClick={() => setChecked(new Set(targets))}
          >
            {t("scan.selectAll")}
          </button>
          <button className="btn" onClick={() => setChecked(new Set())}>
            {t("scan.selectNone")}
          </button>
          <button
            className="btn"
            onClick={browse}
            disabled={!isTauri}
            title={t("scan.customPath")}
          >
            {t("scan.addCustom")}
          </button>
          <button className="btn" onClick={() => setRestrictOpen(true)}>
            {t("scan.restrictBtn")}
          </button>
        </div>
        <div className="panel-body" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 20px" }}>
          {targets.map((target) => (
            <label className="check" key={target}>
              <input
                type="checkbox"
                checked={checked.has(target)}
                onChange={(e) => toggle(target, e.target.checked)}
              />
              <span className="mono">{target}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">{t("scan.customSection")}</div>
        <div className="panel-body flex">
          <input
            className="input grow"
            placeholder={t("scan.customPath")}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addCustom(custom)}
          />
          <button className="btn" onClick={() => addCustom(custom)}>
            {t("scan.add")}
          </button>
          <button className="btn" onClick={browse} disabled={!isTauri}>
            {t("scan.browse")}
          </button>
        </div>
        {customTargets.length > 0 && (
          <div className="panel-body" style={{ paddingTop: 0 }}>
            {customTargets.map((c) => (
              <label className="check custom-target" key={c}>
                <input type="checkbox" checked onChange={() => removeCustom(c)} />
                <span className="mono">{c}</span>
                <button
                  className="btn"
                  style={{ padding: "0 6px", fontSize: 10 }}
                  title={t("scan.remove")}
                  onClick={() => removeCustom(c)}
                >
                  ✕
                </button>
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-head">
          {t("scan.privateSection")}
          <span className="count">{privates.length}</span>
          <span className="spacer" />
          <button className="btn" onClick={() => setRestrictOpen(true)}>
            {t("scan.restrictBtn")}
          </button>
        </div>
        {privates.length > 0 && (
          <div className="panel-body" style={{ paddingTop: 0 }}>
            {privates.map((p) => (
              <div key={p.path} className="check" style={{ justifyContent: "space-between" }}>
                <span>
                  <span className="mono">{p.path}</span>
                  <span className="muted" style={{ marginLeft: 8 }}>
                    {t(`scan.private_${p.mode}`)}
                  </span>
                </span>
                <button
                  className="btn"
                  style={{ padding: "0 6px", fontSize: 10 }}
                  onClick={() => removePrivate(p.path)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {(running || progress) && (
        <div className="panel">
          <div className="panel-head">
            {running ? t("scan.scanning") : progress?.cancelled ? t("scan.cancelled") : t("scan.done")}
          </div>
          <div className="panel-body">
            <div className={running ? "progress indeterminate" : "progress"}>
              <div style={{ width: running ? undefined : "100%" }} />
            </div>
            <div className="scan-current" style={{ marginTop: 6 }}>
              {progress?.current_path || ""}
            </div>
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
              {progress
                ? `${t("table.folders")}: ${progress.dirs_scanned} · ${t("table.files")}: ${progress.files_seen} · ${t("common.items", { count: progress.entries_found })}`
                : ""}
            </div>
            {report && (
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
          </div>
        </div>
      )}

      <DataTable
        tableId="scan_results"
        title={t("scan.results")}
        columns={fCols}
        tabs={scopeTabs}
        activeTab={scope}
        onTabChange={setScope}
        rows={scopeRows}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, fCols, { info: setDetail })}
        onRowDblClick={setDetail}
        rowClassName={(r) =>
          r.first_seen_at && r.first_seen_at === report?.finished_at
            ? "is-new"
            : undefined
        }
        style={{ flex: 1 }}
      />
      <DetailsModal
        entry={detail}
        onClose={() => setDetail(null)}
        onChanged={() => getLastReport().then(setReport)}
      />

      {restrictOpen && (
        <div className="modal-backdrop" onClick={() => setRestrictOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">{t("scan.restrictTitle")}</div>
            <div className="modal-body">
              <div className="filter-row">
                <input
                  className="input grow"
                  placeholder="D:\\Photos"
                  value={rPath}
                  onChange={(e) => setRPath(e.target.value)}
                />
                <button
                  className="btn"
                  disabled={!isTauri}
                  onClick={async () => {
                    const p = await openDialog({ directory: true });
                    if (typeof p === "string") setRPath(p);
                  }}
                >
                  {t("scan.browse")}
                </button>
              </div>
              <label className="check" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={rHide}
                  onChange={(e) => setRHide(e.target.checked)}
                />
                {t("scan.restrictHide")}
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={rShowSize}
                  disabled={!rHide}
                  onChange={(e) => setRShowSize(e.target.checked)}
                />
                {t("scan.restrictShowSize")}
              </label>
              <div className="muted" style={{ marginTop: 6, fontSize: 11 }}>
                {rHide
                  ? rShowSize
                    ? t("scan.privateCount")
                    : t("scan.privateIgnore")
                  : t("scan.privateNoscan")}
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setRestrictOpen(false)}>
                {t("detail.close")}
              </button>
              <button
                className="btn primary"
                onClick={addRestricted}
                disabled={!rPath.trim()}
              >
                {t("scan.add")}
              </button>
            </div>
          </div>
        </div>
      )}

      {report && report.denied_paths.length > 0 && (
        <div className="panel">
          <div className="panel-head">
            {t("scan.denied")} ({report.denied_paths.length})
          </div>
          <div className="table-wrap" style={{ maxHeight: 140 }}>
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
      )}
    </>
  );
}
