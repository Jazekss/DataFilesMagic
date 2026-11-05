import { isTauri, openExternal } from "../lib/api";
import { COFFEE_URL, PROFILE_URL, WEBSITE_URL } from "../lib/community";
import { useI18n } from "../lib/i18n";

function go(url: string) {
  if (isTauri) void openExternal(url);
  else window.open(url, "_blank", "noopener");
}

/** Official-looking "Buy me a coffee" button (brand yellow, not accent). */
export function CoffeeButton({ small }: { small?: boolean }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={"bmc-btn" + (small ? " small" : "")}
      onClick={() => go(COFFEE_URL)}
      title="buymeacoffee.com/jazeknom"
    >
      <span className="bmc-cup" aria-hidden>
        ☕
      </span>
      {t("support.coffee")}
    </button>
  );
}

const GitHubIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden>
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
);

const GlobeIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden>
    <path d="M8 0a8 8 0 100 16A8 8 0 008 0zm5.9 7h-2.43a12.6 12.6 0 00-.98-4.58A6.02 6.02 0 0113.9 7zM8 2.04c.6.78 1.3 2.4 1.46 4.96H6.54C6.7 4.44 7.4 2.82 8 2.04zM5.5 2.42A12.6 12.6 0 004.53 7H2.1a6.02 6.02 0 013.4-4.58zM2.1 9h2.43c.1 1.73.47 3.3.98 4.58A6.02 6.02 0 012.1 9zM8 13.96C7.4 13.18 6.7 11.56 6.54 9h2.92C9.3 11.56 8.6 13.18 8 13.96zm2.5-.38c.5-1.28.88-2.85.97-4.58h2.43a6.02 6.02 0 01-3.4 4.58z" />
  </svg>
);

/** GitHub + website links with icons (no visible URLs). */
export function AuthorLinks() {
  return (
    <span className="author-links">
      <button
        type="button"
        className="link-btn icon-link"
        title="github.com/Jazekss"
        onClick={() => go(PROFILE_URL)}
      >
        <GitHubIcon />
        Jazekss
      </button>
      <button
        type="button"
        className="link-btn icon-link"
        title="jkdizains.lv"
        onClick={() => go(WEBSITE_URL)}
      >
        <GlobeIcon />
        JKdizains
      </button>
    </span>
  );
}
