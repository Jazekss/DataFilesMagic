import { invoke } from "@tauri-apps/api/core";
import { getSetting, isTauri } from "../api";
import { OfflineRulesProvider } from "./offlineRulesProvider";
import { OnlineLookupProvider } from "./onlineLookupProvider";
import type { LookupQuery, LookupResult } from "./lookupProvider";

const offline = new OfflineRulesProvider();
const online = new OnlineLookupProvider();

/** In-memory queue of sanitized lookup jobs (never full paths). */
const queue: LookupQuery[] = [];
let draining = false;

export function enqueueLookup(folderName: string, parentHint?: string) {
  queue.push(OnlineLookupProvider.sanitize({ folderName, parentHint }));
}

export function lookupQueueSize(): number {
  return queue.length;
}

/** Setting: online lookup is ON unless the user turned it off. */
export async function onlineLookupEnabled(): Promise<boolean> {
  const v = await getSetting("onlineLookup");
  return !(v === "0" || v === "false");
}

async function cachedHit(query: LookupQuery): Promise<LookupResult | null> {
  if (!isTauri) return null;
  try {
    const hit = await invoke<{ name: string; detected_type: string; confidence: number } | null>(
      "get_lookup_result",
      { query: query.folderName },
    );
    if (!hit) return null;
    return {
      kind: "unknown",
      owner: hit.name,
      confidence: hit.confidence,
      source: "offline",
      description: hit.detected_type,
    };
  } catch {
    return null;
  }
}

/**
 * Drains the queue: cache -> offline rules -> online provider (only when
 * the user opted in; the provider itself is still a disabled placeholder).
 */
export async function drainLookups(): Promise<number> {
  if (draining) return 0;
  draining = true;
  let resolved = 0;
  try {
    const enabled = await onlineLookupEnabled();
    while (queue.length) {
      const q = queue.shift()!;
      const hit =
        (await cachedHit(q)) ??
        (await offline.lookup(q)) ??
        (enabled ? await online.lookup() : null);
      if (hit?.owner && isTauri) {
        resolved++;
        await invoke("save_lookup_result", {
          query: q.folderName,
          name: hit.owner,
          detectedType: hit.kind,
          publisher: hit.description ?? "",
          confidence: Math.round(hit.confidence),
          source: hit.source,
        }).catch(() => {});
      }
    }
  } finally {
    draining = false;
  }
  return resolved;
}
