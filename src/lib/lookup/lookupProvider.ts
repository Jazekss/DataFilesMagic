/**
 * Lookup provider interface for unknown-folder identification.
 *
 * Privacy contract (enforced for every provider):
 * - never sends a full path;
 * - never sends the Windows username;
 * - never sends file listings;
 * - only `folderName` + `parentHint` may leave the device;
 * - the user must see and confirm the query before it is sent.
 */
export interface LookupQuery {
  folderName: string;
  /** Immediate parent folder name only - never a full path. */
  parentHint?: string;
  /** Known subfolder names (e.g. "SaveGames", "Logs"). */
  subfolderHints?: string[];
}

export interface LookupResult {
  kind: "app" | "game" | "cache" | "save_data" | "system" | "unknown";
  owner?: string;
  confidence: number;
  source: "offline" | "online";
  description?: string;
}

export interface LookupProvider {
  readonly id: string;
  readonly name: string;
  readonly requiresConsent: boolean;
  lookup(query: LookupQuery): Promise<LookupResult | null>;
}
