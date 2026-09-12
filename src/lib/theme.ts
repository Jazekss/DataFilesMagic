export type ThemeMode = "system" | "dark" | "light";
export type Accent = "blue" | "violet" | "green" | "orange" | "red";
export type Density = "compact" | "comfortable";

export const ACCENTS: Accent[] = ["blue", "violet", "green", "orange", "red"];

export function resolveTheme(mode: ThemeMode): "dark" | "light" {
  if (mode !== "system") return mode;
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
  }
  return "dark";
}

export function applyTheme(opts: {
  theme: ThemeMode;
  accent: Accent;
  density: Density;
}) {
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(opts.theme);
  root.dataset.accent = opts.accent;
  root.dataset.density = opts.density;
}

/** Keeps "system" theme in sync with the OS while the app runs. */
export function watchSystemTheme(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia("(prefers-color-scheme: light)");
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

export function isThemeMode(v: string | null | undefined): v is ThemeMode {
  return v === "system" || v === "dark" || v === "light";
}

export function isAccent(v: string | null | undefined): v is Accent {
  return !!v && (ACCENTS as string[]).includes(v);
}

export function isDensity(v: string | null | undefined): v is Density {
  return v === "compact" || v === "comfortable";
}
