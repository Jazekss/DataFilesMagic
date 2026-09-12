import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { getSetting, setSetting } from "./api";

export interface Settings {
  language: string;
  theme: string;
  accent: string;
  density: string;
  tooltips: boolean;
  compact: boolean;
  useMockData: boolean;
  onlineLookup: boolean;
  showIcons: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  language: "en",
  theme: "system",
  accent: "blue",
  density: "compact",
  tooltips: true,
  compact: true,
  useMockData: false,
  onlineLookup: false,
  showIcons: false,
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
  "tooltips",
  "compact",
  "useMockData",
  "onlineLookup",
  "showIcons",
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
          k === "showIcons"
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

  const value = useMemo(() => ({ settings, update }), [settings, update]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettings(): SettingsCtx {
  return useContext(Ctx);
}
