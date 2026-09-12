import { useEffect, useState } from "react";
import { getCurrentWindow, LogicalSize, LogicalPosition } from "@tauri-apps/api/window";
import type { DriveInfo, PageId, PlatformInfo } from "./types";
import { getDrives, getPlatformInfo, getSetting, isTauri, setSetting } from "./lib/api";
import { I18nProvider, isLang } from "./lib/i18n";
import { SettingsProvider, useSettings } from "./lib/settings";
import {
  applyTheme,
  isAccent,
  isDensity,
  isThemeMode,
  watchSystemTheme,
} from "./lib/theme";
import { TitleBar } from "./components/TitleBar";
import { TopStrip } from "./components/TopStrip";
import { Sidebar } from "./components/Sidebar";
import { Dashboard } from "./pages/Dashboard";
import { Scan } from "./pages/Scan";
import { AppsGames } from "./pages/AppsGames";
import { AppDataPage } from "./pages/AppDataPage";
import { LargeFiles } from "./pages/LargeFiles";
import { UnknownFolders } from "./pages/UnknownFolders";
import { Groups } from "./pages/Groups";
import { SafeCleanup } from "./pages/SafeCleanup";
import { Settings } from "./pages/Settings";
import { useI18n } from "./lib/i18n";

const PAGE_IDS: PageId[] = [
  "dashboard",
  "scan",
  "apps",
  "appdata",
  "largefiles",
  "unknown",
  "groups",
  "cleanup",
  "settings",
];

function Shell() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [page, setPage] = useState<PageId>("dashboard");
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [platform, setPlatform] = useState<PlatformInfo | null>(null);

  useEffect(() => {
    getDrives().then(setDrives);
    getPlatformInfo().then(setPlatform);
    // Restore the last page visited.
    getSetting("lastPage").then((v) => {
      if (v && PAGE_IDS.includes(v as PageId)) setPage(v as PageId);
    });
  }, []);

  // Persist the last page so restart returns to it.
  useEffect(() => {
    setSetting("lastPage", page);
  }, [page]);

  // Window state persistence: size/position/maximized, debounced.
  useEffect(() => {
    if (!isTauri) return;
    const win = getCurrentWindow();
    let debounce: ReturnType<typeof setTimeout> | undefined;
    getSetting("windowState").then((v) => {
      try {
        const s = JSON.parse(v || "");
        if (s.w > 300 && s.h > 200)
          win.setSize(new LogicalSize(s.w, s.h));
        if (Number.isFinite(s.x) && s.x > -32000 && s.x < 32000)
          win.setPosition(new LogicalPosition(s.x, s.y));
        if (s.maximized) win.maximize();
      } catch {
        /* no saved state yet */
      }
    });
    const save = async () => {
      try {
        const maximized = await win.isMaximized();
        if (maximized) {
          setSetting("windowState", JSON.stringify({ maximized: true }));
          return;
        }
        const size = await win.innerSize();
        const pos = await win.outerPosition();
        setSetting(
          "windowState",
          JSON.stringify({
            w: size.width,
            h: size.height,
            x: pos.x,
            y: pos.y,
            maximized: false,
          }),
        );
      } catch {
        /* window already gone */
      }
    };
    const bump = () => {
      clearTimeout(debounce);
      debounce = setTimeout(save, 400);
    };
    const un1 = win.onResized(bump);
    const un2 = win.onMoved(bump);
    return () => {
      un1.then((u) => u());
      un2.then((u) => u());
    };
  }, []);

  // Apply theme + follow OS theme while in "system" mode.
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

  const nonWindows = platform && !platform.is_windows;

  // Context menus only exist on table headers and cells.
  // Right-click anywhere else in the app does nothing.
  const guardContextMenu = (e: React.MouseEvent) => {
    if (!(e.target as HTMLElement).closest("td, th")) {
      e.preventDefault();
    }
  };

  return (
    <div className="app" onContextMenu={guardContextMenu}>
      <TitleBar />
      <TopStrip
        drives={drives}
        onDriveClick={(mount) => {
          window.dispatchEvent(new CustomEvent("dfm:scope", { detail: mount }));
          setPage("dashboard");
        }}
      />
      {nonWindows && (
        <div style={{ padding: "4px 10px", background: "var(--panel-2)", borderBottom: "1px solid var(--border)" }}>
          <span className="mode-banner">{t("banner.demoMode")}</span>
        </div>
      )}
      <div className="main">
        <Sidebar page={page} onNavigate={setPage} />
        <main className="content">
          {page === "dashboard" && <Dashboard navigate={setPage} />}
          {page === "scan" && <Scan />}
          {page === "apps" && <AppsGames />}
          {page === "appdata" && <AppDataPage />}
          {page === "largefiles" && <LargeFiles />}
          {page === "unknown" && <UnknownFolders />}
          {page === "groups" && <Groups />}
          {page === "cleanup" && <SafeCleanup />}
          {page === "settings" && <Settings />}
        </main>
      </div>
      <div className="statusbar">{t("banner.analysisOnly")}</div>
    </div>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <ShellWithI18n />
    </SettingsProvider>
  );
}

function ShellWithI18n() {
  const { settings } = useSettings();
  const lang = isLang(settings.language) ? settings.language : "en";
  return (
    <I18nProvider lang={lang}>
      <Shell />
    </I18nProvider>
  );
}
