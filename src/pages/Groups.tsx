import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { FolderEntry, ScanProgress, ScanReport } from "../types";
import {
  getLastReport,
  getSetting,
  isTauri,
  setSetting,
  startScan,
} from "../lib/api";
import { fmtBytes } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { DataTable } from "../components/DataTable";
import { folderColumns, pathContextMenu } from "../lib/columns";

const SETTINGS_KEY = "groupRoots";

function tableIdFor(root: string): string {
  const s = root
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `groups_${s.slice(0, 48) || "root"}`;
}

export function Groups() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);
  const [roots, setRoots] = useState<string[]>([]);
  const [custom, setCustom] = useState("");
  const [scanning, setScanning] = useState(false);
  const unlisten = useRef<(() => void) | null>(null);

  const reload = useCallback(() => {
    getLastReport().then(setReport);
  }, []);

  useEffect(() => {
    reload();
    getSetting(SETTINGS_KEY).then((v) => {
      try {
        const list = v ? (JSON.parse(v) as string[]) : [];
        setRoots(Array.isArray(list) ? list : []);
      } catch {
        setRoots([]);
      }
    });
    if (isTauri) {
      listen<ScanProgress>("scan-progress", (e) => {
        if (e.payload.done) {
          setScanning(false);
          reload();
        }
      }).then((u) => {
        unlisten.current = u;
      });
    }
    return () => unlisten.current?.();
  }, [reload]);

  const saveRoots = useCallback((list: string[]) => {
    setRoots(list);
    setSetting(SETTINGS_KEY, JSON.stringify(list));
  }, []);

  const addRoot = useCallback(
    (p: string) => {
      const v = p.trim();
      if (v && !roots.includes(v)) saveRoots([...roots, v]);
      setCustom("");
    },
    [roots, saveRoots],
  );

  const browse = useCallback(async () => {
    if (!isTauri) return;
    const picked = await openDialog({ directory: true });
    if (typeof picked === "string") addRoot(picked);
  }, [addRoot]);

  const scanRoot = useCallback(async (root: string) => {
    setScanning(true);
    try {
      await startScan([root]);
      if (!isTauri) {
        setScanning(false);
        reload();
      }
    } catch {
      setScanning(false);
    }
  }, [reload]);

  // Group scanned folders by their parent path; custom roots always show.
  const folders = (report?.folders ?? []).filter((f) => f.exists !== false);
  const byParent = new Map<string, FolderEntry[]>();
  for (const f of folders) {
    const k = f.parent_path || "(root)";
    const list = byParent.get(k) ?? [];
    list.push(f);
    byParent.set(k, list);
  }
  const groups = [...byParent.entries()]
    .map(([root, items]) => ({
      root,
      items,
      total: items.reduce((s, i) => s + i.size_bytes, 0),
    }))
    .sort((a, b) => b.total - a.total);
  const covered = new Set([...byParent.keys()].map((k) => k.toLowerCase()));
  const uncoveredRoots = roots.filter(
    (r) => !covered.has(r.replace(/\\+$/, "").toLowerCase()),
  );

  const cols = folderColumns(t);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("groups.title")}</h1>
          <div className="sub">{t("groups.subtitle")}</div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">{t("groups.customRoots")}</div>
        <div className="panel-body flex">
          <input
            className="input grow"
            placeholder={t("groups.customPath")}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addRoot(custom)}
          />
          <button className="btn" onClick={() => addRoot(custom)}>
            {t("scan.add")}
          </button>
          <button className="btn" onClick={browse} disabled={!isTauri}>
            {t("scan.browse")}
          </button>
        </div>
        {roots.length > 0 && (
          <div className="panel-body" style={{ paddingTop: 0 }}>
            {roots.map((r) => (
              <label className="check" key={r}>
                <span className="mono">{r}</span>
                <button
                  className="btn"
                  style={{ marginLeft: 8 }}
                  onClick={() => scanRoot(r)}
                  disabled={scanning || !isTauri}
                >
                  {t("groups.scanThis")}
                </button>
                <button
                  className="btn"
                  onClick={() => saveRoots(roots.filter((x) => x !== r))}
                >
                  {t("groups.remove")}
                </button>
              </label>
            ))}
          </div>
        )}
      </div>

      {groups.length === 0 && uncoveredRoots.length === 0 && (
        <div className="panel">
          <div className="panel-body">
            <div className="empty-state">{t("groups.empty")}</div>
          </div>
        </div>
      )}

      {uncoveredRoots.map((root) => (
        <div className="panel" key={root}>
          <div className="panel-head">
            <span className="path">{root}</span>
            <span className="spacer" />
            <button
              className="btn"
              disabled={scanning || !isTauri}
              onClick={() => scanRoot(root)}
            >
              {t("groups.scanThis")}
            </button>
          </div>
          <div className="panel-body">
            <div className="empty-state">{t("groups.notScanned")}</div>
          </div>
        </div>
      ))}

      {groups.map((g) => (
        <DataTable
          key={g.root}
          tableId={tableIdFor(g.root)}
          title={`${g.root}  ·  ${fmtBytes(g.total)}`}
          columns={cols}
          rows={g.items}
          rowKey={(r) => r.path}
          tooltips={settings.tooltips}
          contextMenu={pathContextMenu(t, cols)}
          maxHeight={320}
        />
      ))}
    </>
  );
}
