import { beforeEach, describe, expect, it } from "vitest";
import { getColumnPrefs, resetColumnPrefs, setColumnPref } from "../lib/api";

describe("column prefs (localStorage fallback in demo mode)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("persists width and visibility", async () => {
    await setColumnPref({
      table_id: "t1",
      column_id: "path",
      width: 333,
      visible: true,
      order_index: 0,
    });
    await setColumnPref({
      table_id: "t1",
      column_id: "files",
      width: 80,
      visible: false,
      order_index: 4,
    });
    const prefs = await getColumnPrefs("t1");
    expect(prefs).toHaveLength(2);
    const path = prefs.find((p) => p.column_id === "path");
    expect(path?.width).toBe(333);
    const files = prefs.find((p) => p.column_id === "files");
    expect(files?.visible).toBe(false);
  });

  it("reset clears prefs", async () => {
    await setColumnPref({
      table_id: "t2",
      column_id: "name",
      width: 200,
      visible: true,
      order_index: 0,
    });
    await resetColumnPrefs("t2");
    expect(await getColumnPrefs("t2")).toHaveLength(0);
  });
});
