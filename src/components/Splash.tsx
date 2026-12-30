import { useEffect, useState } from "react";
import {
  isTauri,
  listCustomLanguages,
  openExternal,
  openLangsFolder,
  type CustomLang,
} from "../lib/api";
import { LANGS, useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { GITHUB_URL } from "./Sidebar";
import { Select } from "./Select";

/** First-run screen: short intro, author credit, language pick. */
export function Splash({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const { settings, update } = useSettings();
  const [customLangs, setCustomLangs] = useState<CustomLang[]>([]);

  useEffect(() => {
    listCustomLanguages().then(setCustomLangs);
  }, []);

  return (
    <div className="splash-backdrop" data-tauri-drag-region>
      <div className="splash">
        <div className="splash-title">Data&amp;Files Magic</div>
        <div className="muted" style={{ marginTop: 4 }}>
          {t("splash.tagline")}
        </div>
        <div className="muted" style={{ marginTop: 2, fontSize: 11 }}>
          {t("splash.author")}
        </div>

        <div className="modal-sec" style={{ marginTop: 14 }}>
          {t("splash.chooseLang")}
        </div>
        <Select
          className="input"
          style={{ width: "100%" }}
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

        <div className="muted" style={{ marginTop: 10, fontSize: 11 }}>
          {t("splash.contrib")}
        </div>
        <div className="filter-row" style={{ marginTop: 6 }}>
          <button
            className="btn"
            onClick={() => openExternal(GITHUB_URL)}
          >
            GitHub
          </button>
          {isTauri && (
            <button className="btn" onClick={() => openLangsFolder()}>
              {t("settings.langsFolder")}
            </button>
          )}
        </div>

        <button
          className="btn primary"
          style={{ width: "100%", marginTop: 14 }}
          onClick={onDone}
        >
          {t("splash.start")}
        </button>
      </div>
    </div>
  );
}
