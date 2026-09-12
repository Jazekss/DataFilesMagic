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
  if (it.separator) return <div className="ctx-sep" />;
  const hasChildren = !!it.children?.length;
  return (
    <div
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
        <div className="ctx-menu ctx-sub" role="menu">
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

  const style: React.CSSProperties = {
    left: Math.min(state.x, window.innerWidth - 240),
    top: Math.min(state.y, window.innerHeight - 320),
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
