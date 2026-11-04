import type { LookupProvider, LookupQuery, LookupResult } from "./lookupProvider";

/**
 * Offline, rule-based provider. Uses the same name patterns as the Rust
 * classifier - never touches the network.
 */
const RULES: { re: RegExp; kind: LookupResult["kind"]; conf: number }[] = [
  { re: /(gpu|code|shader|dx|gl|compute|d3ds)?cache/i, kind: "cache", conf: 85 },
  { re: /^(temp|tmp|logs?|crashpad|crashdumps?)$/i, kind: "cache", conf: 85 },
  { re: /(savegames?|saved games|saves)/i, kind: "save_data", conf: 88 },
  { re: /downloads?/i, kind: "unknown", conf: 60 },
  { re: /(config|profile|user data)/i, kind: "unknown", conf: 55 },
];

export class OfflineRulesProvider implements LookupProvider {
  readonly id = "offline-rules";
  readonly name = "Offline rules";
  readonly requiresConsent = false;

  async lookup(query: LookupQuery): Promise<LookupResult | null> {
    for (const { re, kind, conf } of RULES) {
      if (re.test(query.folderName)) {
        return { kind, confidence: conf, source: "offline" };
      }
    }
    // No match: let the next provider in the chain try.
    return null;
  }
}
