import { describe, expect, it } from "vitest";
import { friendlyAppName } from "../components/FolderActions";
import { fullRegistryKey, isPersonalFile } from "../lib/columns";
import { movedCategory } from "../components/MovedFolders";

describe("friendlyAppName", () => {
  it("cleans Store package ids and drops GUIDs", () => {
    expect(friendlyAppName("11990MediaHub.SVGExplorer", "store")).toBe("SVG Explorer");
    expect(friendlyAppName("5319275A.WhatsAppDesktop")).toBe("Whats App Desktop");
    expect(friendlyAppName("1527c705-839a-4832-9118-54d4bd6a0c89", "store")).toBeNull();
  });
  it("keeps normal names", () => {
    expect(friendlyAppName("Node.js", "desktop")).toBe("Node.js");
    expect(friendlyAppName("7-Zip 26.03 (x64)")).toBe("7-Zip 26.03 (x64)");
  });
});

describe("isPersonalFile", () => {
  it("marks media outside program folders as personal", () => {
    expect(isPersonalFile({ name: "Shrek.mkv", path: "D:\\Multfilmas\\Shrek.mkv", risk: "yellow" })).toBe(true);
    expect(isPersonalFile({ name: "x.pdf", path: "C:\\Users\\a\\Documents\\x.pdf" })).toBe(true);
  });
  it("keeps program, game and system files out", () => {
    expect(isPersonalFile({ name: "intro.mp4", path: "C:\\Program Files (x86)\\Game\\intro.mp4" })).toBe(false);
    expect(isPersonalFile({ name: "a.mkv", path: "C:\\Users\\a\\AppData\\Local\\X\\a.mkv" })).toBe(false);
    expect(isPersonalFile({ name: "m.mp4", path: "D:\\SteamLibrary\\steamapps\\common\\G\\m.mp4" })).toBe(false);
    expect(isPersonalFile({ name: "pagefile.sys", path: "C:\\pagefile.sys" })).toBe(false);
  });
});

describe("registry + moved helpers", () => {
  it("expands hive names", () => {
    expect(fullRegistryKey("HKLM\\SOFTWARE\\X")).toBe("HKEY_LOCAL_MACHINE\\SOFTWARE\\X");
    expect(fullRegistryKey("HKCU\\Software\\Y")).toBe("HKEY_CURRENT_USER\\Software\\Y");
  });
  it("groups moved folders by area", () => {
    expect(movedCategory("C:\\Users\\color\\AppData\\Local\\Void").key).toBe("AppData\\Local");
    expect(movedCategory("C:\\Users\\color\\Documents\\Games").key).toBe("Documents");
    expect(movedCategory("C:\\ProgramData\\Foo").key).toBe("ProgramData");
  });
});
