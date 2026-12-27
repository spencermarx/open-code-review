import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { effectiveOverrides, isOcrPluginEnabled, OCR_PLUGIN_KEY } from "./claude-plugin";

let project: string;
let home: string;

function settings(root: string, file: string, enabled: boolean | undefined) {
  mkdirSync(join(root, ".claude"), { recursive: true });
  const enabledPlugins = enabled === undefined ? {} : { [OCR_PLUGIN_KEY]: enabled };
  writeFileSync(join(root, ".claude", file), JSON.stringify({ enabledPlugins }));
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "ocr-plugin-project-"));
  home = mkdtempSync(join(tmpdir(), "ocr-plugin-home-"));
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("isOcrPluginEnabled", () => {
  it("is false with no settings files", () => {
    expect(isOcrPluginEnabled(project, home)).toBe(false);
  });

  it("reads each of the three settings files", () => {
    settings(home, "settings.json", true);
    expect(isOcrPluginEnabled(project, home)).toBe(true);

    rmSync(join(home, ".claude"), { recursive: true });
    settings(project, "settings.json", true);
    expect(isOcrPluginEnabled(project, home)).toBe(true);

    rmSync(join(project, ".claude"), { recursive: true });
    settings(project, "settings.local.json", true);
    expect(isOcrPluginEnabled(project, home)).toBe(true);
  });

  it("lets local settings override project and user settings", () => {
    settings(home, "settings.json", true);
    settings(project, "settings.json", true);
    settings(project, "settings.local.json", false);
    expect(isOcrPluginEnabled(project, home)).toBe(false);
  });

  it("falls through a file that does not mention the plugin", () => {
    settings(project, "settings.json", undefined);
    settings(home, "settings.json", true);
    expect(isOcrPluginEnabled(project, home)).toBe(true);
  });

  it("ignores a malformed settings file", () => {
    mkdirSync(join(project, ".claude"), { recursive: true });
    writeFileSync(join(project, ".claude", "settings.json"), "{ not json");
    expect(isOcrPluginEnabled(project, home)).toBe(false);
  });
});

describe("effectiveOverrides", () => {
  const claude = [{ id: "claude", name: "Claude Code", configDir: ".claude" }] as const;
  const codex = [{ id: "codex", name: "Codex", configDir: ".codex" }] as const;

  it("turns Claude Code off for this run when the plugin is enabled, and names the file", () => {
    settings(home, "settings.json", true);

    const result = effectiveOverrides(project, {}, claude, home);

    expect(result.overrides).toEqual({ claude: { skills: false, commands: false } });
    expect(result.pluginSource).toBe("~/.claude/settings.json");
  });

  it("lets an explicit saved choice win over detection (turn the project install back on)", () => {
    settings(project, "settings.json", true);
    const saved = { claude: { skills: true, commands: true } };

    expect(effectiveOverrides(project, saved, claude, home)).toEqual({ overrides: saved });
  });

  it("does not detect when Claude Code is not selected", () => {
    settings(project, "settings.json", true);

    expect(effectiveOverrides(project, {}, codex, home)).toEqual({ overrides: {} });
  });
});
