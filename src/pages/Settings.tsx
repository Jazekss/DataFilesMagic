import { useEffect, useState } from "react";
import type { PlatformInfo } from "../types";
import { getPlatformInfo, isTauri, openExternal, resetColumnPrefs } from "../lib/api";
import { LANGS, useI18n, isLang } from "../lib/i18n";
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

const ACCENT_COLORS: Record<Accent, string> = {
  blue: "#4d7cff",
  violet: "#8b5cf6",
  green: "#22a06b",
  orange: "#e2761b",
  red: "#e5484d",
};

export function Settings() {
  const { t } = useI18n();
  const { settings, update } = useSettings();
  const [platform, setPlatform] = useState<PlatformInfo | null>(null);

  useEffect(() => {
    getPlatformInfo().then(setPlatform);
  }, []);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("settings.title")}</h1>
        </div>
      </div>

      <div className="settings-grid">
        <div className="panel">
          <div className="panel-head">{t("settings.appearance")}</div>
          <div className="panel-body">
            <div className="row">
              <span className="lbl">{t("settings.theme")}</span>
              <select
                className="input"
                value={settings.theme}
                onChange={(e) => {
                  if (isThemeMode(e.target.value))
                    update("theme", e.target.value as ThemeMode);
                }}
              >
                <option value="system">{t("settings.theme.system")}</option>
                <option value="dark">{t("settings.theme.dark")}</option>
                <option value="light">{t("settings.theme.light")}</option>
              </select>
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
              <select
                className="input"
                value={settings.density}
                onChange={(e) => {
                  if (isDensity(e.target.value))
                    update("density", e.target.value as Density);
                }}
              >
                <option value="compact">{t("settings.density.compact")}</option>
                <option value="comfortable">
                  {t("settings.density.comfortable")}
                </option>
              </select>
            </div>
            <div className="row">
              <span className="lbl">{t("settings.language")}</span>
              <select
                className="input"
                value={settings.language}
                onChange={(e) => {
                  if (isLang(e.target.value)) update("language", e.target.value);
                }}
              >
                {LANGS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="panel">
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

        <div className="panel">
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
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">{t("settings.platform")}</div>
          <div className="panel-body">
            <div className="row">
              <span className="lbl">{t("settings.mode")}</span>
              <span className="badge neutral">{platform?.mode ?? "-"}</span>
            </div>
            <div className="row">
              <span className="lbl">{t("settings.mock")}</span>
              <input
                type="checkbox"
                checked={settings.useMockData}
                disabled={!platform?.is_windows}
                onChange={(e) => update("useMockData", e.target.checked)}
              />
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">{t("settings.about")}</div>
          <div className="panel-body">
            <div className="row">
              <span className="lbl">{t("app.name")}</span>
              <span className="muted">v{platform?.app_version ?? "0.1.0"}</span>
            </div>
            <div className="row">
              <span className="hint">{t("settings.about.statement")}</span>
            </div>
            <div className="row">
              <span className="lbl">{t("settings.author")}</span>
              <a
                href={GITHUB_URL}
                onClick={(e) => {
                  e.preventDefault();
                  if (isTauri) openExternal(GITHUB_URL);
                  else window.open(GITHUB_URL, "_blank", "noopener");
                }}
              >
                Jazeks · github.com/Jazekss
              </a>
            </div>
            <div className="row">
              <span className="lbl">{t("settings.license")}</span>
              <span className="muted">MIT</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
