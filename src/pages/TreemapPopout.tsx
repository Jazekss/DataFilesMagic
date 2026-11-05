import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getSetting } from "../lib/api";
import { I18nProvider, isLang, useI18n } from "../lib/i18n";
import {
  SettingsProvider,
  useSettings,
} from "../lib/settings";
import {
  applyTheme,
  isAccent,
  isDensity,
  isThemeMode,
  watchSystemTheme,
} from "../lib/theme";
import { TreemapPanel } from "../components/TreemapPanel";

/**
 * Standalone Treemap window (`index.html?pop=treemap`). Keeps its own
 * focus navigation; the main window pushes root updates through the
 * `treemap:root` Tauri event, and the last root is persisted in the
 * `dtreeRoot` setting so the window works standalone too.
 */
function TreemapWindowInner() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [root, setRoot] = useState<string | null>(null);
  // The window is created hidden at app start - measuring the root there
  // walked the whole folder on every launch. Measure only once shown.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const w = getCurrentWindow();
    w.isVisible().then((v) => v && setShown(true)).catch(() => {});
    const un = w.onFocusChanged(({ payload }) => {
      if (payload) setShown(true);
    });
    return () => {
      un.then((u) => u());
    };
  }, []);

  useEffect(() => {
    const apply = () =>
      applyTheme({
        theme: isThemeMode(settings.theme) ? settings.theme : "system",
        accent: isAccent(settings.accent) ? settings.accent : "blue",
        density: isDensity(settings.density) ? settings.density : "compact",
      });
    apply();
    const unwatch = watchSystemTheme(apply);
    return unwatch;
  }, [settings.theme, settings.accent, settings.density]);

  useEffect(() => {
    getSetting("dtreeRoot").then((v) => {
      if (v) setRoot((r) => r ?? v);
    });
    const un = listen<string>("treemap:root", (e) => {
      if (e.payload) {
        setRoot(e.payload);
        setShown(true);
      }
    });
    return () => {
      un.then((u) => u());
    };
  }, []);

  return (
    <div className="treemap-window">
      {root && shown ? (
        <TreemapPanel root={root} />
      ) : (
        <div className="empty-state">{t("dtree.pick")}</div>
      )}
    </div>
  );
}

export function TreemapPopout() {
  const { settings } = useSettings();
  const lang = settings.language || "en";
  const effective = isLang(lang) ? lang : "en";
  return (
    <I18nProvider lang={effective}>
      <TreemapWindowInner />
    </I18nProvider>
  );
}

export function TreemapPopoutRoot() {
  return (
    <SettingsProvider>
      <TreemapPopout />
    </SettingsProvider>
  );
}
