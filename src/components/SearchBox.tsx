import { useI18n } from "../lib/i18n";

/** Live filter input with a clear (x) button. */
export function SearchBox({
  value,
  onChange,
  placeholder,
  width = 260,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  width?: number;
}) {
  const { t } = useI18n();
  return (
    <span className="search-box" style={{ width }}>
      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
        <circle cx="7" cy="7" r="4.5" />
        <path d="M10.5 10.5 14 14" strokeLinecap="round" />
      </svg>
      <input
        className="input"
        value={value}
        placeholder={placeholder ?? t("common.search")}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onChange("")}
      />
      {value && (
        <button className="sb-clear" title={t("common.clear")} onClick={() => onChange("")}>
          ✕
        </button>
      )}
    </span>
  );
}
