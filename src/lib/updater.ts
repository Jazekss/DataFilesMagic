import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import { getPlatformInfo, getSetting, isTauri, setSetting } from "./api";
import { fetchLatestRelease, isNewer, type UpdateInfo } from "./community";

export type UpdatePhase = "idle" | "downloading" | "ready" | "installing" | "onclose";

export interface UpdateState {
  info: UpdateInfo | null;
  phase: UpdatePhase;
  pct: number;
  bubble: boolean;
  /** An earlier version was offered and never installed. */
  skipped: boolean;
  /** "busy" | "refused" | other text; "" = none. */
  error: string;
}

let state: UpdateState = { info: null, phase: "idle", pct: 0, bubble: false, skipped: false, error: "" };
const subs = new Set<() => void>();
function set(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
}
export function useUpdate(): UpdateState {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The bubble opens once per version; `skipped` = an older offer was ignored. */
export function noticeFor(version: string, notified: string, current: string) {
  return {
    show: notified !== version,
    skipped: !!notified && notified !== version && isNewer(notified, current) && isNewer(version, notified),
  };
}

/** Looks for the newest release. `manual` always opens the bubble and throws when offline. */
export async function checkUpdate(manual = false): Promise<UpdateInfo | null> {
  if (!isTauri || state.phase === "downloading" || state.phase === "installing") return state.info;
  const current = (await getPlatformInfo()).app_version;
  let latest: UpdateInfo | null;
  try {
    latest = await fetchLatestRelease();
  } catch (e) {
    if (manual) throw e;
    return state.info;
  }
  if (!latest || !isNewer(latest.version, current)) {
    set({ info: null, phase: "idle", bubble: false, error: "" });
    return null;
  }
  // A newer one than the downloaded file: that download is outdated.
  if (state.info?.version !== latest.version && state.phase !== "idle") {
    await invoke("update_on_close", { on: false });
    set({ phase: "idle" });
  }
  const notified = (await getSetting("update.notified")) || "";
  const n = noticeFor(latest.version, notified, current);
  if (n.show) await setSetting("update.notified", latest.version);
  set({
    info: latest,
    error: "",
    skipped: n.show ? n.skipped : state.skipped,
    bubble: manual || n.show || state.bubble,
  });
  return latest;
}

/** Downloads the newest release (asked again right before) in the background. */
export async function downloadUpdate(): Promise<void> {
  try {
    const u = await checkUpdate(true);
    if (!u) return;
    set({ phase: "downloading", pct: 0, error: "", bubble: true });
    const un = await listen<number>("update-progress", (e) => set({ pct: e.payload }));
    try {
      await invoke("update_download", { url: u.asset, digest: u.digest, size: u.size });
    } finally {
      un();
    }
    set({ phase: "ready", pct: 100, bubble: true });
  } catch (e) {
    set({ phase: "idle", error: text(e) || "?", bubble: true });
  }
}

export async function installNow(): Promise<void> {
  set({ phase: "installing", error: "" });
  try {
    await invoke("update_install");
  } catch (e) {
    set({ phase: "ready", error: text(e), bubble: true });
  }
}

export async function installOnClose(): Promise<void> {
  await invoke("update_on_close", { on: true });
  set({ phase: "onclose", bubble: false, error: "" });
}

export const showBubble = (on: boolean) => set({ bubble: on });
