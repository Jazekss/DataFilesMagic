import React, { useEffect, useRef, useState } from "react";

export interface CtxItem {
  label?: string;
  disabled?: boolean;
  onClick?: () => void;
  separator?: boolean;
  /** Checkmark shown in front of the label (for toggle items). */
  checked?: boolean;
  /** Nested flyout shown on hover. */
  children?: CtxItem[];
}

export interface CtxState {
  x: number;
  y: number;
  items: CtxItem[];
}

function MenuItem({ it }: { it: CtxItem }) {
  const [subOpen, setSubOpen] = useState(false);
  const itemRef = useRef<HTMLDivElement>(null);
  if (it.separator) return <div className="ctx-sep" />;
  const hasChildren = !!it.children?.length;
  // Flip the submenu left when there is not enough room on the right.
  const subFlip = () => {
    const r = itemRef.current?.getBoundingClientRect();
    if (!r) return false;
    return r.right + 200 > window.innerWidth;
  };
  return (
    <div
      ref={itemRef}
      className={
        "ctx-item" +
        (it.disabled ? " disabled" : "") +
        (hasChildren ? " has-sub" : "")
      }
      role="menuitem"
      onMouseEnter={() => hasChildren && setSubOpen(true)}
      onMouseLeave={() => hasChildren && setSubOpen(false)}
      onClick={(e) => {
        if (it.disabled || hasChildren) {
          e.stopPropagation();
          return;
        }
        it.onClick?.();
      }}
    >
      <span className="ctx-check">{it.checked ? "✓" : ""}</span>
      <span className="ctx-label">{it.label}</span>
      {hasChildren && <span className="ctx-arrow">▸</span>}
      {hasChildren && subOpen && (
        <div
          className={"ctx-menu ctx-sub" + (subFlip() ? " ctx-sub-left" : "")}
          role="menu"
        >
          {it.children!.map((c, i) => (
            <MenuItem key={i} it={c} />
          ))}
        </div>
      )}
    </div>
  );
}

export function ContextMenu({
  state,
  onClose,
}: {
  state: CtxState | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  // After mount, measure the real menu and clamp it inside the viewport -
  // flips up/left when the menu would overflow the app window.
  useEffect(() => {
    setPos(null);
    if (!state) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Use actual clientX/clientY from state, then clamp to viewport
    const x = Math.max(4, Math.min(state.x, window.innerWidth - r.width - 4));
    const y = Math.max(4, Math.min(state.y, window.innerHeight - r.height - 4));
    setPos({ x, y });
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", esc);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("keydown", esc);
      window.removeEventListener("blur", onClose);
    };
  }, [state, onClose]);

  if (!state) return null;

  const style: React.CSSProperties = pos
    ? { left: pos.x, top: pos.y }
    : {
        left: state.x,
        top: state.y,
        visibility: "hidden",
      };

  return (
    <div className="ctx-menu" ref={ref} style={style} role="menu">
      {state.items.map((it, i) => (
        <ItemWrap key={i} it={it} onClose={onClose} />
      ))}
    </div>
  );
}

/** Wraps items so a click closes the whole menu. */
function ItemWrap({ it, onClose }: { it: CtxItem; onClose: () => void }) {
  const wrapped: CtxItem = {
    ...it,
    onClick: it.onClick
      ? () => {
          onClose();
          it.onClick?.();
        }
      : undefined,
    children: it.children?.map((c) => ({
      ...c,
      onClick: c.onClick
        ? () => {
            onClose();
            c.onClick?.();
          }
        : undefined,
    })),
  };
  return <MenuItem it={wrapped} />;
}
