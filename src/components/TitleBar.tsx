import { useCallback, useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isAdmin, isTauri, openExternal, restartAsAdmin } from "../lib/api";
import { checkForUpdate, type UpdateInfo } from "../lib/community";
import { useI18n } from "../lib/i18n";
import logo from "../assets/logo.png";

export function TitleBar() {
  const { t } = useI18n();
  const [maximized, setMaximized] = useState(false);
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    isAdmin().then(setAdmin).catch(() => setAdmin(false));
  }, []);
  // A newer release on GitHub: a button before the admin shield.
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  useEffect(() => {
    checkForUpdate().then(setUpdate).catch(() => {});
  }, []);
  // window.alert is not shown in the app window - use an inline note.
  const [adminMsg, setAdminMsg] = useState("");
  const elevate = () =>
    restartAsAdmin().catch((e) => {
      setAdminMsg(String(e).includes("dev_build") ? t("admin.devBuild") : t("admin.refused"));
      window.setTimeout(() => setAdminMsg(""), 6000);
    });

  useEffect(() => {
    if (!isTauri) return;
    const win = getCurrentWindow();
    win.isMaximized().then(setMaximized).catch(() => {});
    const un = win.onResized(() => {
      win.isMaximized().then(setMaximized).catch(() => {});
    });
    return () => {
      un.then((f) => f()).catch(() => {});
    };
  }, []);

  const onDrag = useCallback((e: React.MouseEvent) => {
    if (!isTauri) return;
    if (e.buttons === 1 && e.detail === 1) {
      getCurrentWindow()
        .startDragging()
        .catch(() => {});
    } else if (e.detail === 2) {
      getCurrentWindow()
        .toggleMaximize()
        .catch(() => {});
    }
  }, []);

  const win = () => getCurrentWindow();

  return (
    <div className="titlebar">
      <div className="tb-drag" data-tauri-drag-region onMouseDown={onDrag} />
      <div className="tb-brand">
        <img src={logo} alt="" data-testid="app-logo-titlebar" />
        <span className="tb-title">{t("app.name")}</span>
        <span className="tb-tag">{t("app.tagline")}</span>
      </div>
      <div className="tb-spacer" />
      {update && (
        <button
          className="tb-update"
          title={t("update.hint", { version: update.version })}
          onClick={() => void openExternal(update.url)}
        >
          ⬆ {t("update.available", { version: update.version })}
        </button>
      )}
      {isTauri && admin !== null && (
        <button
          className={"tb-admin" + (admin ? " is-admin" : "")}
          title={admin ? t("admin.active") : t("admin.restartHint")}
          disabled={admin}
          onClick={() => void elevate()}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
            <path
              d="M8 1.2 2.5 3.3v4.2c0 3.3 2.3 6.1 5.5 7.3 3.2-1.2 5.5-4 5.5-7.3V3.3z"
              fill={admin ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
          </svg>
          <span>{admin ? t("admin.badge") : t("admin.restart")}</span>
        </button>
      )}
      {adminMsg && <span className="tb-admin-msg">{adminMsg}</span>}
      <div className="tb-buttons">
        <button
          className="tb-btn"
          title={t("titlebar.minimize")}
          onClick={() => isTauri && win().minimize()}
          aria-label={t("titlebar.minimize")}
        >
          <svg width="11" height="11" viewBox="0 0 11 11">
            <path d="M0 5.5h11" stroke="currentColor" strokeWidth="1" />
          </svg>
        </button>
        <button
          className="tb-btn"
          title={t("titlebar.maximize")}
          onClick={() => isTauri && win().toggleMaximize()}
          aria-label={t("titlebar.maximize")}
        >
          {maximized ? (
            <svg width="11" height="11" viewBox="0 0 11 11">
              <path
                d="M2 3h6v6H2z M4 1h6v6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
              />
            </svg>
          ) : (
            <svg width="11" height="11" viewBox="0 0 11 11">
              <rect
                x="1"
                y="1"
                width="9"
                height="9"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
              />
            </svg>
          )}
        </button>
        <button
          className="tb-btn close"
          title={t("titlebar.close")}
          onClick={() => isTauri && win().close()}
          aria-label={t("titlebar.close")}
        >
          <svg width="11" height="11" viewBox="0 0 11 11">
            <path
              d="M1 1l9 9M10 1l-9 9"
              stroke="currentColor"
              strokeWidth="1.1"
            />
          </svg>
        </button>
      </div>
    </div>
  );
}
