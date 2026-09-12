import type { DriveInfo } from "../types";
import { fmtBytes } from "../lib/api";
import { useI18n } from "../lib/i18n";
import logo from "../assets/logo.png";

export function TopStrip({ drives }: { drives: DriveInfo[] }) {
  const { t } = useI18n();
  return (
    <div className="drive-strip">
      <div className="strip-brand">
        <img src={logo} alt="" data-testid="app-logo-strip" />
        <span>{t("app.name")}</span>
      </div>
      {drives.map((d) => {
        const pct = d.total_bytes ? (d.used_bytes / d.total_bytes) * 100 : 0;
        return (
          <div className="drive-chip" key={d.mount} title={d.mount}>
            <span className="dc-name">{d.name}</span>
            <div className="dc-bar">
              <div style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
            <span>{fmtBytes(d.free_bytes)} Free</span>
          </div>
        );
      })}
      <div className="strip-right">{t("banner.analysisOnly")}</div>
    </div>
  );
}
