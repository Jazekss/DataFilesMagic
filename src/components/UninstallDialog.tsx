import { useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { CleanupReport, InstalledApp, Leftover } from "../types";
import {
  cleanupLeftovers,
  fmtBytes,
  getLeftovers,
  isAppInstalled,
  isTauri,
  openPath,
  uninstallApp,
} from "../lib/api";
import { useI18n } from "../lib/i18n";

type Phase = "confirm" | "running" | "loading" | "list" | "keep" | "working" | "done";

/**
 * Uninstall helper (Geek-Uninstaller style):
 * 1. runs the vendor uninstaller and waits until the app is gone;
 * 2. lists leftovers (folders + registry keys) - strong matches pre-checked;
 * 3. checked items are removed (Recycle Bin / .reg backup), unchecked
 *    strong items can be moved to a folder the user picks *every time*,
 *    into `<folder>\<App name>\` with an info file (name, version, paths).
 */
export function UninstallDialog({
  app,
  onClose,
  onDone,
}: {
  app: InstalledApp | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>("confirm");
  const [items, setItems] = useState<Leftover[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [report, setReport] = useState<CleanupReport | null>(null);
  const [err, setErr] = useState("");
  // Unattended uninstall (no vendor wizard) - default on.
  const [silent, setSilent] = useState(true);
  const [usedSilent, setUsedSilent] = useState(false);
  const poll = useRef<number | null>(null);

  useEffect(() => {
    setPhase("confirm");
    setItems([]);
    setChecked(new Set());
    setReport(null);
    setErr("");
    return () => {
      if (poll.current) window.clearInterval(poll.current);
    };
  }, [app]);

  if (!app) return null;

  const stopPoll = () => {
    if (poll.current) window.clearInterval(poll.current);
    poll.current = null;
  };

  const findLeftovers = async (afterUninstall = true) => {
    stopPoll();
    setPhase("loading");
    try {
      const list = await getLeftovers(app);
      // Without a finished uninstall the app may still be installed: never
      // pre-check its install folder / uninstall entry in that case.
      const stillThere =
        !afterUninstall && !!app.uninstall_command && (await isAppInstalled(app).catch(() => true));
      setItems(list);
      setChecked(
        new Set(
          list
            .filter((l) => l.strong)
            .filter((l) => !(stillThere && (l.zone === "install" || l.zone === "uninstall_entry")))
            .map((l) => l.path),
        ),
      );
      setPhase("list");
    } catch (e) {
      setErr(String(e));
      setPhase("list");
    }
  };

  const startUninstall = async () => {
    setErr("");
    try {
      setUsedSilent(await uninstallApp(app.uninstall_command!, app.registry_key, silent));
    } catch (e) {
      setErr(String(e));
      return;
    }
    setPhase("running");
    if (!isTauri) {
      window.setTimeout(() => findLeftovers(true), 600);
      return;
    }
    // Poll until the registry entry / install dir is gone.
    let firstMiss = 0;
    poll.current = window.setInterval(async () => {
      const still = await isAppInstalled(app).catch(() => true);
      if (!still) {
        // Give the uninstaller a moment to finish deleting files.
        firstMiss += 1;
        if (firstMiss >= 2) findLeftovers(true);
      }
    }, 2500);
  };

  const toggle = (p: string) =>
    setChecked((prev) => {
      const n = new Set(prev);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  const del = items.filter((l) => checked.has(l.path));
  // Unchecked *strong* items are the user's "keep" choice (saves etc.);
  // unchecked weak matches probably belong to something else - left alone.
  const keep = items.filter((l) => !checked.has(l.path) && l.strong);

  const run = async (keepRoot: string | null, keepList: Leftover[]) => {
    setPhase("working");
    try {
      const r = await cleanupLeftovers(app, del, keepList, keepRoot);
      setReport(r);
    } catch (e) {
      setReport({
        deleted: [],
        kept: [],
        keep_folder: null,
        reg_backup: null,
        errors: [String(e)],
      });
    }
    setPhase("done");
    onDone?.();
  };

  const confirmRemove = () => {
    if (keep.length > 0) setPhase("keep");
    else run(null, []);
  };

  const pickKeepFolder = async () => {
    const picked = isTauri
      ? await openDialog({ directory: true, title: t("uninst.pickKeep") })
      : "D:\\Kept";
    if (typeof picked === "string" && picked) run(picked, keep);
  };

  const zoneLabel = (l: Leftover) =>
    l.kind === "registry"
      ? t("uninst.zoneRegistry")
      : t(`uninst.zone.${l.zone}`) || l.zone;

  const close = () => {
    stopPoll();
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={phase === "working" ? undefined : close}>
      <div className="modal uninst" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>
            {t("uninst.title")}: <b>{app.name}</b>
            {app.version && <span className="muted"> {app.version}</span>}
          </span>
          <span className="spacer" />
          <button className="btn" onClick={close} disabled={phase === "working"}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          {err && <div className="error-box">{err}</div>}

          {phase === "confirm" && (
            <>
              <p>
                {app.uninstall_command ? t("uninst.confirm") : t("uninst.noUninstaller")}
              </p>
              {app.uninstall_command && (
                <label className="row" style={{ gap: 6 }}>
                  <input type="checkbox" checked={silent} onChange={(e) => setSilent(e.target.checked)} />
                  <span>{t("uninst.silent")}</span>
                </label>
              )}
              {app.uninstall_command && !app.registry_key?.toUpperCase().startsWith("HKCU") && (
                <p className="muted small">{t("uninst.adminNote")}</p>
              )}
            </>
          )}

          {phase === "running" && (
            <>
              <div className="progress indeterminate"><div /></div>
              <p>{usedSilent ? t("uninst.waitingSilent") : t("uninst.waiting")}</p>
            </>
          )}

          {(phase === "loading" || phase === "working") && (
            <>
              <div className="progress indeterminate"><div /></div>
              <p>{phase === "loading" ? t("uninst.searching") : t("uninst.working")}</p>
            </>
          )}

          {phase === "list" && (
            <>
              {items.length === 0 ? (
                <p>{t("uninst.clean")}</p>
              ) : (
                <>
                  <p className="muted">{t("uninst.listHint")}</p>
                  <table className="uninst-list">
                    <tbody>
                      {items.map((l) => (
                        <tr key={l.path} className={checked.has(l.path) ? "" : "unchecked"}>
                          <td>
                            <input
                              type="checkbox"
                              checked={checked.has(l.path)}
                              onChange={() => toggle(l.path)}
                            />
                          </td>
                          <td className="muted nowrap">{zoneLabel(l)}</td>
                          <td className="path" title={l.link_target ? `→ ${l.link_target}` : l.path}>
                            {l.path}
                            {l.saves && <span className="tag tag-saves">{t("uninst.saves")}</span>}
                            {!l.strong && <span className="tag">{t("uninst.weak")}</span>}
                            {l.is_link && <span className="tag">⇢ {t("uninst.linked")}</span>}
                          </td>
                          <td className="num nowrap">
                            {l.kind === "folder" ? fmtBytes(l.size_bytes) : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="muted small">{t("uninst.safety")}</p>
                </>
              )}
            </>
          )}

          {phase === "keep" && (
            <>
              <p>{t("uninst.keepAsk", { n: keep.length })}</p>
              <ul className="uninst-keep">
                {keep.map((k) => (
                  <li key={k.path}>{k.path}</li>
                ))}
              </ul>
              <p className="muted small">{t("uninst.keepHint", { name: app.name })}</p>
            </>
          )}

          {phase === "done" && report && (
            <>
              <p>
                {t("uninst.doneDeleted", { n: report.deleted.length })}
                {report.kept.length > 0 && <> · {t("uninst.doneKept", { n: report.kept.length })}</>}
              </p>
              {report.keep_folder && (
                <p>
                  {t("uninst.keptIn")}{" "}
                  <a href="#" onClick={(e) => { e.preventDefault(); openPath(report.keep_folder!); }}>
                    {report.keep_folder}
                  </a>
                </p>
              )}
              {report.reg_backup && (
                <p className="muted small">
                  {t("uninst.regBackup")}{" "}
                  <a href="#" onClick={(e) => { e.preventDefault(); openPath(report.reg_backup!); }}>
                    {report.reg_backup}
                  </a>
                </p>
              )}
              {report.elevated && <p className="muted small">{t("uninst.elevated")}</p>}
              {report.errors.length > 0 && (
                <div className="error-box">
                  {report.errors.map((e, i) => (
                    <div key={i}>{e}</div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        <div className="modal-foot">
          {phase === "confirm" && (
            <>
              {app.uninstall_command && (
                <button className="btn danger" onClick={startUninstall}>
                  {t("uninst.run")}
                </button>
              )}
              <button className="btn" onClick={() => findLeftovers(false)}>
                {t("uninst.onlyLeftovers")}
              </button>
              <span className="spacer" />
              <button className="btn" onClick={close}>{t("common.cancel")}</button>
            </>
          )}
          {phase === "running" && (
            <>
              <button className="btn primary" onClick={() => findLeftovers(true)}>
                {t("uninst.finished")}
              </button>
              <span className="spacer" />
              <button className="btn" onClick={close}>{t("common.cancel")}</button>
            </>
          )}
          {phase === "list" && (
            <>
              {items.length > 0 && (
                <button className="btn danger" onClick={confirmRemove} disabled={del.length === 0 && keep.length === 0}>
                  {t("uninst.remove", { n: del.length })}
                </button>
              )}
              <span className="spacer" />
              <button className="btn" onClick={close}>{t("common.close")}</button>
            </>
          )}
          {phase === "keep" && (
            <>
              <button className="btn primary" onClick={pickKeepFolder}>
                {t("uninst.keepMove")}
              </button>
              <button className="btn" onClick={() => run(null, [])}>
                {t("uninst.keepLeave")}
              </button>
              <span className="spacer" />
              <button className="btn" onClick={() => setPhase("list")}>{t("common.back")}</button>
            </>
          )}
          {phase === "done" && (
            <>
              <span className="spacer" />
              <button className="btn primary" onClick={close}>{t("common.close")}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
