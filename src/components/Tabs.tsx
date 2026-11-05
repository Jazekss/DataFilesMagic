import { useEffect, useRef } from "react";

export interface TabDef {
  id: string;
  label: string;
  count?: number;
  /** Overrides the rendered count text, e.g. "50 / 1,284". */
  countText?: string;
  disabled?: boolean;
  /** Search hits in this tab, shown in bold after the count: "1072 (65)". */
  hitCount?: number;
  /** Custom scope tabs get a subtle accent background. */
  custom?: boolean;
}

/**
 * Compact underline tabs. Active tab is indicated by an accent underline
 * only - never a button background - so its width stays identical to the
 * inactive state and the row does not jump. Overflowing tabs scroll
 * horizontally (mouse wheel mapped to horizontal scroll).
 */
export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: TabDef[];
  active: string;
  onChange: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Native wheel listener must be non-passive to allow preventDefault,
  // which keeps the page from scrolling vertically while hovering tabs.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
      el.scrollLeft += delta;
      e.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const next = e.key === "ArrowRight" ? i + 1 : i - 1;
    const target = tabs[next];
    if (target && !target.disabled) {
      onChange(target.id);
      (
        ref.current?.children[next] as HTMLElement | undefined
      )?.focus();
    }
    e.preventDefault();
  };

  return (
    <div className="tabs" role="tablist" ref={ref}>
      {tabs.map((tab, i) => (
        <button
          key={tab.id}
          role="tab"
          type="button"
          aria-selected={active === tab.id}
          tabIndex={active === tab.id ? 0 : -1}
          className={
            "tab" +
            (active === tab.id ? " active" : "") +
            (tab.custom ? " custom" : "")
          }
          disabled={tab.disabled}
          onClick={() => onChange(tab.id)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {tab.label}
          {(tab.countText ?? tab.count) != null && (
            <span className="tab-count">
              {tab.countText ?? tab.count}
              {tab.hitCount != null && (
                <>
                  {" ("}
                  <b className="tab-hits">{tab.hitCount}</b>
                  {")"}
                </>
              )}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
