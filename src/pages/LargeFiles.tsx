import { useEffect, useMemo, useState } from "react";
import type { FileEntry, ScanReport } from "../types";
import { fmtBytes, getLastReport, getSetting, setSetting } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useBulk } from "../lib/bulk";
import { useSettings } from "../lib/settings";
import { TableShell } from "../components/TableShell";
import { fileColumns, fileContextMenu } from "../lib/columns";
import type { ColDef } from "../components/DataTable";

type Cat =
  | "all"
  | "video"
  | "audio"
  | "photo"
  | "document"
  | "archive"
  | "image"
  | "installer"
  | "game"
  | "vm"
  | "other";

const EXT: Record<Exclude<Cat, "all" | "other">, string[]> = {
  video: ["mp4", "mkv", "avi", "mov", "wmv", "webm", "m4v", "ts", "flv", "mpg", "mpeg", "3gp", "vob", "m2ts"],
  audio: ["mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "wma", "aiff", "ape"],
  photo: ["jpg", "jpeg", "png", "heic", "raw", "cr2", "cr3", "nef", "arw", "dng", "tif", "tiff", "psd", "psb", "ai", "gif", "webp"],
  document: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "epub", "txt", "csv"],
  archive: ["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "zst", "cab"],
  image: ["iso", "img", "bin", "cue", "mdf", "mds", "nrg", "dmg", "wim", "esd"],
  installer: ["exe", "msi", "msix", "msixbundle", "appx", "appxbundle"],
  game: ["pak", "vpk", "pck", "forge", "bdt", "rpa", "bundle", "assets", "ucas", "utoc", "arc", "big", "dat"],
  vm: ["vhd", "vhdx", "vmdk", "vdi", "qcow2", "avhdx"],
};

const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
};
const catOf = (f: FileEntry): Exclude<Cat, "all"> => {
  const e = extOf(f.name);
  for (const [k, list] of Object.entries(EXT)) if (list.includes(e)) return k as Exclude<Cat, "all">;
  return "other";
};

/**
 * Large files found by the last scan (the scan collects every file >= 50 MB,
 * up to 2000). Filter by a minimum size and by kind; right-click for
 * open folder / copy path.
 */
export function LargeFiles() {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [report, setReport] = useState<ScanReport | null>(null);
  const [minMb, setMinMb] = useState(100);
  const [tab, setTab] = useState<Cat>("all");

  useEffect(() => {
    getLastReport().then(setReport);
    getSetting("largeFiles.minMB").then((v) => {
      const n = Number(v);
      if (v && Number.isFinite(n) && n > 0) setMinMb(n);
    });
  }, []);

  const files = useMemo(
    () => (report?.files ?? []).filter((f) => f.exists !== false && f.size_bytes >= minMb * 1024 * 1024),
    [report, minMb],
  );
  const base = fileColumns(t);
  const cols: ColDef<FileEntry>[] = [
    ...base.slice(0, 1),
    {
      id: "ext",
      title: t("largeFiles.ext"),
      width: 60,
      value: (r) => extOf(r.name),
      // Tinted by kind so videos / photos / audio stand out while browsing.
      render: (r) => <span className={"lf-cat lf-" + catOf(r)}>{extOf(r.name) || "-"}</span>,
    },
    {
      id: "kind",
      title: t("uninstPage.kind"),
      width: 90,
      value: (r) => t(`largeFiles.cat.${catOf(r)}`),
      render: (r) => <span className={"lf-cat lf-" + catOf(r)}>{t(`largeFiles.cat.${catOf(r)}`)}</span>,
    },
    // Size + date before the wide Path column so they stay visible.
    ...base.filter((c) => c.id === "size" || c.id === "modified"),
    ...base.slice(1).filter((c) => c.id !== "size" && c.id !== "modified"),
  ];

  const cats: Cat[] = ["all", "video", "audio", "photo", "document", "archive", "image", "installer", "game", "vm", "other"];
  const byCat = (c: Cat) => (c === "all" ? files : files.filter((f) => catOf(f) === c));
  const tabs = cats
    .map((c) => {
      const l = byCat(c);
      return {
        id: c,
        label: t(`largeFiles.cat.${c}`),
        countText: `${l.length} · ${fmtBytes(l.reduce((s, f) => s + f.size_bytes, 0))}`,
        n: l.length,
      };
    })
    .filter((x) => x.id === "all" || x.n > 0);

  const lfBulk = useBulk<FileEntry>(t, fileContextMenu(t, cols), { id: "largefiles" });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("largeFiles.title")}</h1>
          <div className="sub">{t("largeFiles.subtitle")}</div>
        </div>
        <label className="row" style={{ gap: 6, alignItems: "center" }}>
          <span className="muted">{t("largeFiles.minSize")}</span>
          <input
            className="input"
            type="number"
            min={50}
            step={50}
            style={{ width: 90 }}
            value={minMb}
            onChange={(e) => {
              const n = Math.max(50, Number(e.target.value) || 50);
              setMinMb(n);
              setSetting("largeFiles.minMB", String(n));
            }}
          />
          <span className="muted">MB</span>
        </label>
      </div>
      <TableShell
        tableId="large_files"
        tabs={tabs}
        activeTab={tab}
        onTabChange={(id) => setTab(id as Cat)}
        style={{ flex: 1 }}
        columns={cols}
        rows={byCat(tab)}
        rowKey={(r) => r.path}
        tooltips={settings.tooltips}
        selection={lfBulk.selection}
        onSelectionChange={lfBulk.onSelectionChange}
        contextMenu={lfBulk.contextMenu}
        emptyText={t("largeFiles.empty")}
        info={t("largeFiles.hint")}
      />
    </>
  );
}
