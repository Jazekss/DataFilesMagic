import type { LookupProvider, LookupQuery, LookupResult } from "./lookupProvider";

/**
 * Online identification works through the community rules database:
 * `rules/folders.json` in the GitHub repository is downloaded (plain GET,
 * nothing is sent) by `syncCommunityRules()` and applied in the backend
 * (`community.rs`) to every folder that has no owner yet.
 *
 * This provider therefore never sends folder names anywhere; it exists so
 * the lookup queue keeps a stable interface for future providers.
 *
 * Hard requirements for any future provider that sends data:
 * - opt-in only (default OFF);
 * - the exact query is shown to the user before sending;
 * - only folderName + parent/subfolder hints are sent - never a path,
 *   never a username, never a file list.
 */
export class OnlineLookupProvider implements LookupProvider {
  readonly id = "online";
  readonly name = "Community rules (GitHub)";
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
    // Matching happens in the backend against the downloaded rules.
    return null;
  }
}
