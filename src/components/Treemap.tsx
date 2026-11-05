import { useEffect, useMemo, useRef, useState } from "react";
import { fmtBytes, type TreeNode } from "../lib/api";
import { useI18n } from "../lib/i18n";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Placed {
  r: Rect;
  d: TreeNode;
  depth: number;
  /** Dir block with a title strip; its children sit below it. */
  head: boolean;
  /** Top-level block this one lives in - children share its hue. */
  top: TreeNode;
}

/** Height of a folder's title strip (WizTree-style nesting). */
const HEAD = 14;
const MAX_DEPTH = 10;

/**
 * Squarified treemap layout (Bruls/Huizing/van Wijk). Items are scaled so
 * their total equals the container area, then packed in rows that stay
 * as close to square as possible.
 */
function squarify(
  input: { v: number; d: TreeNode }[],
  x0: number,
  y0: number,
  w: number,
  h: number,
): { r: Rect; d: TreeNode }[] {
  const total = input.reduce((s, i) => s + i.v, 0);
  if (total <= 0 || w <= 0 || h <= 0) return [];
  const k = (w * h) / total;
  const items = input
    .filter((i) => i.v > 0)
    .map((i) => ({ v: i.v * k, d: i.d }));
  const out: { r: Rect; d: TreeNode }[] = [];
  let x = x0;
  let y = y0;
  let W = w;
  let H = h;
  let row: { v: number; d: TreeNode }[] = [];

  const worst = (rw: { v: number }[], side: number) => {
    const sum = rw.reduce((s, i) => s + i.v, 0);
    if (sum <= 0 || side <= 0) return Infinity;
    let m = 0;
    for (const i of rw) {
      m = Math.max(
        m,
        Math.max(
          (side * side * i.v) / (sum * sum),
          (sum * sum) / (side * side * i.v),
        ),
      );
    }
    return m;
  };

  const flush = () => {
    const sum = row.reduce((s, i) => s + i.v, 0);
    if (W >= H) {
      const rw = sum / H;
      let ry = y;
      for (const i of row) {
        const rh = i.v / rw;
        out.push({ r: { x, y: ry, w: rw, h: rh }, d: i.d });
        ry += rh;
      }
      x += rw;
      W -= rw;
    } else {
      const rh = sum / W;
      let rx = x;
      for (const i of row) {
        const rw = i.v / rh;
        out.push({ r: { x: rx, y, w: rw, h: rh }, d: i.d });
        rx += rw;
      }
      y += rh;
      H -= rh;
    }
    row = [];
  };

  for (const it of items) {
    const side = Math.min(W, H);
    if (row.length > 0 && worst([...row, it], side) > worst(row, side)) {
      flush();
    }
    row.push(it);
  }
  flush();
  return out;
}

/**
 * Recursively lay out a node's children inside `rect`, WizTree-style:
 * a folder big enough gets a title strip (name + size) and its own
 * children packed below it; small folders and files are plain blocks.
 * Recursion stops once blocks get too small to see.
 */
function place(node: TreeNode, rect: Rect, depth: number, out: Placed[], top?: TreeNode) {
  const kids = node.children;
  if (!kids.length || rect.w < 6 || rect.h < 6 || depth >= MAX_DEPTH) return;
  const items = kids.map((d) => ({ v: d.size_bytes, d }));
  const rects = squarify(items, rect.x, rect.y, rect.w, rect.h);
  for (const { r, d } of rects) {
    if (r.w < 2 || r.h < 2) continue;
    const head = d.is_dir && d.children.length > 0 && r.w >= 40 && r.h >= HEAD + 12;
    const t0 = top ?? d;
    out.push({ r, d, depth, head, top: t0 });
    if (head) {
      place(d, { x: r.x + 2, y: r.y + HEAD, w: r.w - 4, h: r.h - HEAD - 2 }, depth + 1, out, t0);
    } else if (d.is_dir) {
      place(d, { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 }, depth + 1, out, t0);
    }
  }
}

/** Fixed colours for common file kinds (WizTree-like: colour = file type). */
const KIND_HUE: [RegExp, number, number][] = [
  [/^(exe|dll|sys|msi|ocx|drv|cpl|mui)$/, 28, 70], // programs: orange
  [/^(mp4|mkv|avi|mov|wmv|webm|m4v|ts|flv|mpg|mpeg|vob|m2ts)$/, 280, 55], // video: purple
  [/^(mp3|flac|wav|m4a|aac|ogg|opus|wma)$/, 320, 55], // audio: pink
  [/^(jpg|jpeg|png|gif|webp|heic|raw|cr2|cr3|nef|arw|dng|tif|tiff|psd|bmp)$/, 140, 50], // images: green
  [/^(zip|rar|7z|tar|gz|bz2|xz|zst|cab|iso|img|wim|esd)$/, 50, 70], // archives / images: yellow
  [/^(pak|vpk|pck|bundle|assets|ucas|utoc|arc|big|dat|bin|forge|bdt)$/, 200, 60], // game data: blue
  [/^(db|sqlite|ldb|mdb|ibd|edb|log|etl|evtx)$/, 0, 55], // databases / logs: red
  [/^(vhd|vhdx|vmdk|vdi|qcow2|avhdx)$/, 180, 55], // virtual disks: cyan
  [/^(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|epub)$/, 220, 45], // documents: indigo
];

function fileColor(name: string, depth: number): string {
  const i = name.lastIndexOf(".");
  const ext = i > 0 ? name.slice(i + 1).toLowerCase() : "";
  let hue = -1;
  let sat = 0;
  for (const [re, h, sa] of KIND_HUE) {
    if (re.test(ext)) {
      hue = h;
      sat = sa;
      break;
    }
  }
  if (hue < 0 && ext) {
    // Other extensions still get a stable colour of their own.
    let hsh = 0;
    for (let k = 0; k < ext.length; k++) hsh = (hsh * 31 + ext.charCodeAt(k)) | 0;
    hue = ((hsh % 360) + 360) % 360;
    sat = 35;
  }
  if (hue < 0) return `hsl(0 0% ${Math.max(18, 30 - depth)}%)`; // no extension: grey
  return `hsl(${hue} ${sat}% ${Math.max(26, 44 - depth * 1.5)}%)`;
}

/** Folders are dark grey frames (deeper = darker); files carry the colour. */
function blockColor(d: TreeNode, depth: number): string {
  if (!d.is_dir) return fileColor(d.name, depth);
  return `hsl(220 8% ${Math.max(9, 22 - depth * 2)}%)`;
}

export interface TreemapProps {
  /** Focused node - its children are laid out as nested blocks. */
  node: TreeNode | null;
  loading?: boolean;
  /** Click a dir block to drill into it. */
  onPick: (d: TreeNode) => void;
  /** Normalized path currently selected in the folder tree - its block
      gets a highlight outline. */
  selected?: string;
}

/**
 * WizTree-style nested block view: every descendant is a rectangle sized
 * proportionally to its bytes, packed inside its parent's rect.
 */
export function Treemap({ node, loading, onPick, selected }: TreemapProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<TreeNode | null>(null);
  const lastPick = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((es) => {
      const r = es[0].contentRect;
      setBox({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const placed = useMemo(() => {
    if (!node) return [];
    const out: Placed[] = [];
    place(
      node,
      { x: 1, y: 1, w: box.w - 2, h: box.h - 2 },
      0,
      out,
    );
    return out;
  }, [node, box]);

  return (
    <div ref={ref} className="treemap">
      {loading && (
        <div className="progress indeterminate">
          <div />
        </div>
      )}
      {!loading && (!node || node.children.length === 0) && (
        <div className="empty-state">{t("browse.empty")}</div>
      )}
      {placed.map(({ r, d, depth, head }) => {
        // Leaf blocks (files, small folders) get a label when it fits.
        const leafLabel = !head && r.w > 60 && r.h > 22;
        const isSel =
          !!selected &&
          !!d.path &&
          d.path.replace(/[\\/]+$/, "").toLowerCase() === selected;
        return (
          <div
            key={`${d.path}|${d.name}|${depth}`}
            className={
              "tm-block" + (d.is_dir ? " tm-dir" : "") + (isSel ? " sel" : "")
            }
            title={`${d.path || d.name}\n${fmtBytes(d.size_bytes)}`}
            style={{
              left: r.x,
              top: r.y,
              width: r.w,
              height: r.h,
              background: blockColor(d, depth),
              zIndex: depth,
            }}
            onClick={(e) => {
              e.stopPropagation();
              // A double-click would drill twice (the second click lands
              // on a block of the new view) - ignore clicks right after.
              const now = Date.now();
              if (now - lastPick.current < 400) return;
              if (d.is_dir && d.path) {
                lastPick.current = now;
                onPick(d);
              }
            }}
            onMouseEnter={() => setHover(d)}
            onMouseLeave={() => setHover((h) => (h === d ? null : h))}
          >
            {head && (
              <span className="tm-head-label">
                {d.name}
                {r.w > 110 && <span className="tm-size-inline"> · {fmtBytes(d.size_bytes)}</span>}
              </span>
            )}
            {leafLabel && (
              <span className="tm-label">
                {d.name}
                {r.h > 36 && <span className="tm-size">{fmtBytes(d.size_bytes)}</span>}
              </span>
            )}
          </div>
        );
      })}
      {hover && (
        <div className="tm-hover mono">
          {hover.name} · {fmtBytes(hover.size_bytes)}
        </div>
      )}
    </div>
  );
}
