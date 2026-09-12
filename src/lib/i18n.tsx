import React, { createContext, useCallback, useContext, useMemo } from "react";
import en from "../locales/en.json";
import lv from "../locales/lv.json";
import ru from "../locales/ru.json";

export type Lang = "en" | "lv" | "ru";
export const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "lv", label: "Latviešu" },
  { id: "ru", label: "Русский" },
];

const MESSAGES: Record<Lang, Record<string, string>> = {
  en: en as Record<string, string>,
  lv: lv as Record<string, string>,
  ru: ru as Record<string, string>,
};

export function translate(
  lang: Lang,
  key: string,
  vars?: Record<string, string | number>,
): string {
  let s = MESSAGES[lang]?.[key];
  if (s === undefined) {
    if (lang !== "en") console.warn(`[i18n] missing key "${key}" for ${lang}`);
    s = MESSAGES.en[key] ?? key;
  }
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
    }
  }
  return s;
}

interface I18nCtx {
  lang: Lang;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const Ctx = createContext<I18nCtx>({ lang: "en", t: (k) => k });

/** Controlled provider - the active language comes from settings. */
export function I18nProvider({
  lang,
  children,
}: {
  lang: Lang;
  children: React.ReactNode;
}) {
  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) =>
      translate(lang, key, vars),
    [lang],
  );
  const value = useMemo(() => ({ lang, t }), [lang, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nCtx {
  return useContext(Ctx);
}

export function isLang(v: string | null | undefined): v is Lang {
  return v === "en" || v === "lv" || v === "ru";
}
