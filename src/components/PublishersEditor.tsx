import { useEffect, useMemo, useRef, useState } from "react";
import { getSetting, listBuiltinPublishers, openExternal, setSetting } from "../lib/api";
import { REPO_URL } from "../lib/community";
import { useI18n } from "../lib/i18n";

/** One publisher: canonical name + aliases. */
interface Pub {
  name: string;
  aliases: string[];
}

/** Row in the merged list. */
interface Row extends Pub {
  /** builtin = untouched, edited = built-in with user aliases, custom = user-added */
  origin: "builtin" | "edited" | "custom";
}

/** `Name = a, b` per line (same format the backend parses). */
function parseCustom(text: string): Pub[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      const name = (i >= 0 ? l.slice(0, i) : l).trim();
      const aliases = i >= 0 ? splitAliases(l.slice(i + 1)) : [];
      return { name, aliases };
    })
    .filter((p) => p.name);
}

function splitAliases(s: string): string[] {
  return s
    .split(",")
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
}

function serialize(list: Pub[]): string {
  return list
    .map((p) => (p.aliases.length ? `${p.name} = ${p.aliases.join(", ")}` : p.name))
    .join("\n");
}

const key = (n: string) => n.trim().toLowerCase();

/** Built-in list (alphabetical) followed by user additions in the order added. */
function merge(builtin: Pub[], custom: Pub[]): Row[] {
  const byName = new Map(custom.map((c) => [key(c.name), c] as const));
  const rows: Row[] = builtin
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((b): Row => {
      const c = byName.get(key(b.name));
      return c ? { ...c, name: b.name, origin: "edited" } : { ...b, origin: "builtin" };
    });
  const builtinNames = new Set(builtin.map((b) => key(b.name)));
  for (const c of custom) {
    if (!builtinNames.has(key(c.name))) rows.push({ ...c, origin: "custom" });
  }
  return rows;
}

/** Turns edited rows back into the user's `publisherDb` entries. */
function toCustom(rows: Row[], builtin: Pub[]): Pub[] {
  const orig = new Map(builtin.map((b) => [key(b.name), b] as const));
  const out: Pub[] = [];
  for (const r of rows) {
    if (!r.name.trim()) continue;
    const b = orig.get(key(r.name));
    if (!b) out.push({ name: r.name.trim(), aliases: r.aliases });
    else if (b.aliases.join(",") !== r.aliases.join(",")) out.push({ name: b.name, aliases: r.aliases });
  }
  return out;
}

function matches(p: Pub, f: string) {
  return !f || p.name.toLowerCase().includes(f) || p.aliases.some((a) => a.includes(f));
}

/** Settings card body: counts, filter, "+" and the scrollable list. */
export function PublishersCard() {
  const { t } = useI18n();
  const [builtin, setBuiltin] = useState<Pub[]>([]);
  const [custom, setCustom] = useState<Pub[]>([]);
  const [filter, setFilter] = useState("");
  /** null = closed; "" = open and add a new row; name = open editing that row */
  const [editor, setEditor] = useState<string | null>(null);

  useEffect(() => {
    listBuiltinPublishers()
      .then((l) => setBuiltin(l.map(([name, aliases]) => ({ name, aliases }))))
      .catch(() => {});
    getSetting("publisherDb").then((v) => setCustom(parseCustom(v ?? "")));
  }, []);

  const rows = useMemo(() => merge(builtin, custom), [builtin, custom]);
  const added = rows.filter((r) => r.origin === "custom").length;
  const f = filter.trim().toLowerCase();

  return (
    <>
      <div className="row">
        <span className="lbl">
          {t("pubs.builtin", { count: builtin.length })}
          {added > 0 && <span className="pub-added"> +{added}</span>}
        </span>
        <span className="pub-tools">
          <input
            className="input"
            placeholder={t("pubs.filter")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button className="btn pub-plus" title={t("pubs.add")} onClick={() => setEditor("")}>
            +
          </button>
        </span>
      </div>
      <div className="row grow">
        <div className="pub-list">
          {rows
            .filter((r) => matches(r, f))
            .map((r) => (
              <div
                key={r.name}
                className={"pub-item is-" + r.origin}
                title={t("pubs.clickToEdit")}
                onDoubleClick={() => setEditor(r.name)}
              >
                <b>{r.name}</b> <span className="muted">= {r.aliases.join(", ")}</span>
              </div>
            ))}
        </div>
      </div>
      <div className="row">
        <span className="hint">{t("pubs.saved")}</span>
        {custom.length > 0 && (
          <button className="btn" onClick={() => openExternal(suggestUrl(custom))}>
            {t("pubs.share")}
          </button>
        )}
      </div>
      {editor !== null && (
        <PubListEditor
          rows={rows}
          builtin={builtin}
          focus={editor}
          onClose={() => setEditor(null)}
          onSave={async (next) => {
            const c = toCustom(next, builtin);
            setCustom(c);
            await setSetting("publisherDb", serialize(c));
            setEditor(null);
          }}
        />
      )}
    </>
  );
}

/**
 * Full-list editor: double-click a row to edit it, "Add row" appends an
 * editable row at the bottom. Built-in names are fixed (aliases editable).
 */
function PubListEditor({
  rows: initial,
  builtin,
  focus,
  onClose,
  onSave,
}: {
  rows: Row[];
  builtin: Pub[];
  focus: string;
  onClose: () => void;
  onSave: (rows: Row[]) => void;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState<Row[]>(() =>
    focus === "" ? [...initial, { name: "", aliases: [], origin: "custom" }] : initial,
  );
  const [edit, setEdit] = useState<number>(() =>
    focus === "" ? initial.length : initial.findIndex((r) => r.name === focus),
  );
  const [aliasText, setAliasText] = useState(() =>
    focus === "" ? "" : (initial.find((r) => r.name === focus)?.aliases.join(", ") ?? ""),
  );
  const [filter, setFilter] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the row being edited in view (new rows land at the bottom).
  useEffect(() => {
    const el = listRef.current?.querySelector(".pub-edit-row.editing");
    el?.scrollIntoView({ block: "center" });
  }, [edit]);

  const commit = () => {
    if (edit < 0) return;
    setRows((prev) => {
      const next = prev.slice();
      const r = next[edit];
      if (!r) return prev;
      const aliases = splitAliases(aliasText);
      const changed = r.aliases.join(",") !== aliases.join(",");
      next[edit] = {
        ...r,
        aliases,
        origin: r.origin === "builtin" && changed ? "edited" : r.origin,
      };
      // Drop a new row left without a name.
      return next.filter((x, i) => !(i === edit && x.origin === "custom" && !x.name.trim()));
    });
    setEdit(-1);
  };

  const startEdit = (i: number) => {
    if (edit >= 0) commit();
    setEdit(i);
    setAliasText(rows[i]?.aliases.join(", ") ?? "");
  };

  const addRow = () => {
    if (edit >= 0) commit();
    setRows((prev) => [...prev, { name: "", aliases: [], origin: "custom" }]);
    setEdit(rows.length);
    setAliasText("");
    setFilter("");
  };

  const remove = (i: number) => {
    setRows((prev) => prev.filter((_, j) => j !== i));
    setEdit(-1);
  };

  const f = filter.trim().toLowerCase();

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal pub-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          {t("pubs.title")}
          <span className="spacer" />
          <input
            className="input"
            style={{ width: 160 }}
            placeholder={t("pubs.filter")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button className="btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body pub-edit-list" ref={listRef}>
          <div className="hint" style={{ marginBottom: 6 }}>
            {t("pubs.editorHint")}
          </div>
          {rows.map((r, i) =>
            i !== edit && !matches(r, f) ? null : (
              <div
                key={i}
                className={"pub-edit-row is-" + r.origin + (i === edit ? " editing" : "")}
                onDoubleClick={() => i !== edit && startEdit(i)}
              >
                {i === edit ? (
                  <>
                    <input
                      className="input pe-name"
                      value={r.name}
                      disabled={r.origin !== "custom"}
                      placeholder={t("pubs.name")}
                      autoFocus={r.origin === "custom"}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((x, j): Row => (j === i ? { ...x, name: e.target.value } : x)),
                        )
                      }
                    />
                    <input
                      className="input pe-aliases"
                      value={aliasText}
                      placeholder={t("pubs.aliases")}
                      autoFocus={r.origin !== "custom"}
                      onChange={(e) => setAliasText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commit();
                        if (e.key === "Escape") setEdit(-1);
                      }}
                    />
                    <button className="btn primary" onClick={commit}>
                      ✓
                    </button>
                  </>
                ) : (
                  <>
                    <b className="pe-name">{r.name}</b>
                    <span className="muted pe-aliases">{r.aliases.join(", ")}</span>
                    {r.origin !== "builtin" && (
                      <button
                        className="btn pe-del"
                        title={r.origin === "edited" ? t("pubs.revert") : t("pubs.remove")}
                        onClick={() => {
                          if (r.origin === "custom") remove(i);
                          else
                            setRows((prev) =>
                              prev.map((x, j): Row =>
                                j === i
                                  ? {
                                      ...x,
                                      origin: "builtin",
                                      aliases:
                                        builtin.find((b) => key(b.name) === key(x.name))
                                          ?.aliases ?? x.aliases,
                                    }
                                  : x,
                              ),
                            );
                        }}
                      >
                        {r.origin === "edited" ? "↺" : "✕"}
                      </button>
                    )}
                  </>
                )}
              </div>
            ),
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={addRow}>
            + {t("pubs.addRow")}
          </button>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            className="btn primary"
            onClick={() => {
              let final = rows;
              if (edit >= 0) {
                final = rows.map((x, j): Row =>
                  j === edit ? { ...x, aliases: splitAliases(aliasText) } : x,
                );
              }
              onSave(final);
            }}
          >
            {t("common.save")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Pre-filled GitHub issue with the user's publisher additions. */
function suggestUrl(custom: Pub[]): string {
  const body =
    "Publisher additions (sent from Data&Files Magic):\n\n```\n" + serialize(custom) + "\n```\n";
  return (
    `${REPO_URL}/issues/new?labels=publishers&title=` +
    encodeURIComponent(`Publishers: ${custom.length} additions`) +
    "&body=" +
    encodeURIComponent(body)
  );
}
