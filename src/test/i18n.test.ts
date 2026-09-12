import { describe, expect, it } from "vitest";
import en from "../locales/en.json";
import lv from "../locales/lv.json";
import ru from "../locales/ru.json";
import { translate } from "../lib/i18n";

const enKeys = Object.keys(en).sort();

describe("locale files", () => {
  it.each([
    ["lv", lv],
    ["ru", ru],
  ])("%s has exactly the same keys as en.json", (_name, locale) => {
    expect(Object.keys(locale).sort()).toEqual(enKeys);
  });
});

describe("translate", () => {
  it("returns English by default and other languages when switched", () => {
    expect(translate("en", "nav.dashboard")).toBe("Dashboard");
    expect(translate("lv", "nav.dashboard")).toBe("Pārskats");
    expect(translate("ru", "nav.dashboard")).toBe("Обзор");
  });

  it("falls back to English for missing keys", () => {
    expect(translate("lv", "nonexistent.key.fallback" as never)).toBe(
      "nonexistent.key.fallback",
    );
  });

  it("interpolates variables", () => {
    expect(translate("en", "common.items", { count: 5 })).toBe("5 items");
  });
});
