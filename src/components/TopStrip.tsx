import type { DriveInfo } from "../types";
import { fmtBytes } from "../lib/api";
import { useI18n } from "../lib/i18n";

export function TopStrip({
  drives,
  onDriveClick,
  activeMount,
}: {
  drives: DriveInfo[];
  onDriveClick?: (mount: string) => void;
  activeMount?: string | null;
}) {
  const { t } = useI18n();
  return (
    <div className="drive-strip">
      <div
        className={
          "drive-chip" +
          (onDriveClick ? " clickable" : "") +
          (activeMount === "all" ? " active" : "")
        }
        onClick={() => onDriveClick?.("all")}
      >
        <span className="dc-name">{t("scope.all")}</span>
      </div>
      {drives.map((d) => {
        const pct = d.total_bytes ? (d.used_bytes / d.total_bytes) * 100 : 0;
        return (
          <div
            className={
              "drive-chip" +
              (onDriveClick ? " clickable" : "") +
              (activeMount === d.mount ? " active" : "")
            }
            key={d.mount}
            onClick={() => onDriveClick?.(d.mount)}
            title={`${d.name} ${d.label ? `(${d.label}) ` : ""}${d.file_system}${d.is_removable ? " · removable" : ""}`}
          >
            <span className="dc-name">{d.name}</span>
            <div className="dc-bar">
              <div style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
            <span className="dc-free">{fmtBytes(d.free_bytes)} {t("drive.free")}</span>
            <span className="dc-total">/ {fmtBytes(d.total_bytes)}</span>
          </div>
        );
      })}
      <div className="strip-right">{t("banner.analysisOnly")}</div>
    </div>
  );
}
