import type { LookupProvider, LookupQuery, LookupResult } from "./lookupProvider";

/**
 * Placeholder for a future online lookup provider.
 *
 * Hard requirements before this may ever ship:
 * - opt-in only (default OFF);
 * - the exact query is shown to the user before sending;
 * - only folderName + parent/subfolder hints are sent - never a path,
 *   never a username, never a file list;
 * - batch lookups require explicit confirmation.
 */
export class OnlineLookupProvider implements LookupProvider {
  readonly id = "online";
  readonly name = "Online lookup (not available)";
  readonly requiresConsent = true;

  /** Sanitizes a query so nothing identifying can leave the device. */
  static sanitize(query: LookupQuery): LookupQuery {
    return {
      folderName: query.folderName.slice(0, 128),
      parentHint: query.parentHint?.slice(0, 128),
      subfolderHints: query.subfolderHints?.slice(0, 8),
    };
  }

  async lookup(): Promise<LookupResult | null> {
    // Not implemented in v0.1 - always returns null.
    return null;
  }
}
