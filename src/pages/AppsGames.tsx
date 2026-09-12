import { useCallback, useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { InstalledApp } from "../types";
import { isTauri, listInstalledApps, listStoreApps } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { DataTable } from "../components/DataTable";
import { appColumns, copyText } from "../lib/columns";
import type { CtxItem } from "../components/ContextMenu";

export function AppsGames() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [apps, setApps] = useState<InstalledApp[] | null>(null);
  const [storeApps, setStoreApps] = useState<InstalledApp[] | null>(null);
  const [portable, setPortable] = useState<string[]>([]);
  const [portableInput, setPortableInput] = useState("");

  useEffect(() => {
    listInstalledApps().then(setApps);
    listStoreApps().then(setStoreApps);
  }, []);

  const addPortable = useCallback(
    (p: string) => {
      const v = p.trim();
      if (v && !portable.includes(v)) setPortable((c) => [...c, v]);
      setPortableInput("");
    },
    [portable],
  );

  const browsePortable = useCallback(async () => {
    if (!isTauri) return;
    const picked = await openDialog({ directory: true });
    if (typeof picked === "string") addPortable(picked);
  }, [addPortable]);

  const cols = appColumns(t);
  const appMenu = (row: InstalledApp): CtxItem[] => [
    { label: t("ctx.copyName"), onClick: () => copyText(row.name) },
    {
      label: t("ctx.copyPath"),
      disabled: !row.install_location,
      onClick: () => copyText(row.install_location ?? ""),
    },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("apps.title")}</h1>
          <div className="sub">{t("apps.subtitle")}</div>
        </div>
      </div>

      <DataTable
        tableId="apps.installed"
        title={t("apps.desktop")}
        columns={cols}
        rows={apps ?? []}
        rowKey={(r) => r.name + (r.registry_key ?? "")}
        tooltips={settings.tooltips}
        contextMenu={appMenu}
        emptyText={apps === null ? t("apps.loading") : t("apps.empty")}
        style={{ flex: 1, minHeight: 220 }}
      />

      <div className="banner warn">{t("apps.storeWarning")}</div>
      <DataTable
        tableId="apps.store"
        title={t("apps.store")}
        columns={cols}
        rows={storeApps ?? []}
        rowKey={(r) => r.name}
        tooltips={settings.tooltips}
        contextMenu={appMenu}
        emptyText={storeApps === null ? t("apps.loading") : t("apps.empty")}
        maxHeight={200}
      />

      <div className="panel">
        <div className="panel-head">{t("apps.portable")}</div>
        <div className="panel-body">
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
            {t("apps.portableHint")}
          </div>
          <div className="flex">
            <input
              className="input grow"
              placeholder="X:\Apps"
              value={portableInput}
              onChange={(e) => setPortableInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addPortable(portableInput)}
            />
            <button className="btn" onClick={() => addPortable(portableInput)}>
              {t("scan.add")}
            </button>
            <button className="btn" onClick={browsePortable} disabled={!isTauri}>
              {t("scan.browse")}
            </button>
          </div>
          {portable.map((p) => (
            <label className="check" key={p} style={{ marginTop: 4 }}>
              <input
                type="checkbox"
                checked
                onChange={() => setPortable((prev) => prev.filter((x) => x !== p))}
              />
              <span className="mono">{p}</span>
            </label>
          ))}
        </div>
      </div>
    </>
  );
}
