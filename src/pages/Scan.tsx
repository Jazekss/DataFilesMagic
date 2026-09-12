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
  const [privPath, setPrivPath] = useState("");
  const [privMode, setPrivMode] = useState("count");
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

  const addPrivate = useCallback(() => {
    const v = privPath.trim();
    if (!v || privates.some((x) => x.path === v)) return;
    const next = [...privates, { path: v, mode: privMode }];
    setPrivates(next);
    setSetting("privateFolders", JSON.stringify(next));
    setPrivPath("");
  }, [privPath, privMode, privates]);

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
        <div className="panel-head">{t("scan.privateSection")}</div>
        <div className="panel-body flex">
          <input
            className="input grow"
            placeholder="D:\\Photos"
            value={privPath}
            onChange={(e) => setPrivPath(e.target.value)}
          />
          <select
            className="input"
            style={{ width: 200 }}
            value={privMode}
            onChange={(e) => setPrivMode(e.target.value)}
          >
            <option value="count">{t("scan.privateCount")}</option>
            <option value="noscan">{t("scan.privateNoscan")}</option>
            <option value="ignore">{t("scan.privateIgnore")}</option>
          </select>
          <button className="btn" onClick={addPrivate}>
            {t("scan.add")}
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
                {t("lookup.queue", { count: lookupQueueSize() })}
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
        style={{ flex: 1 }}
      />
      <DetailsModal
        entry={detail}
        onClose={() => setDetail(null)}
        onChanged={() => getLastReport().then(setReport)}
      />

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
