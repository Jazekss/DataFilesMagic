import { devLog } from "./lib/devlog";
import { useEffect, useState } from "react";
import { getCurrentWindow, PhysicalSize, PhysicalPosition } from "@tauri-apps/api/window";
import type { DriveInfo, PageId, PlatformInfo } from "./types";
import { getDrives, getPlatformInfo, getSetting, isTauri, loadCustomLanguage, setSetting } from "./lib/api";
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
import { Splash } from "./components/Splash";
import { TopStrip } from "./components/TopStrip";
import { Sidebar } from "./components/Sidebar";
import { Dashboard } from "./pages/Dashboard";
import { Scan } from "./pages/Scan";
import { UninstallPage } from "./pages/UninstallPage";
import { AppsGames } from "./pages/AppsGames";
import { AppDataPage } from "./pages/AppDataPage";
import { LargeFiles } from "./pages/LargeFiles";
import { DirTree } from "./pages/DirTree";
import { FileManager } from "./pages/FileManager";
import { UnknownFolders } from "./pages/UnknownFolders";
import { SafeCleanup } from "./pages/SafeCleanup";
import { Settings } from "./pages/Settings";
import { useI18n } from "./lib/i18n";
import { ContextMenu, type CtxItem, type CtxState } from "./components/ContextMenu";
import { ScopeProvider } from "./lib/scopeFilter";
import { FolderActionsHost } from "./components/FolderActions";
import { syncCommunity, syncCommunityRules } from "./lib/community";

/** React-controlled inputs need the native setter + input event. */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, v: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function inputMenuItems(
  t: (k: string) => string,
  el: HTMLInputElement | HTMLTextAreaElement,
): CtxItem[] {
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? 0;
  const sel = el.value.substring(start, end);
  const ro = el.readOnly || el.disabled;
  return [
    {
      label: t("ctx.cut"),
      disabled: ro || !sel,
      onClick: () => {
        navigator.clipboard?.writeText(sel);
        setNativeValue(el, el.value.slice(0, start) + el.value.slice(end));
        el.setSelectionRange(start, start);
      },
    },
    {
      label: t("ctx.copy"),
      disabled: !sel,
      onClick: () => navigator.clipboard?.writeText(sel),
    },
    {
      label: t("ctx.paste"),
      disabled: ro,
      onClick: () => {
        navigator.clipboard?.readText().then((txt) => {
          setNativeValue(el, el.value.slice(0, start) + txt + el.value.slice(end));
          el.setSelectionRange(start + txt.length, start + txt.length);
        });
      },
    },
    {
      label: t("ctx.selectAll"),
      disabled: !el.value,
      onClick: () => el.select(),
    },
    { separator: true },
    {
      label: t("ctx.clear"),
      disabled: ro || !el.value,
      onClick: () => setNativeValue(el, ""),
    },
  ];
}

const PAGE_IDS: PageId[] = [
  "dashboard",
  "scan",
  "apps",
  "uninstall",
  "appdata",
  "largefiles",
  "dirtree",
  "files",
  "unknown",
  "cleanup",
  "settings",
];

function Shell() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [page, setPage] = useState<PageId>("dashboard");
  const [pageRestored, setPageRestored] = useState(false);
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [platform, setPlatform] = useState<PlatformInfo | null>(null);
  // First-run splash shows once; the flag lives in settings storage.
  const [splashSeen, setSplashSeen] = useState<boolean | null>(null);

  // Drive fill is live: refreshed on every page change and when the window
  // gets focus again (e.g. after deleting files in Explorer).
  useEffect(() => {
    getDrives().then(setDrives);
  }, [page]);
  useEffect(() => {
    const onFocus = () => void getDrives().then(setDrives);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    getPlatformInfo().then(setPlatform);
    getSetting("splash_seen").then((v) => setSplashSeen(v === "1"));
    // Community folder rules: daily download when online lookup is on.
    // Rules, publishers and languages: daily, when online lookup is on.
    syncCommunityRules()
      .then((n) => (n == null ? null : syncCommunity()))
      .catch(() => {});
    // Restore the last page visited.
    getSetting("lastPage")
      .then((v) => {
        if (v && PAGE_IDS.includes(v as PageId)) setPage(v as PageId);
      })
      .finally(() => setPageRestored(true));
  }, []);

  // Persist the last page so restart (and F5) returns to it - only after
  // the saved one was read, or the initial "dashboard" would overwrite it.
  useEffect(() => {
    if (!pageRestored) return;
    setSetting("lastPage", page);
    devLog("UI", "page", page);
  }, [page, pageRestored]);

  // Window state persistence: size/position/maximized, debounced.
  useEffect(() => {
    if (!isTauri) return;
    const win = getCurrentWindow();
    let debounce: ReturnType<typeof setTimeout> | undefined;
    getSetting("windowState").then((v) => {
      try {
        const s = JSON.parse(v || "");
        // Restore normal bounds first, then maximize if needed.
        if (s.normalW > 300 && s.normalH > 200) {
          win.setSize(new PhysicalSize(s.normalW, s.normalH));
          if (Number.isFinite(s.normalX) && s.normalX > -32000 && s.normalX < 32000)
            win.setPosition(new PhysicalPosition(s.normalX, s.normalY));
        }
        if (s.maximized) win.maximize();
      } catch {
        /* no saved state yet */
      }
    });
    const save = async () => {
      try {
        const maximized = await win.isMaximized();
        const size = await win.innerSize();
        const pos = await win.outerPosition();
        // Always save normal bounds; when maximized, save the pre-maximize size.
        setSetting(
          "windowState",
          JSON.stringify({
            normalW: size.width,
            normalH: size.height,
            normalX: pos.x,
            normalY: pos.y,
            maximized,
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

  const [inputCtx, setInputCtx] = useState<CtxState | null>(null);
  const [activeDrive, setActiveDrive] = useState<string | null>(null);

  // Right-click is meaningful only on table cells/headers and text inputs.
  const guardContextMenu = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const input = el.closest("input, textarea") as
      | HTMLInputElement
      | HTMLTextAreaElement
      | null;
    if (input) {
      e.preventDefault();
      // Clamp to viewport like the main menu does.
      const x = Math.max(4, Math.min(e.clientX, window.innerWidth - 200 - 4));
      const y = Math.max(4, Math.min(e.clientY, window.innerHeight - 180 - 4));
      setInputCtx({
        x,
        y,
        items: inputMenuItems(t, input),
      });
      return;
    }
    // Selected text (e.g. inside the details modal) keeps the native
    // menu so "Copy" works.
    if (window.getSelection()?.toString()) return;
    // Only cells/headers of tables that actually provide a menu
    // (`.dtable[data-ctx]`) are left to it - everywhere else, including
    // table-head free space and plain tables, the native menu is off.
    if (!el.closest(".dtable[data-ctx] td, .dtable[data-ctx] th")) {
      e.preventDefault();
    }
  };

  // Highlight the drive chip while a drive scope is active on Dashboard.
  useEffect(() => {
    const h = (e: Event) => {
      const s = (e as CustomEvent<string>).detail;
      setActiveDrive(/^[a-z]:\\/i.test(s) ? s : "all");
    };
    window.addEventListener("dfm:scope", h);
    return () => window.removeEventListener("dfm:scope", h);
  }, []);

  // Cross-page navigation (e.g. "Open in Directory Tree" context menus).
  useEffect(() => {
    const h = (e: Event) => {
      const p = (e as CustomEvent<string>).detail;
      if (PAGE_IDS.includes(p as PageId)) setPage(p as PageId);
    };
    window.addEventListener("dfm:navigate", h);
    return () => window.removeEventListener("dfm:navigate", h);
  }, []);

  return (
    <ScopeProvider>
      <div className="app" onContextMenu={guardContextMenu}>
        <TitleBar />
        <TopStrip
          drives={drives}
          activeMount={activeDrive || "all"}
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
            {page === "uninstall" && <UninstallPage />}
            {page === "appdata" && <AppDataPage />}
            {page === "largefiles" && <LargeFiles />}
            {page === "dirtree" && <DirTree />}
            {page === "files" && <FileManager />}
            {page === "unknown" && <UnknownFolders />}
            {page === "cleanup" && <SafeCleanup />}
            {page === "settings" && <Settings />}
          </main>
        </div>
        <div className="statusbar">{t("banner.analysisOnly")}</div>
        <ContextMenu state={inputCtx} onClose={() => setInputCtx(null)} />
        <FolderActionsHost />
        {splashSeen === false && (
          <Splash
            onDone={() => {
              setSetting("splash_seen", "1");
              setSplashSeen(true);
            }}
          />
        )}
      </div>
    </ScopeProvider>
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
  const lang = settings.language || "en";
  const [extra, setExtra] = useState<Record<string, string> | null>(null);
  // Community packs: "file:<id>" loads messages from <app_data>/langs.
  useEffect(() => {
    if (lang.startsWith("file:")) {
      loadCustomLanguage(lang.slice(5)).then(setExtra);
    } else {
      setExtra(null);
    }
  }, [lang]);
  const effective = isLang(lang) || lang.startsWith("file:") ? lang : "en";
  return (
    <I18nProvider lang={effective} extra={extra}>
      <Shell />
    </I18nProvider>
  );
}
