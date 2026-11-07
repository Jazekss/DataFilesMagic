import { useCallback, useEffect, useMemo, useState } from "react";
import type { FolderEntry, OnlineHit, ScanReport } from "../types";
import {
  getLastReport,
  isStructuralFolder,
  onlineIdentify,
  removeFolderOverride,
  setFolderOverride,
  setIgnored,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { DetailsModal } from "../components/DetailsModal";
import { folderColumns, pathContextMenu } from "../lib/columns";
import { buildFolderTree } from "../lib/collapse";
import { useRememberedSelection } from "../lib/bulk";

type Tab = "unknown" | "online" | "personal" | "appdata" | "gamedata" | "cache" | "ignored";

/** The user's own files: marked by the user, or inside a library folder. */
const LIBRARY = /\\users\\[^\\]+\\(videos|pictures|music|downloads|desktop|onedrive[^\\]*)(\\|$)/i;
const isPersonal = (f: FolderEntry) => f.detected_type === "user_data" || LIBRARY.test(f.path);
const isSave = (f: FolderEntry) => f.detected_type.includes("save");

const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();

/**
 * Folders nobody claimed after the scan + owner attribution:
 * - Unknown: no owner at all (portable apps, leftovers, user data);
 * - Found online: the background Steam/Wikipedia lookup has a suggestion
 *   (accept it with one click, or type your own owner);
 * - Possible app / game data, cache, ignored.
 * Structural folders (drive roots, Program Files, ProgramData, user
 * profile, AppData\Local...) and container rows are never listed.
 */
export function UnknownFolders() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>("unknown");
  const [detail, setDetail] = useState<FolderEntry | null>(null);
  const [hits, setHits] = useState<Record<string, OnlineHit>>({});
  const [looking, setLooking] = useState(false);
  const [sel, setSel] = useRememberedSelection("unknown");

  const load = useCallback(() => {
    getLastReport().then(setReport);
  }, []);
  useEffect(load, [load]);

  const targets = useMemo(() => report?.targets ?? [], [report]);
  const live = useMemo(
    () =>
      (report?.folders ?? []).filter(
        (f) =>
          f.exists !== false &&
          !f.is_container &&
          f.risk !== "red" &&
          !isStructuralFolder(f.path, targets),
      ),
    [report, targets],
  );
  // A folder inside an owned folder belongs to that owner - not unknown.
  const ownedRoots = useMemo(
    () => live.filter((f) => f.owner_app).map((f) => norm(f.path)),
    [live],
  );
  const insideOwned = useCallback(
    (f: FolderEntry) => {
      const p = norm(f.path);
      return ownedRoots.some((o) => p.startsWith(o + "\\"));
    },
    [ownedRoots],
  );

  const unknownAll = useMemo(
    () =>
      live.filter(
        (f) =>
          !f.is_ignored &&
          !f.owner_app &&
          !insideOwned(f) &&
          // Personal folders and game saves have their own tabs.
          !isPersonal(f) &&
          !isSave(f) &&
          (f.detected_type === "unknown" ||
            f.detected_type === "app_data" ||
            f.detected_type.includes("portable") ||
            f.confidence < 50),
      ),
    [live, insideOwned],
  );

  // Automatic background lookup for unknown names (cached in the backend).
  useEffect(() => {
    const names = [...new Set(unknownAll.map((f) => f.name))].slice(0, 40);
    if (names.length === 0) return;
    let stop = false;
    setLooking(true);
    onlineIdentify(names)
      .then((list) => {
        if (stop) return;
        const m: Record<string, OnlineHit> = {};
        for (const h of list) if (h.kind !== "unknown" && h.title) m[h.query] = h;
        setHits(m);
      })
      .catch(() => {})
      .finally(() => !stop && setLooking(false));
    return () => {
      stop = true;
    };
  }, [unknownAll]);

  const withHint = (f: FolderEntry): FolderEntry => {
    const h = hits[f.name];
    if (!h) return f;
    // Display-only copy: the suggestion shows in the Owner/Type columns
    // until the user accepts it (right-click).
    return {
      ...f,
      owner_app: `🌐 ${h.title}`,
      owner_source: h.source,
      detected_type: h.kind === "game" ? "game_data" : "app_data",
      note: `${h.title} (${h.source})`,
    };
  };

  const byTab: Record<Tab, FolderEntry[]> = {
    unknown: unknownAll.filter((f) => !hits[f.name]),
    online: unknownAll.filter((f) => hits[f.name]).map(withHint),
    personal: live.filter((f) => !f.is_ignored && isPersonal(f) && (!f.owner_app || f.detected_type === "user_data")),
    appdata: live.filter(
      (f) => f.detected_type === "app_data" && !f.is_ignored && !insideOwned(f),
    ),
    gamedata: live.filter(
      (f) =>
        !f.is_ignored &&
        !insideOwned(f) &&
        (f.detected_type.includes("game") || f.detected_type.includes("save")),
    ),
    cache: live.filter((f) => f.risk === "green" && !f.is_ignored),
    ignored: (report?.folders ?? []).filter((f) => f.is_ignored),
  };

  const rows = byTab[tab];
  const tree = buildFolderTree(
    rows,
    (p) => isStructuralFolder(p, targets),
    (path, kids) => ({
      ...kids[0],
      path,
      name: path.split("\\").pop() || path,
      parent_path: path.slice(0, path.lastIndexOf("\\")),
      size_bytes: kids.reduce((s, k) => s + k.size_bytes, 0),
      owner_app: null,
      note: null,
      is_container: true,
      detected_type: "container",
    }),
  );

  const accept = async (f: FolderEntry) => {
    const h = hits[f.name];
    if (!h) return;
    await setFolderOverride(f.path, h.title, h.kind === "game" ? "game" : "app", `online: ${h.source}`);
    setNotice(t("unknown.labelSaved"));
    load();
  };

  const tabs = [
    { id: "unknown", label: t("unknown.tabUnknown"), count: byTab.unknown.length },
    { id: "online", label: t("unknown.tabOnline"), count: byTab.online.length },
    { id: "personal", label: t("unknown.tabPersonal"), count: byTab.personal.length },
    { id: "appdata", label: t("unknown.tabAppData"), count: byTab.appdata.length },
    { id: "gamedata", label: t("unknown.tabGameData"), count: byTab.gamedata.length },
    { id: "cache", label: t("unknown.tabCache"), count: byTab.cache.length },
    { id: "ignored", label: t("unknown.tabIgnored"), count: byTab.ignored.length },
  ];

  const cols = folderColumns(t);
  const baseMenu = pathContextMenu(t, cols, {
    labels: true,
    info: setDetail,
    onChanged: () => {
      setNotice(t("unknown.labelSaved"));
      load();
    },
  });

  return (
    <>
      {looking && <div className="page-note">{t("apps.identifying")}</div>}

      {notice && <div className="banner">{notice}</div>}

      <TableShell
        tableId={`unknown_${tab}`}
        tabs={tabs}
        activeTab={tab}
        onTabChange={(id) => {
          setTab(id as Tab);
          setSel(new Set());
        }}
        style={{ flex: 1 }}
        columns={cols}
        rows={tree.rows}
        treeParent={tree.parentOf}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        selection={sel}
        onSelectionChange={setSel}
        contextMenu={(row, col) => {
          // Several rows selected (Ctrl/Shift+click): bulk actions only.
          if (sel.size > 1 && sel.has(row.path)) {
            const paths = [...sel];
            const bulk = (fn: (p: string) => Promise<unknown>) => () =>
              void Promise.all(paths.map(fn)).then(() => {
                setSel(new Set());
                setNotice(t("unknown.bulkDone", { n: paths.length }));
                load();
              });
            return [
              { label: t("unknown.bulkTitle", { n: paths.length }), disabled: true, onClick: () => {} },
              { separator: true },
              {
                label: t("unknown.markPersonal"),
                onClick: bulk((p) => setFolderOverride(p, t("unknown.personalOwner"), "personal", "")),
              },
              { label: t("unknown.bulkApp"), onClick: bulk((p) => setFolderOverride(p, "", "app", "")) },
              { label: t("unknown.bulkGame"), onClick: bulk((p) => setFolderOverride(p, "", "game", "")) },
              { label: t("unknown.bulkSave"), onClick: bulk((p) => setFolderOverride(p, "", "save", "")) },
              { label: t("unknown.bulkCache"), onClick: bulk((p) => setFolderOverride(p, "", "cache", "")) },
              { separator: true },
              { label: t("ctx.markIgnored"), onClick: bulk((p) => setIgnored(p, true)) },
              { label: t("unknown.bulkReset"), onClick: bulk((p) => removeFolderOverride(p)) },
              { separator: true },
              { label: t("unknown.bulkClear"), onClick: () => setSel(new Set()) },
            ];
          }
          const items = [...(baseMenu(row, col) ?? [])];
          if (!row.is_container) {
            const marked = row.detected_type === "user_data";
            items.unshift(
              {
                label: marked ? t("unknown.unmarkPersonal") : t("unknown.markPersonal"),
                onClick: () =>
                  void (marked
                    ? removeFolderOverride(row.path)
                    : setFolderOverride(row.path, t("unknown.personalOwner"), "personal", "")
                  ).then(load),
              },
              { separator: true },
            );
          }
          if (hits[row.name]) {
            return [
              {
                label: t("unknown.accept", { name: hits[row.name].title }),
                onClick: () => void accept(row),
              },
              { separator: true },
              ...items,
            ];
          }
          return items;
        }}
        onRowDblClick={setDetail}
        emptyText={t("unknown.empty")}
        info={
          tab === "online"
            ? t("unknown.onlineHint")
            : tab === "personal"
              ? t("unknown.personalHint")
              : t("unknown.hint")
        }
      />
      <DetailsModal entry={detail} onClose={() => setDetail(null)} onChanged={load} />
    </>
  );
}
