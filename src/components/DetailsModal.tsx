import React, { useEffect, useState } from "react";
import type { AppRelation, FolderEntry, InstalledApp } from "../types";
import {
  fmtBytes,
  fmtDate,
  getAppRelations,
  isTauri,
  openPath,
  removeFolderOverride,
  setFolderOverride,
} from "../lib/api";
import { copyText, detailLine, zoneTag } from "../lib/columns";
import { entryStatus, leftoverKind } from "../lib/columns";
import { RiskBadge } from "./RiskBadge";
import { useI18n } from "../lib/i18n";
import type { TFunction } from "../lib/types";
import { Select } from "./Select";

type Entry = FolderEntry | InstalledApp;

/** One discovered relation row: zone tag, path, missing mark, copy/open. */
function RelRow({ r, t }: { r: AppRelation; t: TFunction }) {
  return (
    <div className="detail-rel">
      <span className="zone-tag" title={t(`detail.relSrc.${r.source}`)}>
        {t(`detail.relKind.${r.kind}`)}
      </span>
      <span className="path" title={r.path}>
        {r.path}
      </span>
      {!r.exists && r.kind !== "registry" && (
        <span className="muted" style={{ fontSize: 10 }}>
          {t("detail.missing")}
        </span>
      )}
      <button
        className="icon-btn"
        title={t("ctx.copyPath")}
        onClick={() => copyText(r.path)}
      >
        ⧉
      </button>
      <button
        className="icon-btn"
        title={t("ctx.openFolder")}
        disabled={!isTauri || r.kind === "registry" || !r.exists}
        onClick={() => openPath(r.path)}
      >
        ↗
      </button>
    </div>
  );
}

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
  const [relations, setRelations] = useState<AppRelation[]>([]);

  useEffect(() => {
    if (entry && isFolder(entry)) {
      setOwner(entry.owner_app ?? "");
      setCategory("");
      setNote(entry.note ?? "");
      setRelations([]);
    } else if (entry) {
      // Geek-Uninstaller style: probe data zones, registry and the
      // uninstall log for everything that belongs to this app - works
      // even when the location was never part of a scan.
      setRelations([]);
      let live = true;
      getAppRelations(entry)
        .then((r) => {
          if (live) setRelations(r);
        })
        .catch(() => {});
      return () => {
        live = false;
      };
    }
  }, [entry]);

  if (!entry) return null;
  const folder = isFolder(entry) ? entry : null;
  const app = isFolder(entry) ? null : entry;
  const path = folder?.path ?? app?.install_location ?? "";
  const normP = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  // Only the topmost base folders matter - `ProgramData\Adobe` already
  // covers `ProgramData\Adobe\CameraRaw\Settings\Adobe` beneath it, so
  // nested duplicates are folded away and never double-counted.
  const topmost = <T extends { path: string }>(items: T[]): T[] => {
    const sorted = [...items].sort(
      (a, b) => normP(a.path).length - normP(b.path).length,
    );
    const keep: T[] = [];
    for (const it of sorted) {
      const ip = normP(it.path);
      if (keep.some((k) => ip.startsWith(normP(k.path) + "\\"))) continue;
      keep.push(it);
    }
    return keep;
  };
  const relTop = topmost(related ?? []);
  const relHelpers = relTop.filter((r) => r.detected_type === "installer_data");
  const relData = relTop.filter((r) => r.detected_type !== "installer_data");
  // Installer caches are attributed to the app but are not "its data" -
  // they are listed separately below and excluded from the total.
  const relatedTotal = relData.reduce((s, r) => s + r.size_bytes, 0);
  // Measured install-dir size from the last scan, when the registry's
  // EstimatedSize is missing (very common) or stale.
  const measuredInstallSize = (() => {
    if (!app?.install_location) return undefined;
    const lp = normP(app.install_location);
    return (related ?? []).find((r) => normP(r.path) === lp)?.size_bytes;
  })();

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
        t("detail.installSize"),
        measuredInstallSize ? fmtBytes(measuredInstallSize) : "-",
      ],
      [
        t("detail.registryKey"),
        <span className="path">{app?.registry_key ?? "-"}</span>,
      ],
      [
        t("detail.uninstallCmd"),
        <span className="path">{app?.uninstall_command ?? "-"}</span>,
      ],
    );
    if (app?.note) {
      const [why, where] = app.note.split(":", 2);
      rows.push([
        t("detail.orphanWhy"),
        `${t(`detail.orphan.${why}`)}${where ? ` — ${where}` : ""}`,
      ]);
    }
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
          {t("detail.title")}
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
              {relData.length > 0 && (
                <div className="modal-sec">{t("detail.related")}</div>
              )}
              {relData.map((r) => (
                  <div key={r.path} className="detail-rel">
                    {zoneTag(r.path) && (
                      <span className="zone-tag">{zoneTag(r.path)}</span>
                    )}
                    <span className="path" title={r.path}>
                      {r.path}
                    </span>
                    <span className="mono muted">
                      {r.size_bytes > 0 ? fmtBytes(r.size_bytes) : ""}
                    </span>
                    <button
                      className="icon-btn"
                      title={t("ctx.copyPath")}
                      onClick={() => copyText(r.path)}
                    >
                      ⧉
                    </button>
                    <button
                      className="icon-btn"
                      title={t("ctx.openFolder")}
                      disabled={!isTauri || r.exists === false}
                      onClick={() => openPath(r.path)}
                    >
                      ↗
                    </button>
                  </div>
                ))}
              <div className="muted" style={{ marginTop: 4 }}>
                {t("detail.relatedTotal")}: {fmtBytes(relatedTotal)}
              </div>
              {relHelpers.length > 0 && (
                <>
                  <div className="modal-sec">
                    {t("detail.installerHelpers")}
                  </div>
                  {relHelpers.map((r) => (
                      <div key={r.path} className="detail-rel">
                        <span className="zone-tag">Installer</span>
                        <span className="path" title={r.path}>
                          {r.path}
                        </span>
                        <span className="mono muted">
                          {r.size_bytes > 0 ? fmtBytes(r.size_bytes) : ""}
                        </span>
                        <button
                          className="icon-btn"
                          title={t("ctx.copyPath")}
                          onClick={() => copyText(r.path)}
                        >
                          ⧉
                        </button>
                        <button
                          className="icon-btn"
                          title={t("ctx.openFolder")}
                          disabled={!isTauri || r.exists === false}
                          onClick={() => openPath(r.path)}
                        >
                          ↗
                        </button>
                      </div>
                    ))}
                </>
              )}
            </>
          )}

          {app &&
            (() => {
              // "Detected related data" = relations minus what "Related
              // folders" already lists (the scan-derived section above).
              const relatedPaths = new Set(
                (related ?? []).map((r) =>
                  r.path.replace(/[\\/]+$/, "").toLowerCase(),
                ),
              );
              const fsRels = topmost(
                relations.filter(
                  (r) =>
                    r.kind !== "install" &&
                    r.kind !== "registry" &&
                    !relatedPaths.has(
                      r.path.replace(/[\\/]+$/, "").toLowerCase(),
                    ),
                ),
              );
              const regRels = relations.filter(
                (r) => r.kind === "registry",
              );
              return (
                <>
                  {fsRels.length > 0 && (
                    <>
                      <div className="modal-sec">
                        {t("detail.detectedData")}
                      </div>
                      {fsRels.map((r) => (
                        <RelRow key={`${r.kind}|${r.path}`} r={r} t={t} />
                      ))}
                    </>
                  )}
                  {regRels.length > 0 && (
                    <>
                      <div className="modal-sec">
                        {t("detail.regKeys")}
                      </div>
                      {regRels.map((r) => (
                        <RelRow key={`${r.kind}|${r.path}`} r={r} t={t} />
                      ))}
                    </>
                  )}
                </>
              );
            })()}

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
                <Select
                  className="input"
                  value={category}
                  onChange={(v) => setCategory(v)}
                >
                  <option value="">{t("detail.catNone")}</option>
                  <option value="app">{t("detail.catApp")}</option>
                  <option value="game">{t("detail.catGame")}</option>
                  <option value="cache">{t("detail.catCache")}</option>
                  <option value="save">{t("detail.catSave")}</option>
                  <option value="leftover">{t("detail.catLeftover")}</option>
                  <option value="ignore">{t("detail.catIgnore")}</option>
                </Select>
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
