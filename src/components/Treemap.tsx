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

/** Hue from the top-level block (a folder and its contents read as one
    group); deeper levels and files get darker. */
function blockColor(d: TreeNode, depth: number, top: TreeNode): string {
  let hsh = 0;
  for (let i = 0; i < top.path.length; i++) {
    hsh = (hsh * 31 + top.path.charCodeAt(i)) | 0;
  }
  const hue = ((hsh % 360) + 360) % 360;
  const light = Math.max(12, 36 - depth * 3.5 - (d.is_dir ? 0 : 7));
  return `hsl(${hue} ${d.is_dir ? 48 : 32}% ${light}%)`;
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
      {placed.map(({ r, d, depth, head, top }) => {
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
              background: blockColor(d, depth, top),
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
