import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { DataTable, type ColDef } from "../components/DataTable";
import { I18nProvider } from "../lib/i18n";

interface Row {
  id: string;
}
const cols: ColDef<Row>[] = [{ id: "name", title: "Name", width: 150, value: (r) => r.id }];

/**
 * Two rows with the same key made React leave a stale copy behind on every
 * scroll step of the virtualized table: the list grew endlessly.
 */
describe("DataTable with repeated row keys", () => {
  it("does not pile up rows while scrolling", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const h = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(260);
    const rows: Row[] = Array.from({ length: 200 }, (_, i) => ({ id: `row ${i}` }));
    rows.splice(20, 0, { id: "Counter-Strike 2" }, { id: "Steamworks" });
    rows.splice(24, 0, { id: "Counter-Strike 2" }, { id: "Steamworks" });
    const { container } = render(
      <I18nProvider lang="en">
        <DataTable tableId="dup" columns={cols} rows={rows} rowKey={(r) => r.id} />
      </I18nProvider>,
    );
    const wrap = container.querySelector("table")!.parentElement!;
    const count = () =>
      [...container.querySelectorAll("tbody td")].filter((c) => c.textContent === "Counter-Strike 2").length;
    let max = 0;
    for (let n = 0; n < 5; n++) {
      for (let top = 0; top <= 3000; top += 52) {
        fireEvent.scroll(wrap, { target: { scrollTop: top } });
        max = Math.max(max, count());
      }
    }
    expect(max).toBe(2);
    expect(count()).toBe(0);
    h.mockRestore();
    err.mockRestore();
  });
});
