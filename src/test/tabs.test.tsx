import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../lib/i18n";
import { ScopeProvider } from "../lib/scopeFilter";
import { Tabs } from "../components/Tabs";
import { TableShell } from "../components/TableShell";
import { Dashboard } from "../pages/Dashboard";
import { AppsGames } from "../pages/AppsGames";
import type { FolderEntry } from "../types";
import { folderColumns } from "../lib/columns";
import { demoFolders } from "../lib/demo";

const wrap = (node: React.ReactNode) =>
  render(
    <ScopeProvider>
      <I18nProvider lang="en">{node}</I18nProvider>
    </ScopeProvider>,
  );

describe("Tabs", () => {
  const tabs = [
    { id: "a", label: "Alpha", count: 2 },
    { id: "b", label: "Beta", count: 5 },
    { id: "c", label: "Gamma" },
  ];

  it("renders tabs with counts inside a tablist", () => {
    wrap(<Tabs tabs={tabs} active="a" onChange={() => {}} />);
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.getByRole("tab", { name: /Alpha/ })).toHaveTextContent("2");
  });

  it("active tab uses underline styling (aria-selected + class, same width)", () => {
    wrap(<Tabs tabs={tabs} active="b" onChange={() => {}} />);
    const active = screen.getByRole("tab", { name: /Beta/ });
    const inactive = screen.getByRole("tab", { name: /Alpha/ });
    expect(active).toHaveAttribute("aria-selected", "true");
    expect(active.className).toContain("active");
    expect(inactive).toHaveAttribute("aria-selected", "false");
    expect(inactive.className).not.toContain("active");
  });

  it("fires onChange when clicking a tab", () => {
    const onChange = vi.fn();
    wrap(<Tabs tabs={tabs} active="a" onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: /Gamma/ }));
    expect(onChange).toHaveBeenCalledWith("c");
  });
});

describe("TableShell with tabs", () => {
  it("renders tabs + DataTable together", () => {
    const t = (k: string) => k;
    wrap(
      <TableShell<FolderEntry>
        tableId="test.shell"
        title="Shell"
        tabs={[{ id: "one", label: "One" }]}
        activeTab="one"
        onTabChange={() => {}}
        columns={folderColumns(t)}
        rows={demoFolders}
        rowKey={(r) => r.path}
      />,
    );
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "table.name" }),
    ).toBeInTheDocument();
  });
});

describe("Page tabs", () => {
  it("Dashboard shows Largest folders / files / Protected tabs", async () => {
    wrap(<Dashboard navigate={() => {}} />);
    await waitFor(() => {
      expect(
        screen.getByRole("tab", { name: /Largest folders/ }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole("tab", { name: /Largest files/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Protected/ })).toBeInTheDocument();
  });

  it("Apps & Games shows all six tabs", async () => {
    wrap(<AppsGames />);
    await waitFor(() => {
      expect(
        screen.getByRole("tab", { name: /Installed apps/ }),
      ).toBeInTheDocument();
    });
    for (const name of [
      /Windows Apps/,
      /^Games/,
      /Portable games/,
      /Portable apps/,
      /Leftovers/,
    ]) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }
  });
});
