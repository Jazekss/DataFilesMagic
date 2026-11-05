/**
 * Test log (frontend side). Everything lands in the same daily file as the
 * backend (`<data>/logs/dfm-YYYY-MM-DD.log`):
 * - every IPC call: command, arguments, duration, result summary or error;
 * - clicks on buttons / menu items / tabs, page changes;
 * - uncaught JS errors, rejected promises, console.error / console.warn.
 * The backend decides whether anything is written (setting `devLog`).
 */
import { invoke as rawInvoke, type InvokeArgs } from "@tauri-apps/api/core";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Commands never logged (the logger itself, high-frequency polling). */
const QUIET = new Set([
  "dev_log",
  "dev_log_info",
  "get_scan_status",
  "get_setting",
  "get_column_prefs",
  "set_column_pref",
  "get_lookup_result",
]);
/** Second webview (treemap pop-out) is tagged so its calls are told apart. */
const WIN =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).get("pop")
    ? "pop:"
    : "";

function short(v: unknown, max = 400): string {
  let s: string;
  try {
    s = typeof v === "string" ? v : JSON.stringify(v);
  } catch {
    s = String(v);
  }
  if (s === undefined) s = "undefined";
  return s.length > max ? s.slice(0, max) + `…(${s.length} chars)` : s;
}

/** Result summary: arrays by length (+ first item), objects shortened. */
function summarize(v: unknown): string {
  if (Array.isArray(v)) return `[${v.length} items]${v.length ? " first=" + short(v[0], 200) : ""}`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    // Scan reports are huge - counts only.
    if (Array.isArray(o.folders)) {
      return `report folders=${(o.folders as unknown[]).length} files=${Array.isArray(o.files) ? o.files.length : "?"} targets=${short(o.targets, 200)}`;
    }
    return short(v, 800);
  }
  return short(v, 300);
}

let sending = Promise.resolve();
export function devLog(level: "INFO" | "WARN" | "ERROR" | "UI", area: string, msg: string) {
  if (!isTauri) return;
  // Keep order; never let logging failures surface.
  sending = sending
    .then(() => rawInvoke("dev_log", { level, area: WIN + area, msg }))
    .then(
      () => undefined,
      () => undefined,
    );
}

let seq = 0;
/** Drop-in replacement for Tauri's `invoke` that logs call + outcome. */
export async function invoke<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  if (QUIET.has(cmd)) return rawInvoke<T>(cmd, args);
  const id = ++seq;
  const t0 = performance.now();
  devLog("INFO", "ipc", `#${id} → ${cmd} ${args ? short(args, 600) : ""}`);
  try {
    const r = await rawInvoke<T>(cmd, args);
    devLog("INFO", "ipc", `#${id} ← ${cmd} ok ${Math.round(performance.now() - t0)}ms ${summarize(r)}`);
    return r;
  } catch (e) {
    devLog("ERROR", "ipc", `#${id} ✗ ${cmd} ${Math.round(performance.now() - t0)}ms ${short(e, 1500)}`);
    throw e;
  }
}

let installed = false;
/** Global hooks: JS errors, console errors/warnings, clicks. Call once. */
export function installDevLogHooks() {
  if (!isTauri || installed) return;
  installed = true;
  window.addEventListener("error", (e) => {
    devLog("ERROR", "js", `${e.message} @ ${e.filename}:${e.lineno}:${e.colno} ${e.error?.stack ?? ""}`);
  });
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason as { stack?: string } | undefined;
    devLog("ERROR", "js", `unhandled rejection: ${short(e.reason, 800)} ${r?.stack ?? ""}`);
  });
  const origErr = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  console.error = (...a: unknown[]) => {
    devLog("ERROR", "console", a.map((x) => short(x, 600)).join(" "));
    origErr(...a);
  };
  console.warn = (...a: unknown[]) => {
    devLog("WARN", "console", a.map((x) => short(x, 600)).join(" "));
    origWarn(...a);
  };
  // What the user clicked: buttons, menu items, tabs, links, checkboxes.
  document.addEventListener(
    "click",
    (e) => {
      const el = (e.target as HTMLElement | null)?.closest(
        "button, a, [role=menuitem], [role=tab], .ctx-item, .ctx-menu li, .tab, .nav-item, label, input[type=checkbox], .og-head, .tree-tog",
      ) as HTMLElement | null;
      if (!el) return;
      const text = (el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText || "")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 120);
      const kind = el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : "");
      const box = el instanceof HTMLInputElement && el.type === "checkbox" ? ` checked=${el.checked}` : "";
      devLog("UI", "click", `${kind} "${text}"${box}`);
    },
    true,
  );
  document.addEventListener(
    "contextmenu",
    (e) => {
      const row = (e.target as HTMLElement | null)?.closest("tr");
      const txt = row?.innerText?.replace(/\s+/g, " ").slice(0, 160) ?? "";
      if (txt) devLog("UI", "ctxmenu", `on row "${txt}"`);
    },
    true,
  );
}
