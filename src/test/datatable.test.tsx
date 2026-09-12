import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DataTable, type ColDef } from "../components/DataTable";
import { I18nProvider } from "../lib/i18n";
import { demoFolders } from "../lib/demo";
import type { FolderEntry } from "../types";
import { folderColumns, pathContextMenu } from "../lib/columns";

const cols: ColDef<FolderEntry>[] = [
  { id: "name", title: "Name", width: 150, required: true, value: (r) => r.name },
  { id: "path", title: "Path", width: 300, value: (r) => r.path },
];

function renderTable(
  overrides: Partial<Parameters<typeof DataTable<FolderEntry>>[0]> = {},
) {
  return render(
    <I18nProvider lang="en">
      <DataTable
        tableId="test.tbl"
        columns={cols}
        rows={demoFolders}
        rowKey={(r) => r.path}
        {...overrides}
      />
    </I18nProvider>,
  );
}

describe("DataTable", () => {
  it("renders headers and rows", () => {
    renderTable();
    expect(
      screen.getByRole("columnheader", { name: "Name" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Path" }),
    ).toBeInTheDocument();
    expect(screen.getByText("GPUCache")).toBeInTheDocument();
  });

  it("shows full path in a hover tooltip (title attribute)", () => {
    renderTable();
    const cell = screen
      .getAllByRole("cell")
      .find(
        (c) => c.textContent?.includes("GPUCache") && c.textContent.includes("\\"),
      );
    expect(cell).toBeTruthy();
    expect(cell).toHaveAttribute(
      "title",
      "C:\\Users\\demo\\AppData\\Local\\Discord\\GPUCache",
    );
  });

  it("header right-click shows column management menu", () => {
    renderTable();
    fireEvent.contextMenu(
      screen.getByRole("columnheader", { name: "Path" }),
    );
    expect(screen.getByText('Hide "Path"')).toBeInTheDocument();
    expect(screen.getByText("Show columns")).toBeInTheDocument();
    expect(screen.getByText("Reset column width")).toBeInTheDocument();
    expect(screen.getByText("Reset this table layout")).toBeInTheDocument();
  });

  it("hides a non-required column from the header menu", () => {
    renderTable();
    fireEvent.contextMenu(
      screen.getByRole("columnheader", { name: "Path" }),
    );
    fireEvent.click(screen.getByText('Hide "Path"'));
    expect(
      screen.queryByRole("columnheader", { name: "Path" }),
    ).not.toBeInTheDocument();
  });

  it("required column asks for confirmation before hiding", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderTable();
    fireEvent.contextMenu(
      screen.getByRole("columnheader", { name: "Name" }),
    );
    fireEvent.click(screen.getByText('Hide "Name"'));
    expect(confirm).toHaveBeenCalled();
    // declined -> column stays
    expect(
      screen.getByRole("columnheader", { name: "Name" }),
    ).toBeInTheDocument();
    confirm.mockRestore();
  });

  it("shows a right-click context menu on a row", () => {
    renderTable({
      contextMenu: () => [{ label: "Copy name" }, { label: "Copy path" }],
    });
    fireEvent.contextMenu(screen.getByText("GPUCache"));
    expect(screen.getByText("Copy name")).toBeInTheDocument();
    expect(screen.getByText("Copy path")).toBeInTheDocument();
  });

  it("path-cell right-click leads with copy-path style actions", () => {
    const t = (k: string) => k;
    const fCols = folderColumns(t);
    const menu = pathContextMenu(t, fCols)(demoFolders[0], "path");
    const labels = menu.filter((m) => m.label).map((m) => m.label);
    expect(labels).toContain("ctx.copyPath");
    expect(labels).toContain("ctx.copyParent");
    expect(labels).toContain("ctx.openFolder");
    expect(labels).toContain("ctx.markIgnored");
  });

  it("renders empty state text", () => {
    renderTable({ rows: [], emptyText: "No scan results yet." });
    expect(screen.getByText("No scan results yet.")).toBeInTheDocument();
  });

  it("marks missing paths as stale", () => {
    const stale: FolderEntry = {
      ...demoFolders[0],
      name: "GoneFolder",
      exists: false,
    };
    render(
      <I18nProvider lang="en">
        <DataTable
          tableId="test.stale"
          columns={folderColumns((k) => k)}
          rows={[stale]}
          rowKey={(r) => r.path}
        />
      </I18nProvider>,
    );
    expect(screen.getByText(/GoneFolder/)).toHaveClass("stale");
  });
});
