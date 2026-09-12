import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DataTable, type ColDef } from "../components/DataTable";
import { I18nProvider } from "../lib/i18n";
import { demoFolders } from "../lib/demo";
import type { FolderEntry } from "../types";
import { folderColumns, pathContextMenu } from "../lib/columns";

const cols: ColDef<FolderEntry>[] = [
  { id: "name", title: "Name", width: 150, value: (r) => r.name },
  { id: "path", title: "Path", width: 300, value: (r) => r.path },
];

function renderTable(contextMenu?: (r: FolderEntry) => { label: string }[]) {
  return render(
    <I18nProvider lang="en">
      <DataTable
        tableId="test.tbl"
        columns={cols}
        rows={demoFolders}
        rowKey={(r) => r.path}
        contextMenu={contextMenu}
      />
    </I18nProvider>,
  );
}

describe("DataTable", () => {
  it("renders headers and rows", () => {
    renderTable();
    expect(screen.getByText("Name")).toBeInTheDocument();
    expect(screen.getByText("Path")).toBeInTheDocument();
    expect(screen.getByText("GPUCache")).toBeInTheDocument();
  });

  it("shows full path in a hover tooltip (title attribute)", () => {
    renderTable();
    const cell = screen
      .getAllByRole("cell")
      .find((c) => c.textContent?.includes("GPUCache") && c.textContent.includes("\\"));
    expect(cell).toBeTruthy();
    expect(cell).toHaveAttribute(
      "title",
      "C:\\Users\\demo\\AppData\\Local\\Discord\\GPUCache",
    );
  });

  it("opens the columns menu and hides a column", async () => {
    renderTable();
    fireEvent.click(screen.getByText("Columns"));
    const menu = await screen.findByTestId("cols-menu");
    expect(menu).toBeInTheDocument();
    const checkbox = menu.querySelectorAll("input[type=checkbox]")[1];
    fireEvent.click(checkbox);
    // Header cell is gone; the label inside the Columns menu remains.
    expect(
      screen.queryByRole("columnheader", { name: "Path" }),
    ).not.toBeInTheDocument();
  });

  it("shows a right-click context menu", () => {
    render(
      <I18nProvider lang="en">
        <DataTable
          tableId="test.ctx"
          columns={cols}
          rows={demoFolders}
          rowKey={(r) => r.path}
          contextMenu={() => [
            { label: "Copy name" },
            { label: "Copy path" },
          ]}
        />
      </I18nProvider>,
    );
    const cell = screen.getByText("GPUCache");
    fireEvent.contextMenu(cell);
    expect(screen.getByText("Copy name")).toBeInTheDocument();
    expect(screen.getByText("Copy path")).toBeInTheDocument();
  });
});

describe("folder columns + context menu", () => {
  it("pathContextMenu offers copy/open/ignore items", () => {
    const t = (k: string) => k;
    const menu = pathContextMenu(t, folderColumns(t))(demoFolders[0]);
    const labels = menu.filter((m) => m.label).map((m) => m.label);
    expect(labels).toContain("ctx.copyName");
    expect(labels).toContain("ctx.copyPath");
    expect(labels).toContain("ctx.openFolder");
    expect(labels).toContain("ctx.markIgnored");
  });
});
