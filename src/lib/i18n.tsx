import React, { createContext, useCallback, useContext, useMemo } from "react";
import en from "../locales/en.json";
import lv from "../locales/lv.json";
import ltg from "../locales/ltg.json";
import lt from "../locales/lt.json";
import et from "../locales/et.json";
import pl from "../locales/pl.json";
import de from "../locales/de.json";
import sv from "../locales/sv.json";
import nb from "../locales/nb.json";
import uk from "../locales/uk.json";
import ru from "../locales/ru.json";

export type Lang = "en" | "lv" | "ltg" | "lt" | "et" | "pl" | "de" | "sv" | "nb" | "uk" | "ru";
export const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "lv", label: "Latviešu" },
  { id: "ltg", label: "Latgalīšu" },
  { id: "lt", label: "Lietuvių" },
  { id: "et", label: "Eesti" },
  { id: "pl", label: "Polski" },
  { id: "de", label: "Deutsch" },
  { id: "sv", label: "Svenska" },
  { id: "nb", label: "Norsk bokmål" },
  { id: "uk", label: "Українська" },
  { id: "ru", label: "Русский" },
];

const MESSAGES: Record<Lang, Record<string, string>> = {
  en: en as Record<string, string>,
  lv: lv as Record<string, string>,
  ltg: ltg as Record<string, string>,
  lt: lt as Record<string, string>,
  et: et as Record<string, string>,
  pl: pl as Record<string, string>,
  de: de as Record<string, string>,
  sv: sv as Record<string, string>,
  nb: nb as Record<string, string>,
  uk: uk as Record<string, string>,
  ru: ru as Record<string, string>,
};

/**
 * `lang` is a builtin id ("en"/"lv"/"ru") or a community pack reference
 * "file:<id>" whose messages arrive via `extra`. Missing keys always
 * fall back to English so incomplete packs still render sensibly.
 */
// Each missing key is reported once (a full page re-render would log it
// hundreds of times).
const warned = new Set<string>();
function warnMissing(key: string, lang: string) {
  const k = lang + "|" + key;
  if (warned.has(k)) return;
  warned.add(k);
  console.warn(`[i18n] missing key "${key}" for ${lang}`);
}

export function translate(
  lang: string,
  key: string,
  vars?: Record<string, string | number>,
  extra?: Record<string, string> | null,
): string {
  let s: string | undefined;
  if (lang.startsWith("file:")) {
    s = extra?.[key];
    if (s === undefined) {
      warnMissing(key, lang);
      s = MESSAGES.en[key];
    }
  } else {
    s = MESSAGES[lang as Lang]?.[key];
    if (s === undefined) {
      if (lang !== "en") warnMissing(key, lang);
      s = MESSAGES.en[key];
    }
  }
  if (s === undefined) s = key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
    }
  }
  return s;
}

interface I18nCtx {
  lang: string;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const Ctx = createContext<I18nCtx>({ lang: "en", t: (k) => k });

/** Controlled provider - the active language comes from settings. */
export function I18nProvider({
  lang,
  extra,
  children,
}: {
  lang: string;
  extra?: Record<string, string> | null;
  children: React.ReactNode;
}) {
  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) =>
      translate(lang, key, vars, extra),
    [lang, extra],
  );
  const value = useMemo(() => ({ lang, t }), [lang, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nCtx {
  return useContext(Ctx);
}

/** Builtin language check (custom packs use "file:<id>" and pass too). */
export function isLang(v: string | null | undefined): v is Lang {
  return !!v && Object.prototype.hasOwnProperty.call(MESSAGES, v);
}

// Dev only: when a locale file (or this module) changes, hot-swapping would
// create a second translation context and every text would show its raw
// key. A full page reload keeps everything consistent.
if (import.meta.hot) {
  import.meta.hot.accept(() => window.location.reload());
}
