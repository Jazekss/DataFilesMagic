import React, { useEffect, useRef } from "react";

export interface CtxItem {
  label?: string;
  disabled?: boolean;
  onClick?: () => void;
  separator?: boolean;
}

export interface CtxState {
  x: number;
  y: number;
  items: CtxItem[];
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

  // Keep the menu inside the viewport.
  const style: React.CSSProperties = {
    left: Math.min(state.x, window.innerWidth - 220),
    top: Math.min(state.y, window.innerHeight - state.items.length * 30 - 12),
  };

  return (
    <div className="ctx-menu" ref={ref} style={style} role="menu">
      {state.items.map((it, i) =>
        it.separator ? (
          <div key={i} className="ctx-sep" />
        ) : (
          <div
            key={i}
            role="menuitem"
            className={"ctx-item" + (it.disabled ? " disabled" : "")}
            onClick={() => {
              if (it.disabled) return;
              onClose();
              it.onClick?.();
            }}
          >
            {it.label}
          </div>
        ),
      )}
    </div>
  );
}
