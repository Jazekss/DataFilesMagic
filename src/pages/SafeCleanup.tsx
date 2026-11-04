import { useEffect, useState } from "react";
import type { CleanupReport, FolderEntry, ScanReport } from "../types";
import { emptyGreenFolders, fmtBytes, getLastReport, isTauri, setIgnored } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { DetailsModal } from "../components/DetailsModal";
import { folderColumns, pathContextMenu } from "../lib/columns";
import type { CtxItem } from "../components/ContextMenu";

type Tab = "green" | "ignored";

/**
 * GREEN folders only (temp, caches, crash dumps, shader caches): "Clean"
 * empties the folder - contents go to the Recycle Bin, the folder itself
 * stays, files in use are skipped. The backend re-checks every path.
 */
export function SafeCleanup() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);
  const [tab, setTab] = useState<Tab>("green");
  const [detail, setDetail] = useState<FolderEntry | null>(null);
  const [confirm, setConfirm] = useState<FolderEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CleanupReport | null>(null);

  const load = () => getLastReport().then(setReport);
  useEffect(() => {
    load();
  }, []);

  const folders = report?.folders ?? [];
  // Hard rule: only GREEN, existing, real (non-link) paths, never ignored.
  const green = folders.filter(
    (f) => f.risk === "green" && !f.is_ignored && f.exists !== false && !f.is_link,
  );
  const ignored = folders.filter((f) => f.is_ignored);
  const total = green.reduce((s, f) => s + f.size_bytes, 0);
  const cols = folderColumns(t, {
    hide: ["files", "folders", "confidence"],
  });

  const tabs = [
    { id: "green", label: t("cleanup.tabGreen"), count: green.length },
    { id: "ignored", label: t("cleanup.tabIgnored"), count: ignored.length },
  ];
  const rows = tab === "green" ? green : ignored;

  const baseMenu = pathContextMenu(t, cols, { info: setDetail, onChanged: load });
  const menu = (row: FolderEntry, col: string | null): CtxItem[] => {
    const top: CtxItem[] = [];
    if (row.risk === "green" && !row.is_ignored) {
      top.push({
        label: t("cleanup.cleanOne"),
        disabled: !isTauri || row.size_bytes === 0,
        onClick: () => setConfirm([row]),
      });
    }
    top.push({
      label: row.is_ignored ? t("ctx.unignore") : t("ctx.markIgnored"),
      onClick: () => setIgnored(row.path, !row.is_ignored).then(load),
    });
    top.push({ separator: true });
    // The generic menu repeats ignore - drop that duplicate.
    const rest = baseMenu(row, col).filter(
      (i) => !("label" in i) || (i.label !== t("ctx.markIgnored") && i.label !== t("ctx.unignore")),
    );
    return [...top, ...rest];
  };

  const run = async (list: FolderEntry[]) => {
    setBusy(true);
    try {
      setResult(await emptyGreenFolders(list.map((f) => f.path)));
    } catch (e) {
      setResult({ deleted: [], kept: [], keep_folder: null, reg_backup: null, errors: [String(e)] });
    } finally {
      setBusy(false);
      setConfirm(null);
      load();
    }
  };

  const cleanable = green.filter((f) => f.size_bytes > 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("cleanup.title")}</h1>
          <div className="sub">
            {t("cleanup.statusLine")} · {fmtBytes(total)}
          </div>
        </div>
      </div>

      {result && (
        <div className={result.errors.length ? "error-box" : "info-box"} style={{ marginBottom: 8 }}>
          {t("cleanup.done", {
            n: result.deleted.length,
            size: fmtBytes(result.freed_bytes ?? 0),
          })}
          {(result.skipped_bytes ?? 0) > 0 && (
            <> · {t("cleanup.inUse", { size: fmtBytes(result.skipped_bytes ?? 0) })}</>
          )}
          {result.errors.map((e, i) => (
            <div key={i} className="small">{e}</div>
          ))}
        </div>
      )}

      <TableShell
        tableId={tab === "green" ? "safe_cleanup_green" : "safe_cleanup_ignored"}
        title={t("cleanup.candidates")}
        tabs={tabs}
        activeTab={tab}
        onTabChange={(id) => setTab(id as Tab)}
        columns={cols}
        rows={rows}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        contextMenu={menu}
        onRowDblClick={setDetail}
        emptyText={t("cleanup.empty")}
        style={{ flex: 1 }}
        info={t("cleanup.protectedBanner")}
        headExtra={
          tab === "green" ? (
            <button
              className="btn danger"
              disabled={!isTauri || busy || cleanable.length === 0}
              onClick={() => setConfirm(cleanable)}
            >
              {t("cleanup.cleanAll", { n: cleanable.length, size: fmtBytes(total) })}
            </button>
          ) : undefined
        }
      />

      {confirm && (
        <div className="modal-backdrop" onClick={() => !busy && setConfirm(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">{t("cleanup.confirmTitle")}</div>
            <div className="modal-body">
              <p>
                {t("cleanup.confirmText", {
                  n: confirm.length,
                  size: fmtBytes(confirm.reduce((s, f) => s + f.size_bytes, 0)),
                })}
              </p>
              <div style={{ maxHeight: 220, overflow: "auto" }}>
                {confirm.map((f) => (
                  <div key={f.path} className="small row" style={{ gap: 8 }}>
                    <span className="mono" style={{ minWidth: 70, textAlign: "right" }}>
                      {fmtBytes(f.size_bytes)}
                    </span>
                    <span className="path">{f.path}</span>
                  </div>
                ))}
              </div>
              <p className="muted small">{t("cleanup.confirmSafety")}</p>
              {busy && <div className="progress indeterminate"><div /></div>}
            </div>
            <div className="modal-foot">
              <button className="btn danger" disabled={busy} onClick={() => void run(confirm)}>
                {t("cleanup.cleanOne")}
              </button>
              <span className="spacer" />
              <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        </div>
      )}

      <DetailsModal
        entry={detail}
        onClose={() => setDetail(null)}
        onChanged={load}
      />
    </>
  );
}
