import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Drop-in replacement for <select>: same <option>/<optgroup> children, but
 * the list is drawn by the page. WebView2 does not reliably paint the
 * native Windows dropdown popup (it shows only after the next click and
 * then closes at once), so the app never uses native selects.
 *
 * Keyboard: Enter/Space/Alt+Down open, Up/Down move, Home/End, Enter picks,
 * Esc closes, typing a letter jumps to the next item starting with it.
 */
interface Item {
  value: string;
  label: React.ReactNode;
  text: string;
  disabled?: boolean;
}
interface Group {
  label: string | null;
  items: Item[];
}

export interface SelectProps {
  value: string | number;
  onChange: (value: string) => void;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  disabled?: boolean;
  /** Extra class for the popup list (e.g. a wider list). */
  listClassName?: string;
  "aria-label"?: string;
}

function textOf(n: React.ReactNode): string {
  if (n == null || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOf).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(n)) return textOf(n.props.children);
  return "";
}

function parse(children: React.ReactNode): Group[] {
  const groups: Group[] = [];
  let loose: Group | null = null;
  const toItem = (el: React.ReactElement<{ value?: unknown; children?: React.ReactNode; disabled?: boolean }>): Item => ({
    value: String(el.props.value ?? textOf(el.props.children)),
    label: el.props.children,
    text: textOf(el.props.children),
    disabled: el.props.disabled,
  });
  React.Children.forEach(children, (c) => {
    if (!React.isValidElement(c)) return;
    if (c.type === "optgroup") {
      const g = c as React.ReactElement<{ label?: string; children?: React.ReactNode }>;
      const items: Item[] = [];
      React.Children.forEach(g.props.children, (o) => {
        if (React.isValidElement(o) && o.type === "option") items.push(toItem(o as React.ReactElement<{ value?: unknown; children?: React.ReactNode }>));
      });
      if (items.length) groups.push({ label: g.props.label ?? null, items });
      loose = null;
    } else if (c.type === "option") {
      if (!loose) {
        loose = { label: null, items: [] };
        groups.push(loose);
      }
      loose.items.push(toItem(c as React.ReactElement<{ value?: unknown; children?: React.ReactNode }>));
    } else if (c.type === React.Fragment) {
      // <>{list.map(...)}</> inside a select
      for (const g of parse((c as React.ReactElement<{ children?: React.ReactNode }>).props.children)) {
        if (g.label == null && loose) loose.items.push(...g.items);
        else groups.push(g);
      }
    }
  });
  return groups;
}

export function Select({
  value,
  onChange,
  children,
  className,
  style,
  title,
  disabled,
  listClassName,
  ...rest
}: SelectProps) {
  const groups = useMemo(() => parse(children), [children]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const cur = String(value);
  const selected = flat.find((i) => i.value === cur);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number; up: boolean } | null>(null);

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const up = below < 180 && above > below;
    setPos({ left: r.left, top: up ? r.top : r.bottom, width: r.width, maxH: Math.max(120, Math.min(360, up ? above : below)), up });
  }, []);

  const openList = () => {
    if (disabled) return;
    place();
    setHi(Math.max(0, flat.findIndex((i) => i.value === cur)));
    setOpen(true);
  };
  const close = (focus = true) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  };
  const pick = (i: Item) => {
    if (i.disabled) return;
    close();
    if (i.value !== cur) onChange(i.value);
  };

  // Close on outside press, window resize or scrolling anything but the list.
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btn.current?.contains(t) || list.current?.contains(t)) return;
      close(false);
    };
    const scroll = (e: Event) => {
      if (list.current && e.target instanceof Node && list.current.contains(e.target)) return;
      close(false);
    };
    const resize = () => close(false);
    window.addEventListener("mousedown", down, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", resize);
    window.addEventListener("blur", resize);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", resize);
      window.removeEventListener("blur", resize);
    };
  }, [open]);

  // Keep the highlighted item visible.
  useLayoutEffect(() => {
    if (!open || hi < 0) return;
    list.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, hi]);

  const move = (d: number) => {
    if (!flat.length) return;
    let i = hi;
    for (let n = 0; n < flat.length; n++) {
      i = (i + d + flat.length) % flat.length;
      if (!flat[i].disabled) break;
    }
    setHi(i);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const k = e.key;
    if (!open) {
      if (k === "Enter" || k === " " || k === "ArrowDown" || k === "ArrowUp" || (e.altKey && k === "ArrowDown")) {
        e.preventDefault();
        openList();
      }
      return;
    }
    if (k === "Escape" || k === "Tab") {
      if (k === "Escape") e.preventDefault();
      close(k === "Escape");
    } else if (k === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (k === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (k === "Home") {
      e.preventDefault();
      setHi(0);
    } else if (k === "End") {
      e.preventDefault();
      setHi(flat.length - 1);
    } else if (k === "Enter" || k === " ") {
      e.preventDefault();
      if (flat[hi]) pick(flat[hi]);
    } else if (k.length === 1 && /\S/.test(k)) {
      const lower = k.toLowerCase();
      for (let n = 1; n <= flat.length; n++) {
        const i = (hi + n) % flat.length;
        if (flat[i].text.trim().toLowerCase().startsWith(lower)) {
          setHi(i);
          break;
        }
      }
    }
  };

  let idx = -1;
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={"input dd-btn" + (className ? " " + className.replace(/\binput\b/, "").trim() : "") + (open ? " is-open" : "")}
        style={style}
        title={title}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={rest["aria-label"]}
        onMouseDown={(e) => {
          // Open on press like a native select; keep focus on the button.
          if (e.button !== 0) return;
          e.preventDefault();
          btn.current?.focus();
          if (open) close();
          else openList();
        }}
        onKeyDown={onKey}
      >
        <span className="dd-val">{selected ? selected.label : cur}</span>
        <svg className="dd-caret" viewBox="0 0 10 6" aria-hidden="true">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={list}
            className={"dd-list" + (listClassName ? " " + listClassName : "")}
            role="listbox"
            style={{
              left: pos.left,
              minWidth: pos.width,
              maxHeight: pos.maxH,
              ...(pos.up ? { bottom: window.innerHeight - pos.top + 2 } : { top: pos.top + 2 }),
            }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {groups.map((g, gi) => (
              <div key={gi} role="group">
                {g.label && <div className="dd-group">{g.label}</div>}
                {g.items.map((it) => {
                  idx += 1;
                  const i = idx;
                  return (
                    <div
                      key={it.value}
                      data-i={i}
                      role="option"
                      aria-selected={it.value === cur}
                      aria-disabled={it.disabled || undefined}
                      className={
                        "dd-item" +
                        (it.value === cur ? " is-current" : "") +
                        (i === hi ? " is-hi" : "") +
                        (it.disabled ? " is-disabled" : "")
                      }
                      onMouseEnter={() => setHi(i)}
                      onClick={() => pick(it)}
                    >
                      {it.label}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
