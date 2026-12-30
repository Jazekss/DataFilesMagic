import { devLogInfo, openLogFolder, setDevLog, type DevLogInfo } from "../lib/api";
import { copyText } from "../lib/columns";
import { useEffect, useState } from "react";
import type { PlatformInfo } from "../types";
import {
  getPlatformInfo,
  getSetting,
  isTauri,
  listCustomLanguages,
  openExternal,
  openLangsFolder,
  resetColumnPrefs,
  setSetting,
  type CustomLang,
} from "../lib/api";
import { LANGS, useI18n } from "../lib/i18n";
import { checkUpdate } from "../lib/updater";
import { useSettings } from "../lib/settings";
import {
  ACCENTS,
  isAccent,
  isDensity,
  isThemeMode,
  type Accent,
  type Density,
  type ThemeMode,
} from "../lib/theme";
import { GITHUB_URL } from "../components/Sidebar";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  communityRulesInfo,
  fmtDate,
  listMovedItems,
  type CommunityInfo,
  type MovedItem,
} from "../lib/api";
import { REPO_URL, syncCommunity } from "../lib/community";
import { AuthorLinks, CoffeeButton } from "../components/AuthorLinks";
import { PublishersCard } from "../components/PublishersEditor";
import { MovedFolders } from "../components/MovedFolders";
import { RelinkPanel } from "../components/RelinkPanel";
import { Select } from "../components/Select";

const ACCENT_COLORS: Record<Accent, string> = {
  blue: "#4d7cff",
  violet: "#8b5cf6",
  green: "#22a06b",
  orange: "#e2761b",
  red: "#e5484d",
};

export function Settings() {
  const { t } = useI18n();
  const [logInfo, setLogInfo] = useState<DevLogInfo | null>(null);
  const { settings, update } = useSettings();
  const [updMsg, setUpdMsg] = useState("");
  const checkNow = () => {
    setUpdMsg(t("common.loading"));
    checkUpdate(true)
      .then((u) => setUpdMsg(u ? t("update.available", { version: u.version }) : t("update.none")))
      .catch((e) => setUpdMsg(t("update.failed", { error: e instanceof Error ? e.message : String(e) })));
  };
  const [platform, setPlatform] = useState<PlatformInfo | null>(null);
  const [customLangs, setCustomLangs] = useState<CustomLang[]>([]);
  const [moveTarget, setMoveTarget] = useState("");
  const [moved, setMoved] = useState<MovedItem[]>([]);
  const [movedView, setMovedView] = useState<string | null>(null);
  const [alwaysAdmin, setAlwaysAdmin] = useState(false);
  useEffect(() => {
    getSetting("alwaysAdmin").then((v) => setAlwaysAdmin(v === "1"));
  }, []);
  const [community, setCommunity] = useState<CommunityInfo | null>(null);
  const [syncMsg, setSyncMsg] = useState("");
  const reloadMoved = () => {
    listMovedItems().then(setMoved).catch(() => setMoved([]));
  };
  useEffect(() => {
    getSetting("moveTarget").then((v) => setMoveTarget(v ?? ""));
    reloadMoved();
    communityRulesInfo().then(setCommunity).catch(() => {});
  }, []);

  useEffect(() => {
    getPlatformInfo().then(setPlatform);
    listCustomLanguages().then(setCustomLangs);
    devLogInfo().then(setLogInfo);
  }, []);

  return (
    <>
      <div className="settings-grid">
        <div className="settings-col">
          <div className="panel sp-app">
            <div className="panel-head">{t("settings.appearance")}</div>
            <div className="panel-body">
              <div className="row">
                <span className="lbl">{t("settings.theme")}</span>
                <Select
                  className="input"
                  value={settings.theme}
                  onChange={(v) => {
                    if (isThemeMode(v))
                      update("theme", v as ThemeMode);
                  }}
                >
                  <option value="system">{t("settings.theme.system")}</option>
                  <option value="dark">{t("settings.theme.dark")}</option>
                  <option value="light">{t("settings.theme.light")}</option>
                </Select>
              </div>
              <div className="row">
                <span className="lbl">{t("settings.accent")}</span>
                <div className="swatches">
                  {ACCENTS.map((a) => (
                    <div
                      key={a}
                      className={"swatch" + (settings.accent === a ? " active" : "")}
                      style={{ background: ACCENT_COLORS[a] }}
                      title={t("settings.accent." + a)}
                      onClick={() => isAccent(a) && update("accent", a)}
                    />
                  ))}
                </div>
              </div>
              <div className="row">
                <span className="lbl">{t("settings.compact")}</span>
                <input
                  type="checkbox"
                  checked={settings.compact}
                  onChange={(e) => update("compact", e.target.checked)}
                />
              </div>
              <div className="row">
                <span className="lbl">{t("settings.density")}</span>
                <Select
                  className="input"
                  value={settings.density}
                  onChange={(v) => {
                    if (isDensity(v))
                      update("density", v as Density);
                  }}
                >
                  <option value="compact">{t("settings.density.compact")}</option>
                  <option value="comfortable">
                    {t("settings.density.comfortable")}
                  </option>
                </Select>
              </div>
              <div className="row">
                <span className="lbl">{t("settings.language")}</span>
                <Select
                  className="input"
                  value={settings.language}
                  onChange={(v) => update("language", v)}
                >
                  {LANGS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                  {customLangs.length > 0 && (
                    <optgroup label={t("settings.customLangs")}>
                      {customLangs.map((l) => (
                        <option key={l.id} value={`file:${l.id}`}>
                          {l.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </Select>
              </div>
              {isTauri && (
                // Hint on its own line, buttons share the full block width -
                // long translations wrap instead of overflowing the panel.
                <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "4px 0" }}>
                  <span className="muted" style={{ fontSize: 11 }}>
                    {t("settings.langHint")}
                  </span>
                  <span style={{ display: "flex", gap: 6 }}>
                    <button
                      className="btn"
                      style={{ flex: 1, whiteSpace: "normal", height: "auto", minHeight: 26 }}
                      onClick={() => openLangsFolder()}
                    >
                      {t("settings.langsFolder")}
                    </button>
                    <button
                      className="btn"
                      style={{ flex: 1, whiteSpace: "normal", height: "auto", minHeight: 26 }}
                      onClick={() => openExternal(`${GITHUB_URL}/DataFilesMagic`)}
                    >
                      {t("settings.langContrib")}
                    </button>
                  </span>
                </div>
              )}
              {isTauri && (
                <div className="row" title={t("admin.alwaysHint")}>
                  <span className="lbl">{t("admin.always")}</span>
                  <input
                    type="checkbox"
                    checked={alwaysAdmin}
                    onChange={(e) => {
                      setAlwaysAdmin(e.target.checked);
                      void setSetting("alwaysAdmin", e.target.checked ? "1" : "0");
                    }}
                  />
                </div>
              )}
              <div className="row">
                <span className="lbl">{t("settings.timeFormat")}</span>
                <Select
                  className="input"
                  value={settings.timeFormat}
                  onChange={(v) => update("timeFormat", v)}
                >
                  <option value="24">24h · 19:44</option>
                  <option value="12">12h · 7:44 PM</option>
                </Select>
              </div>
            </div>
          </div>
          <div className="panel sp-move">
            <div className="panel-head">{t("mv.settingsTitle")}</div>
            <div className="panel-body">
              <div className="row">
                <span className="hint">{t("mv.settingsHint")}</span>
              </div>
              <div className="row">
                <span className="lbl">{t("mv.target")}</span>
                <button
                  className="btn"
                  disabled={!isTauri}
                  onClick={async () => {
                    const d = await openDialog({ directory: true });
                    if (typeof d !== "string") return;
                    await setSetting("moveTarget", d);
                    setMoveTarget(d);
                  }}
                >
                  {t("mv.chooseTarget")}
                </button>
              </div>
              <div className="row">
                <span className={moveTarget ? "path-line" : "path-line muted"}>
                  {moveTarget || t("mv.noTarget")}
                </span>
              </div>
              <div className="row">
                <span className="lbl">{t("mv.movedList")}</span>
                <span style={{ display: "flex", gap: 6 }}>
                  <button className="btn" onClick={reloadMoved}>
                    {t("mv.recheck")}
                  </button>
                  <button
                    className="btn"
                    disabled={moved.length === 0}
                    onClick={() => setMovedView("all")}
                  >
                    {t("mv.viewAll")}
                  </button>
                </span>
              </div>
              <MovedFolders
                moved={moved}
                onChanged={reloadMoved}
                view={movedView}
                setView={setMovedView}
              />
            </div>
          </div>
          <div className="panel sp-devlog">
            <div className="panel-head">{t("devlog.title")}</div>
            <div className="panel-body">
              <div className="row">
                <span className="hint">{t("devlog.hint")}</span>
              </div>
              <label className="row" style={{ gap: 6 }}>
                <input
                  type="checkbox"
                  checked={!!logInfo?.enabled}
                  disabled={!isTauri}
                  onChange={async (e) => {
                    await setDevLog(e.target.checked);
                    setLogInfo(await devLogInfo());
                  }}
                />
                <span>{t("devlog.enable")}</span>
              </label>
              {logInfo?.file && (
                <div className="row">
                  <span className="path small" style={{ wordBreak: "break-all" }}>{logInfo.file}</span>
                </div>
              )}
              <span style={{ display: "flex", gap: 6 }}>
                <button
                  className="btn"
                  style={{ flex: 1 }}
                  disabled={!isTauri}
                  onClick={() => void openLogFolder()}
                >
                  {t("devlog.open")}
                </button>
                <button
                  className="btn"
                  style={{ flex: 1 }}
                  disabled={!logInfo?.file}
                  onClick={() => logInfo?.file && copyText(logInfo.file)}
                >
                  {t("devlog.copyPath")}
                </button>
              </span>
            </div>
          </div>
        </div>
        <div className="settings-col">
          <RelinkPanel onDone={reloadMoved} />
          <div className="panel sp-tables">
            <div className="panel-head">{t("settings.tables")}</div>
            <div className="panel-body">
              <div className="row">
                <span className="lbl">{t("settings.resetWidths")}</span>
                <button className="btn" onClick={() => resetColumnPrefs()}>
                  {t("settings.resetWidths")}
                </button>
              </div>
              <div className="row">
                <span className="lbl">{t("settings.resetHidden")}</span>
                <button className="btn" onClick={() => resetColumnPrefs()}>
                  {t("settings.resetHidden")}
                </button>
              </div>
              <div className="row">
                <span className="lbl">{t("settings.tooltips")}</span>
                <input
                  type="checkbox"
                  checked={settings.tooltips}
                  onChange={(e) => update("tooltips", e.target.checked)}
                />
              </div>
              <div className="row">
                <span className="lbl">{t("settings.showIcons")}</span>
                <input
                  type="checkbox"
                  checked={settings.showIcons}
                  onChange={(e) => update("showIcons", e.target.checked)}
                />
              </div>
            </div>
          </div>
          <div className="panel sp-lookup">
            <div className="panel-head">{t("lookup.title")}</div>
            <div className="panel-body">
              <div className="row">
                <span className="lbl">{t("lookup.enable")}</span>
                <input
                  type="checkbox"
                  checked={settings.onlineLookup}
                  onChange={(e) => update("onlineLookup", e.target.checked)}
                />
              </div>
              <div className="row">
                <span className="hint">{t("lookup.privacy")}</span>
              </div>
              <div className="row">
                <span className="lbl">{t("lookup.inApp")}</span>
                <input
                  type="checkbox"
                  checked={settings.webSearchInApp}
                  onChange={(e) => update("webSearchInApp", e.target.checked)}
                />
              </div>
              <div className="row">
                <span className="lbl">{t("lookup.rules")}</span>
                <span className="muted">
                  {t("lookup.rulesInfo", {
                    builtin: community?.builtin_count ?? 0,
                    downloaded: community?.downloaded_count ?? 0,
                  })}
                  {community?.publishers_count
                    ? " · " + t("lookup.pubsInfo", { count: community.publishers_count })
                    : ""}
                  {community?.downloaded_at
                    ? " · " + fmtDate(community.downloaded_at)
                    : ""}
                </span>
              </div>
              {/* Reserved line: a status/error text never pushes the buttons. */}
              <div className={"sync-msg" + (syncMsg.startsWith(t("lookup.syncFailed")) ? " is-err" : "")} title={syncMsg}>
                {syncMsg || " "}
              </div>
              <div className="row">
                <button
                  className="btn"
                  disabled={!isTauri}
                  onClick={() => {
                    setSyncMsg(t("common.loading"));
                    syncCommunity()
                      .then((r) => {
                        setSyncMsg(
                          t("lookup.syncedAll", {
                            rules: r.rules,
                            publishers: r.publishers ?? 0,
                            languages: r.languages ?? 0,
                          }),
                        );
                        communityRulesInfo().then(setCommunity);
                      })
                      .catch((e) => setSyncMsg(t("lookup.syncFailed") + " " + String(e)));
                  }}
                >
                  {t("lookup.syncNow")}
                </button>
                <button
                  className="btn"
                  onClick={() => openExternal(REPO_URL + "/blob/main/rules/folders.json")}
                >
                  {t("lookup.contribute")}
                </button>
              </div>
            </div>
          </div>
          <div className="panel sp-about">
            <div className="panel-head">{t("settings.about")}</div>
            <div className="panel-body">
              <div className="row">
                <span className="lbl">{t("app.name")}</span>
                <span className="muted">v{platform?.app_version ?? "1.0.0-alpha.6"}</span>
              </div>
              <div className="row">
                <span className="lbl">{t("update.auto")}</span>
                <input
                  type="checkbox"
                  checked={settings.autoUpdateCheck}
                  onChange={(e) => update("autoUpdateCheck", e.target.checked)}
                />
              </div>
              <div className="row">
                <button className="btn" disabled={!isTauri} onClick={checkNow}>
                  {t("update.check")}
                </button>
                <span className="muted">{updMsg}</span>
              </div>
              <div className="row">
                <span className="hint">{t("settings.about.statement")}</span>
              </div>
              <div className="row">
                <span className="lbl">{t("settings.author")}</span>
                <span>
                  Jazeks · <AuthorLinks />
                </span>
              </div>
              <div className="row">
                <span className="lbl">{t("support.title")}</span>
                <CoffeeButton />
              </div>
              <div className="row">
                <span className="hint">{t("settings.contributors")}</span>
              </div>
              <div className="row">
                <span className="lbl">{t("settings.license")}</span>
                <span className="muted">MIT</span>
              </div>
            </div>
          </div>
        </div>
        <div className="settings-col">
          <div className="panel sp-pubs">
            <div className="panel-head">{t("pubs.title")}</div>
            <div className="panel-body">
              <div className="row">
                <span className="hint">{t("pubs.hint")}</span>
              </div>
              <PublishersCard />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
