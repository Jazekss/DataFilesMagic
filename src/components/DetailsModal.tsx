import React, { useEffect, useState } from "react";
import type { FolderEntry, InstalledApp } from "../types";
import {
  fmtBytes,
  fmtDate,
  isTauri,
  openPath,
  removeFolderOverride,
  setFolderOverride,
} from "../lib/api";
import { copyText, detailLine } from "../lib/columns";
import { entryStatus, leftoverKind } from "../lib/columns";
import { RiskBadge } from "./RiskBadge";
import { useI18n } from "../lib/i18n";

type Entry = FolderEntry | InstalledApp;

function isFolder(e: Entry): e is FolderEntry {
  return "path" in e;
}

/** Compact details dialog for a folder entry or an installed app. */
export function DetailsModal({
  entry,
  related,
  onClose,
  onChanged,
}: {
  entry: Entry | null;
  related?: FolderEntry[];
  onClose: () => void;
  onChanged?: () => void;
}) {
  const { t } = useI18n();
  const [owner, setOwner] = useState("");
  const [category, setCategory] = useState("");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (entry && isFolder(entry)) {
      setOwner(entry.owner_app ?? "");
      setCategory("");
      setNote(entry.note ?? "");
    }
  }, [entry]);

  if (!entry) return null;
  const folder = isFolder(entry) ? entry : null;
  const app = isFolder(entry) ? null : entry;
  const path = folder?.path ?? app?.install_location ?? "";
  const relatedTotal = (related ?? []).reduce((s, r) => s + r.size_bytes, 0);

  const rows: [string, React.ReactNode][] = [];
  if (folder) {
    rows.push(
      [t("table.path"), <span className="path">{folder.path}</span>],
      [t("table.size"), fmtBytes(folder.size_bytes)],
      [
        t("table.files") + " / " + t("table.folders"),
        `${folder.file_count} / ${folder.folder_count}`,
      ],
      [t("table.ownerApp"), folder.owner_app ?? "-"],
      [t("detail.source"), folder.owner_source ?? "-"],
      [t("table.confidence"), `${folder.confidence}%`],
      [t("table.type"), folder.detected_type],
      [
        t("table.status"),
        <span className={`status-badge st-${entryStatus(folder)}`}>
          {t(`status.${entryStatus(folder)}`)}
        </span>,
      ],
      [t("table.risk"), <RiskBadge risk={folder.risk} />],
      [t("table.modified"), fmtDate(folder.modified_at)],
      [
        t("detail.exists"),
        folder.exists === false ? t("detail.no") : t("detail.yes"),
      ],
      [t("detail.lastVerified"), fmtDate(folder.last_verified_at)],
    );
    rows.push([
      t("detail.classification"),
      `${folder.detected_type} · ${folder.owner_source ?? "-"} · ${folder.confidence}%`,
    ]);
    rows.push([
      t("detail.suggested"),
      t(`detail.suggest.${folder.risk}`),
    ]);
    if (!folder.owner_app) {
      rows.push([t("leftover.reason"), t(`leftover.${leftoverKind(folder)}`)]);
    }
    if (folder.note) rows.push([t("detail.note"), folder.note]);
  } else {
    rows.push(
      [t("table.name"), entry.name],
      [t("table.publisher"), app?.publisher ?? "-"],
      [t("table.version"), app?.version ?? "-"],
      [
        t("table.kind"),
        app?.kind === "store" ? t("apps.kindStore") : t("apps.kindDesktop"),
      ],
      [
        t("table.installLocation"),
        <span className="path">{app?.install_location ?? "-"}</span>,
      ],
      [
        t("table.estimatedSize"),
        app?.estimated_size_bytes ? fmtBytes(app.estimated_size_bytes) : "-",
      ],
      [
        t("table.registryKey"),
        <span className="path">{app?.registry_key ?? "-"}</span>,
      ],
      [
        t("table.uninstallCmd"),
        <span className="path">{app?.uninstall_command ?? "-"}</span>,
      ],
    );
  }

  const copyDetails = () =>
    copyText(
      rows
        .map(([k, v]) => `${k}: ${typeof v === "string" ? v : detailLine(v)}`)
        .join("\n"),
    );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>{folder?.name ?? app?.name}</span>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <table className="detail-grid">
            <tbody>
              {rows.map(([k, v], i) => (
                <tr key={i}>
                  <td className="muted">{k}</td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {related && related.length > 0 && (
            <>
              <div className="modal-sec">{t("detail.related")}</div>
              {related.map((r) => (
                <div key={r.path} className="detail-rel">
                  <span className="path">{r.path}</span>
                  <span className="mono muted">{fmtBytes(r.size_bytes)}</span>
                </div>
              ))}
              <div className="muted" style={{ marginTop: 4 }}>
                {t("detail.relatedTotal")}: {fmtBytes(relatedTotal)}
              </div>
            </>
          )}

          {folder && (
            <>
              <div
                className="modal-sec"
                style={
                  folder.owner_app ? undefined : { color: "var(--accent)" }
                }
              >
                {t("detail.manualLabel")}
                {!folder.owner_app && ` ${t("detail.unknownOwner")}`}
              </div>
              <div className="modal-form">
                <input
                  className="input"
                  placeholder={t("detail.ownerPlaceholder")}
                  value={owner}
                  onChange={(e) => setOwner(e.target.value)}
                />
                <select
                  className="input"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="">{t("detail.catNone")}</option>
                  <option value="app">{t("detail.catApp")}</option>
                  <option value="game">{t("detail.catGame")}</option>
                  <option value="cache">{t("detail.catCache")}</option>
                  <option value="save">{t("detail.catSave")}</option>
                  <option value="leftover">{t("detail.catLeftover")}</option>
                  <option value="ignore">{t("detail.catIgnore")}</option>
                </select>
                <input
                  className="input"
                  placeholder={t("detail.notePlaceholder")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </>
          )}
        </div>
        <div className="modal-foot">
          <button
            className="btn"
            disabled={!isTauri || !path || folder?.exists === false}
            onClick={() => path && openPath(folder ? path : path)}
          >
            {t("ctx.openFolder")}
          </button>
          <button className="btn" onClick={() => copyText(path)}>
            {t("ctx.copyPath")}
          </button>
          <button className="btn" onClick={copyDetails}>
            {t("ctx.copyDetails")}
          </button>
          {folder && (
            <>
              <button
                className="btn primary"
                onClick={() => {
                  setFolderOverride(folder.path, owner, category, note).then(
                    () => {
                      setSaved(true);
                      onChanged?.();
                      setTimeout(() => setSaved(false), 2000);
                    },
                  );
                }}
              >
                {t("detail.saveLabel")}
              </button>
              {saved && (
                <span
                  className="green"
                  style={{ fontSize: 11, alignSelf: "center" }}
                >
                  {t("detail.savedOk")}
                </span>
              )}
              <button
                className="btn"
                onClick={() => {
                  removeFolderOverride(folder.path).then(() => {
                    onChanged?.();
                    onClose();
                  });
                }}
              >
                {t("detail.removeLabel")}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
