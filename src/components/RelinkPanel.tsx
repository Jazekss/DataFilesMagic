import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { RelinkItem } from "../types";
import {
  fmtBytes,
  getSetting,
  isTauri,
  relinkItems,
  scanRelink,
  setSetting,
} from "../lib/api";
import { useI18n } from "../lib/i18n";

/**
 * Settings panel: re-create junctions from `DataFilesMagic-links.json`
 * after a clean Windows install, plus the online-identification toggle.
 */
export function RelinkPanel({ onDone }: { onDone?: () => void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<RelinkItem[] | null>(null);
  const [root, setRoot] = useState<string | undefined>(undefined);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [replace, setReplace] = useState(false);
  const [msg, setMsg] = useState("");
  const [online, setOnline] = useState(true);

  useEffect(() => {
    getSetting("onlineLookup").then((v) => setOnline(v !== "0"));
  }, []);

  const load = async (r?: string) => {
    setErr("");
    setMsg("");
    setRoot(r);
    try {
      setItems(await scanRelink(r));
    } catch (e) {
      setItems(null);
      setErr(String(e));
    }
  };

  const pick = async () => {
    if (!isTauri) return;
    const p = await openDialog({ directory: true });
    if (typeof p === "string") load(p);
  };

  const todo = (items ?? []).filter(
    (i) => i.status === "ready" || (replace && i.status === "exists"),
  );

  const run = async () => {
    setBusy(true);
    try {
      const res = await relinkItems(todo, replace);
      const ok = res.filter((r) => r.ok).length;
      const fails = res.filter((r) => !r.ok);
      setMsg(
        t("relink.done", { ok, fail: fails.length }) +
          (fails.length ? "\n" + fails.map((f) => `${f.original}: ${f.message}`).join("\n") : ""),
      );
      await load(root);
      onDone?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-head">{t("relink.title")}</div>
      <div className="panel-body">
        <p className="muted small">{t("relink.hint")}</p>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn" onClick={() => load()} disabled={!isTauri}>
            {t("relink.scan")}
          </button>
          <button className="btn" onClick={pick} disabled={!isTauri}>
            {t("relink.pick")}
          </button>
        </div>
        {err && <div className="error-box">{err}</div>}
        {items && items.length === 0 && <p className="muted">{t("relink.none")}</p>}
        {items && items.length > 0 && (
          <>
            <table className="relink-list">
              <tbody>
                {items.map((i) => (
                  <tr key={i.original}>
                    <td className="path">
                      <b>{i.owner || i.original.split(/[\\/]/).pop()}</b>
                      <div className="muted">{i.original}</div>
                      <div className="muted">⇢ {i.target}</div>
                    </td>
                    <td className="num nowrap">{fmtBytes(i.size_bytes)}</td>
                    <td className="nowrap">
                      <span className="tag">{t(`relink.status.${i.status}`)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <label className="row" style={{ gap: 6, marginTop: 6 }}>
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => setReplace(e.target.checked)}
              />
              <span className="small">{t("relink.replace")}</span>
            </label>
            <button
              className="btn primary"
              disabled={busy || todo.length === 0}
              onClick={run}
            >
              {t("relink.run", { n: todo.length })}
            </button>
          </>
        )}
        {msg && <div className="small" style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{msg}</div>}

        <hr style={{ opacity: 0.2, margin: "10px 0" }} />
        <label className="row" style={{ gap: 6 }}>
          <input
            type="checkbox"
            checked={online}
            onChange={(e) => {
              setOnline(e.target.checked);
              setSetting("onlineLookup", e.target.checked ? "1" : "0");
            }}
          />
          <span>{t("settings.onlineLookup")}</span>
        </label>
        <p className="muted small">{t("settings.onlineLookupHint")}</p>
      </div>
    </div>
  );
}
