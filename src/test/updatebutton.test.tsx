import { beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const calls: [string, unknown][] = [];
let installError = "";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args?: unknown) => {
    calls.push([cmd, args]);
    if (cmd === "update_install" && installError) throw installError;
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
const settings: Record<string, string> = {};
vi.mock("../lib/api", async (orig) => ({
  ...(await orig<typeof import("../lib/api")>()),
  isTauri: true,
  getPlatformInfo: async () => ({ app_version: "1.0.0-alpha.6" }),
  getSetting: async (k: string) => settings[k] ?? null,
  setSetting: async (k: string, v: string) => void (settings[k] = v),
}));

import { I18nProvider } from "../lib/i18n";
import { UpdateButton } from "../components/UpdateButton";

const rel = (v: string) => ({
  tag_name: `v${v}`,
  html_url: "https://page",
  prerelease: true,
  assets: [{ name: `DataFilesMagic_${v}_x64-setup.exe`, browser_download_url: `https://dl/${v}.exe`, digest: "sha256:aa", size: 9 }],
});
const click = (name: string) => act(async () => void fireEvent.click(screen.getByText(name)));

beforeEach(() => {
  vi.useFakeTimers();
});

it("offers the newest version, downloads it and restarts", async () => {
  let list = [rel("1.0.0-alpha.7")];
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => list }));
  render(
    <I18nProvider lang="en">
      <UpdateButton />
    </I18nProvider>,
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
  expect(screen.getByText("Version 1.0.0-alpha.7 is available")).toBeInTheDocument();
  expect(settings["update.notified"]).toBe("1.0.0-alpha.7");

  // One more release appears before the click: that one is installed.
  list = [rel("1.0.0-alpha.8"), rel("1.0.0-alpha.7")];
  await click("Download and install");
  await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
  expect(calls.find((c) => c[0] === "update_download")?.[1]).toEqual({
    url: "https://dl/1.0.0-alpha.8.exe",
    digest: "sha256:aa",
    size: 9,
  });
  expect(screen.getByText("Version 1.0.0-alpha.8 is ready")).toBeInTheDocument();

  installError = "busy";
  await click("Restart now");
  expect(screen.getByText(/Folders are being moved/)).toBeInTheDocument();

  await click("After closing");
  expect(calls[calls.length - 1]).toEqual(["update_on_close", { on: true }]);
  expect(screen.queryByRole("status")).toBeNull();
});
