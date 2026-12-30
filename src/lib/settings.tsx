import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { getSetting, setHour12, setSetting, setWebSearchInApp } from "./api";

export interface Settings {
  language: string;
  theme: string;
  accent: string;
  density: string;
  /** "24" (default, European) or "12" (AM/PM). */
  timeFormat: string;
  tooltips: boolean;
  compact: boolean;
  useMockData: boolean;
  onlineLookup: boolean;
  showIcons: boolean;
  /** Web searches open in a small window inside the app (else the browser). */
  webSearchInApp: boolean;
  /** Look for a new version after the start and every 12 h. */
  autoUpdateCheck: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  language: "en",
  theme: "system",
  accent: "blue",
  density: "compact",
  timeFormat: "24",
  tooltips: true,
  compact: true,
  useMockData: false,
  // On by default: unknown folders are identified automatically (only
  // cleaned folder names are sent - see SAFETY_RULES.md).
  onlineLookup: true,
  showIcons: true,
  webSearchInApp: true,
  autoUpdateCheck: true,
};

interface SettingsCtx {
  settings: Settings;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}

const Ctx = createContext<SettingsCtx>({
  settings: DEFAULT_SETTINGS,
  update: () => {},
});

const KEYS: (keyof Settings)[] = [
  "language",
  "theme",
  "accent",
  "density",
  "timeFormat",
  "tooltips",
  "compact",
  "useMockData",
  "onlineLookup",
  "showIcons",
  "webSearchInApp",
  "autoUpdateCheck",
];

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);

  useEffect(() => {
    let live = true;
    (async () => {
      const loaded: Partial<Settings> = {};
      for (const k of KEYS) {
        const v = await getSetting(k);
        if (v == null) continue;
        if (
          k === "tooltips" ||
          k === "compact" ||
          k === "useMockData" ||
          k === "onlineLookup" ||
          k === "showIcons" ||
          k === "webSearchInApp" ||
          k === "autoUpdateCheck"
        ) {
          (loaded as Record<string, unknown>)[k] = v === "1" || v === "true";
        } else {
          (loaded as Record<string, unknown>)[k] = v;
        }
      }
      if (live) setSettings((s) => ({ ...s, ...loaded }));
    })();
    return () => {
      live = false;
    };
  }, []);

  const update = useCallback(
    <K extends keyof Settings>(key: K, value: Settings[K]) => {
      setSettings((s) => ({ ...s, [key]: value }));
      const raw = typeof value === "boolean" ? (value ? "1" : "0") : value;
      setSetting(key, String(raw));
    },
    [],
  );

  useEffect(() => {
    setWebSearchInApp(settings.webSearchInApp);
  }, [settings.webSearchInApp]);

  // Keep the shared date formatter in sync with the 12h/24h setting.
  useEffect(() => {
    setHour12(settings.timeFormat === "12");
  }, [settings.timeFormat]);

  const value = useMemo(() => ({ settings, update }), [settings, update]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettings(): SettingsCtx {
  return useContext(Ctx);
}
