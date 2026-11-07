import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { InstalledApp } from "../types";
import {
  fmtBytes,
  getMovePlan,
  getSetting,
  identifyExe,
  isTauri,
  listInstalledApps,
  listLauncherGames,
  listStoreApps,
  moveFolderLink,
  openExternal,
  openPath,
  registerCustomApp,
  webSearch,
  restoreMovedItem,
  setFolderOverride,
  setSetting,
  type MovePlan,
} from "../lib/api";
import { searchUrl, suggestRuleUrl } from "../lib/community";
import { useI18n } from "../lib/i18n";
import type { CtxItem } from "./ContextMenu";
import { Select } from "./Select";

/** Minimal row shape the folder actions need. */
export interface ActionRow {
  path: string;
  name: string;
  risk?: string;
  owner_app?: string | null;
  owner_source?: string | null;
  detected_type?: string;
  is_link?: boolean;
  exists?: boolean;
}

type Done = () => void;

interface AssignReq {
  row: ActionRow;
  onDone?: Done;
}
interface MoveReq {
  row: ActionRow;
  mode: "move" | "restore";
  installLocation?: string | null;
  onDone?: Done;
}

const EV_ASSIGN = "dfm:assign";
const EV_MOVE = "dfm:move";

export function requestAssign(row: ActionRow, onDone?: Done) {
  window.dispatchEvent(new CustomEvent<AssignReq>(EV_ASSIGN, { detail: { row, onDone } }));
}

export function requestMove(
  row: ActionRow,
  installLocation?: string | null,
  onDone?: Done,
) {
  window.dispatchEvent(
    new CustomEvent<MoveReq>(EV_MOVE, {
      detail: { row, mode: "move", installLocation, onDone },
    }),
  );
}

export function requestRestore(row: ActionRow, onDone?: Done) {
  window.dispatchEvent(
    new CustomEvent<MoveReq>(EV_MOVE, { detail: { row, mode: "restore", onDone } }),
  );
}

/** Picks an .exe and attributes the folder to it. */
export async function assignFromExe(row: ActionRow, onDone?: Done): Promise<void> {
  if (!isTauri) return;
  const file = await openDialog({
    multiple: false,
    directory: false,
    filters: [{ name: "Programs", extensions: ["exe"] }],
  });
  if (typeof file !== "string") return;
  const id = await identifyExe(file);
  if (id.folder) {
    await registerCustomApp({
      path: id.folder,
      name: id.product_name,
      publisher: id.publisher || undefined,
      type: "program",
    }).catch(() => {});
  }
  await setFolderOverride(row.path, id.product_name, "app", "");
  onDone?.();
}

type TFn = (k: string, v?: Record<string, string | number>) => string;

/**
 * Shared right-click items for folder rows: manual owner assignment,
 * web search, community suggestion, move-to-drive and restore.
 */
export function folderActionItems(
  t: TFn,
  row: ActionRow,
  onChanged?: Done,
  installLocation?: string | null,
): CtxItem[] {
  const red = (row.risk ?? "").includes("red");
  const gone = row.exists === false;
  const items: CtxItem[] = [{ separator: true }];
  if (!red) {
    items.push({
      label: t("fa.assign"),
      disabled: gone,
      children: [
        { label: t("fa.assignApp"), onClick: () => requestAssign(row, onChanged) },
        {
          label: t("fa.assignExe"),
          disabled: !isTauri,
          onClick: () => void assignFromExe(row, onChanged),
        },
      ],
    });
  }
  items.push({
    label: t("fa.searchOnline"),
    onClick: () => void webSearch(searchUrl(row.path), row.name),
  });
  if (row.owner_app && row.owner_source === "user_label") {
    const kind = row.detected_type === "game_data" ? "game" : "app";
    items.push({
      label: t("fa.suggest"),
      onClick: () => void openExternal(suggestRuleUrl(row.path, row.owner_app!, kind)),
    });
  }
  if (row.is_link) {
    items.push({
      label: t("fa.restore"),
      disabled: !isTauri || gone,
      onClick: () => requestRestore(row, onChanged),
    });
  } else if (!red) {
    items.push({
      label: t("fa.move"),
      disabled: !isTauri || gone,
      onClick: () => requestMove(row, installLocation, onChanged),
    });
  }
  return items;
}

/* ------------------------------------------------------------------ */

/**
 * Readable name for package-style entries: Store apps whose display name
 * could not be resolved come back as "11990MediaHub.SVGExplorer" or a bare
 * GUID. GUIDs are dropped (null), "Vendor.Product" becomes "Product".
 */
export function friendlyAppName(name: string, kind?: string): string | null {
  const n = name.trim();
  if (!n) return null;
  if (/^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(n)) return null;
  // Only package ids: Store entries or "<digits>Vendor.Product" (not "Node.js").
  if ((kind === "store" || /^\d/.test(n)) && !/\s/.test(n) && /^[\w-]+(\.[\w-]+)+$/.test(n)) {
    const last = n.split(".").pop() ?? n;
    // "SVGExplorer" -> "SVG Explorer", "WhatsAppDesktop" -> "Whats App Desktop"
    return last.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  }
  return n;
}

function AssignModal({ req, onClose }: { req: AssignReq; onClose: () => void }) {
  const { t } = useI18n();
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"app" | "game">("app");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      listInstalledApps().catch(() => []),
      listLauncherGames().catch(() => []),
      listStoreApps().catch(() => []),
    ]).then(([a, g, s]) => {
      const seen = new Set<string>();
      const all = [...a, ...g, ...s]
        .map((x) => {
          const name = friendlyAppName(x.name, x.kind);
          return name && name !== x.name ? { ...x, name, raw_name: x.name } : name ? x : null;
        })
        .filter((x): x is InstalledApp & { raw_name?: string } => {
          if (!x) return false;
          const k = x.name.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      all.sort((x, y) => x.name.localeCompare(y.name));
      setApps(all);
    });
  }, []);

  const isGame = (a: InstalledApp) => !!a.is_game || a.kind === "game";
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    // The kind picker also filters: Game shows games, Application the rest.
    const byKind = apps.filter((a) => isGame(a) === (kind === "game"));
    if (!s) return byKind;
    return byKind.filter(
      (a) =>
        a.name.toLowerCase().includes(s) ||
        (a.publisher ?? "").toLowerCase().includes(s) ||
        (a.install_location ?? "").toLowerCase().includes(s),
    );
  }, [apps, q, kind]);

  const pick = async (a: InstalledApp) => {
    setBusy(true);
    const k = isGame(a) ? "game" : kind;
    await setFolderOverride(req.row.path, a.name, k, "");
    setBusy(false);
    req.onDone?.();
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal assign-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          {t("fa.assignTitle", { name: req.row.name })}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="muted" style={{ marginBottom: 6 }}>
            {req.row.path}
          </div>
          <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
            <input
              className="input"
              autoFocus
              style={{ flex: 1 }}
              placeholder={t("fa.searchApps")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Select
              className="input"
              value={kind}
              onChange={(v) => setKind(v as "app" | "game")}
            >
              <option value="app">{t("fa.kindApp")}</option>
              <option value="game">{t("fa.kindGame")}</option>
            </Select>
          </div>
          <div style={{ maxHeight: 340, overflow: "auto" }}>
            {list.map((a) => (
              <div
                key={a.name + (a.install_location ?? "")}
                className="assign-row"
                style={{ cursor: busy ? "wait" : "pointer" }}
                title={[a.name, a.publisher, a.install_location, (a as { raw_name?: string }).raw_name]
                  .filter(Boolean)
                  .join("\n")}
                onClick={() => !busy && void pick(a)}
              >
                <b className="ar-name">{a.name}</b>
                <span className="ar-pub muted">{a.publisher ?? ""}</span>
                <span className="ar-path muted">{a.install_location ?? ""}</span>
              </div>
            ))}
            {list.length === 0 && (
              <div className="muted" style={{ padding: 6 }}>
                {t("fa.noApps")}
              </div>
            )}
          </div>
        </div>
        <div className="modal-foot">
          <button
            className="btn"
            disabled={!isTauri || busy}
            onClick={() =>
              void assignFromExe(req.row, req.onDone).then(onClose)
            }
          >
            {t("fa.assignExe")}
          </button>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Maps backend error prefixes to translated messages. */
function errText(t: TFn, e: unknown): string {
  const s = String(e);
  for (const key of ["in_use", "no_target", "same_drive", "has_links", "dest_exists", "protected", "already_link"]) {
    if (s.includes(key + ":")) return t("mv.err." + key) + "\n\n" + s;
  }
  return s;
}

function MoveModal({ req, onClose }: { req: MoveReq; onClose: () => void }) {
  const { t } = useI18n();
  const [target, setTarget] = useState<string | null>(null);
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const restore = req.mode === "restore";

  const load = useCallback(async () => {
    setError("");
    if (restore) return;
    const tg = (await getSetting("moveTarget")) ?? "";
    setTarget(tg);
    if (!tg) return;
    setLoading(true);
    try {
      setPlan(await getMovePlan(req.row.path, req.installLocation));
    } catch (e) {
      setError(errText(t, e));
    } finally {
      setLoading(false);
    }
  }, [req, restore, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const chooseTarget = async () => {
    const d = await openDialog({ directory: true });
    if (typeof d !== "string") return;
    await setSetting("moveTarget", d);
    void load();
  };

  const blocked =
    !plan ||
    plan.has_links ||
    plan.dest_exists ||
    plan.same_drive ||
    (plan.dest_free_bytes > 0 && plan.dest_free_bytes < plan.size_bytes * 1.05);

  const doMove = async () => {
    setBusy(true);
    setError("");
    try {
      if (restore) {
        await restoreMovedItem(req.row.path);
        setResult(t("mv.restored"));
      } else {
        const r = await moveFolderLink(req.row.path, req.row.owner_app);
        setResult(
          t("mv.done", { dest: r.target }) +
            (r.leftover ? "\n" + t("mv.leftover", { path: r.leftover }) : ""),
        );
      }
      req.onDone?.();
    } catch (e) {
      setError(errText(t, e));
      if (!restore) void load();
    } finally {
      setBusy(false);
    }
  };

  const owner = req.row.owner_app || req.row.name;

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          {restore ? t("mv.restoreTitle") : t("mv.title")}
          <span className="spacer" />
          <button className="btn" disabled={busy} onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body" style={{ whiteSpace: "pre-wrap" }}>
          {result ? (
            <div>{result}</div>
          ) : (
            <>
              <div className="mv-warn">
                ⚠ {t("mv.closeApp", { app: owner })}
              </div>
              <div className="modal-sec">{t("mv.from")}</div>
              <div>{req.row.path}</div>

              {!restore && target === "" && (
                <>
                  <div className="modal-sec">{t("mv.to")}</div>
                  <div className="muted">{t("mv.noTarget")}</div>
                  <button className="btn primary" style={{ marginTop: 6 }} onClick={chooseTarget}>
                    {t("mv.chooseTarget")}
                  </button>
                </>
              )}

              {!restore && loading && <div className="muted">{t("mv.checking")}</div>}

              {!restore && plan && (
                <>
                  <div className="modal-sec">{t("mv.to")}</div>
                  <div>
                    {plan.dest}{" "}
                    <button className="btn" onClick={chooseTarget}>
                      {t("mv.change")}
                    </button>
                  </div>
                  <div className="modal-sec">{t("mv.size")}</div>
                  <div>
                    {fmtBytes(plan.size_bytes)} · {plan.file_count} {t("table.files").toLowerCase()}
                    {plan.dest_free_bytes > 0 &&
                      " · " + t("mv.free", { free: fmtBytes(plan.dest_free_bytes) })}
                  </div>
                  {(plan.in_use || plan.processes.length > 0) && (
                    <div className="mv-err">
                      {t("mv.inUse")}
                      {plan.processes.length > 0 && ": " + plan.processes.join(", ")}
                    </div>
                  )}
                  {plan.same_drive && <div className="mv-err">{t("mv.err.same_drive")}</div>}
                  {plan.has_links && <div className="mv-err">{t("mv.err.has_links")}</div>}
                  {plan.dest_exists && <div className="mv-err">{t("mv.err.dest_exists")}</div>}
                  {plan.dest_free_bytes > 0 &&
                    plan.dest_free_bytes < plan.size_bytes * 1.05 && (
                      <div className="mv-err">{t("mv.noSpace")}</div>
                    )}
                  <div className="modal-sec">{t("mv.how")}</div>
                  <div className="muted">{t("mv.explain")}</div>
                </>
              )}
              {restore && <div className="muted" style={{ marginTop: 8 }}>{t("mv.restoreExplain")}</div>}

              {(restore || plan) && (
                <label className="check" style={{ display: "block", marginTop: 10 }}>
                  <input
                    type="checkbox"
                    checked={closed}
                    onChange={(e) => setClosed(e.target.checked)}
                  />{" "}
                  {t("mv.confirmClosed", { app: owner })}
                </label>
              )}
              {error && <div className="mv-err">{error}</div>}
            </>
          )}
        </div>
        <div className="modal-foot">
          {result ? (
            <>
              {!restore && plan && (
                <button className="btn" onClick={() => openPath(plan.dest)}>
                  {t("ctx.openFolder")}
                </button>
              )}
              <span className="spacer" />
              <button className="btn primary" onClick={onClose}>
                {t("common.close")}
              </button>
            </>
          ) : (
            <>
              {!restore && plan && (
                <button className="btn" disabled={busy || loading} onClick={() => void load()}>
                  {t("mv.recheck")}
                </button>
              )}
              <span className="spacer" />
              <button className="btn" disabled={busy} onClick={onClose}>
                {t("common.cancel")}
              </button>
              <button
                className="btn primary"
                disabled={busy || !closed || (!restore && (blocked || plan?.in_use))}
                onClick={() => void doMove()}
              >
                {busy
                  ? t("mv.working")
                  : restore
                    ? t("mv.restoreBtn")
                    : t("mv.moveBtn")}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Mount once (App.tsx). Listens for requestAssign/requestMove events. */
export function FolderActionsHost() {
  const [assign, setAssign] = useState<AssignReq | null>(null);
  const [move, setMove] = useState<MoveReq | null>(null);

  useEffect(() => {
    const a = (e: Event) => setAssign((e as CustomEvent<AssignReq>).detail);
    const m = (e: Event) => setMove((e as CustomEvent<MoveReq>).detail);
    window.addEventListener(EV_ASSIGN, a);
    window.addEventListener(EV_MOVE, m);
    return () => {
      window.removeEventListener(EV_ASSIGN, a);
      window.removeEventListener(EV_MOVE, m);
    };
  }, []);

  return (
    <>
      {assign && <AssignModal req={assign} onClose={() => setAssign(null)} />}
      {move && <MoveModal req={move} onClose={() => setMove(null)} />}
    </>
  );
}
