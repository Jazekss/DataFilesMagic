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
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { DetailsModal } from "../components/DetailsModal";
import { folderColumns, pathContextMenu } from "../lib/columns";

const SETTINGS_KEY = "groupRoots";

function shortRootName(root: string): string {
  const parts = root.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts.slice(-2).join("\\") || root;
}

export function Groups() {
  const { t } = useI18n();
  const [detail, setDetail] = useState<FolderEntry | null>(null);
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);
  const [roots, setRoots] = useState<string[]>([]);
  const [custom, setCustom] = useState("");
  const [scanning, setScanning] = useState(false);
  const [tab, setTab] = useState<string>("");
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

  const scanRoot = useCallback(
    async (root: string) => {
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
    },
    [reload],
  );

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
  const uncovered = roots.filter(
    (r) => !covered.has(r.replace(/\\+$/, "").toLowerCase()),
  );

  const tabs = [
    ...groups.map((g) => ({
      id: g.root,
      label: shortRootName(g.root),
      count: g.items.length,
    })),
    ...uncovered.map((r) => ({
      id: r,
      label: shortRootName(r),
      count: 0,
    })),
  ];
  const activeTab = tab && tabs.some((x) => x.id === tab) ? tab : tabs[0]?.id;
  const active = groups.find((g) => g.root === activeTab);
  const isCustomUncovered = uncovered.includes(activeTab ?? "");
  const rows = active?.items ?? [];

  const cols = folderColumns(t, {
    show: ["status"],
    hide: ["files", "folders", "confidence"],
  });

  const rootControls = (
    <span
      style={{
        display: "inline-flex",
        gap: 6,
        alignItems: "center",
        width: "100%",
      }}
    >
      <span className="muted">{activeTab}</span>
      <span style={{ flex: 1 }} />
      <input
        className="input"
        style={{ width: 240 }}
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
      {roots.includes(activeTab ?? "") && (
        <>
          <button
            className="btn"
            disabled={scanning || !isTauri}
            onClick={() => scanRoot(activeTab!)}
          >
            {t("groups.scanThis")}
          </button>
          <button
            className="btn"
            onClick={() => saveRoots(roots.filter((x) => x !== activeTab))}
          >
            {t("groups.remove")}
          </button>
        </>
      )}
    </span>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("groups.title")}</h1>
          <div className="sub">{t("groups.subtitle")}</div>
        </div>
      </div>

      <TableShell
        tableId="folder_groups"
        tabs={tabs}
        activeTab={activeTab ?? ""}
        onTabChange={setTab}
        columns={cols}
        rows={rows}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={pathContextMenu(t, cols, { info: setDetail })}
        onRowDblClick={setDetail}
        emptyText={
          isCustomUncovered ? t("groups.notScanned") : t("groups.empty")
        }
        style={{ flex: 1 }}
        info={rootControls}
      />
      <DetailsModal
        entry={detail}
        onClose={() => setDetail(null)}
        onChanged={() => getLastReport().then(setReport)}
      />
    </>
  );
}
