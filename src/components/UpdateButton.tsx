import { useEffect } from "react";
import { getSetting, openExternal } from "../lib/api";
import {
  checkUpdate,
  downloadUpdate,
  installNow,
  installOnClose,
  showBubble,
  useUpdate,
} from "../lib/updater";
import { useI18n } from "../lib/i18n";

const FIRST = 15_000;
const EVERY = 12 * 3600_000;
const BUBBLE_FOR = 30_000;

/** Title bar button + small bubble: download in the background, then restart. */
export function UpdateButton() {
  const { t } = useI18n();
  const u = useUpdate();

  useEffect(() => {
    const run = async () => {
      if ((await getSetting("autoUpdateCheck")) !== "0") await checkUpdate();
    };
    const go = () => void run().catch(() => {});
    const first = window.setTimeout(go, FIRST);
    const every = window.setInterval(go, EVERY);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);

  // An untouched offer goes away by itself; only the button keeps pulsing.
  const idleOffer = u.bubble && u.phase === "idle" && !u.error;
  useEffect(() => {
    if (!idleOffer) return;
    const id = window.setTimeout(() => showBubble(false), BUBBLE_FOR);
    return () => window.clearTimeout(id);
  }, [idleOffer]);

  if (!u.info) return null;
  const version = u.info.version;
  const page = u.info.url;
  const ready = u.phase === "ready" || u.phase === "onclose";
  const working = u.phase === "downloading" || u.phase === "installing";
  const err =
    u.error === "busy"
      ? t("update.busy")
      : u.error === "refused"
        ? t("update.refused")
        : u.error
          ? t("update.failed", { error: u.error })
          : "";

  return (
    <div className="tb-update-wrap">
      <button className={"tb-update" + (working ? "" : " is-pulsing")} onClick={() => showBubble(!u.bubble)}>
        {u.phase === "downloading"
          ? `⬇ ${u.pct}%`
          : ready
            ? `⟳ ${t("update.restart")}`
            : `⬆ ${t("update.available", { version })}`}
      </button>
      {u.bubble && (
        <div className="upd-bubble" role="status" data-tauri-drag-region="false">
          <b>{t(ready ? "update.readyTitle" : "update.newTitle", { version })}</b>
          <p>{t(ready ? "update.readyText" : u.skipped ? "update.skippedText" : "update.newText")}</p>
          {err && <p className="upd-err">{err}</p>}
          {working ? (
            <div className="upd-progress">
              <i style={{ width: `${u.phase === "installing" ? 100 : u.pct}%` }} />
              <span>{u.phase === "installing" ? t("update.installing") : `${u.pct}%`}</span>
            </div>
          ) : ready ? (
            <div className="upd-actions">
              <button className="btn primary" onClick={() => void installNow()}>
                {t("update.restart")}
              </button>
              <button className="btn" onClick={() => void installOnClose()}>
                {t("update.afterClose")}
              </button>
            </div>
          ) : (
            <div className="upd-actions">
              <button className="btn primary" onClick={() => void downloadUpdate()}>
                {t("update.download")}
              </button>
              <button className="btn" onClick={() => void openExternal(page)}>
                {t("update.page")}
              </button>
              <button className="btn" onClick={() => showBubble(false)}>
                {t("update.later")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
