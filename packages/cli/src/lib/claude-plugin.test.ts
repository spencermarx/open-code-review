import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  claudeCodePlugin,
  isPluginInstalledFor,
  OCR_PLUGIN_KEY,
  pluginEnabledState,
} from "./claude-plugin";

let project: string;
let home: string;

function settings(root: string, file: string, enabled: boolean | undefined) {
  mkdirSync(join(root, ".claude"), { recursive: true });
  const enabledPlugins = enabled === undefined ? {} : { [OCR_PLUGIN_KEY]: enabled };
  writeFileSync(join(root, ".claude", file), JSON.stringify({ enabledPlugins }));
}

function installRecord(installs: unknown) {
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
  writeFileSync(
    join(home, ".claude", "plugins", "installed_plugins.json"),
    JSON.stringify({ version: 2, plugins: { [OCR_PLUGIN_KEY]: installs } }),
  );
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "ocr-plugin-project-"));
  home = mkdtempSync(join(tmpdir(), "ocr-plugin-home-"));
  delete process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("pluginEnabledState", () => {
  it("is undefined with no settings files", () => {
    expect(pluginEnabledState(project, home)).toBeUndefined();
  });

  it("reads each of the three settings files", () => {
    settings(home, "settings.json", true);
    expect(pluginEnabledState(project, home)).toBe(true);

    rmSync(join(home, ".claude"), { recursive: true });
    settings(project, "settings.json", true);
    expect(pluginEnabledState(project, home)).toBe(true);

    rmSync(join(project, ".claude"), { recursive: true });
    settings(project, "settings.local.json", true);
    expect(pluginEnabledState(project, home)).toBe(true);
  });

  it("lets local settings override project and user settings", () => {
    settings(home, "settings.json", true);
    settings(project, "settings.json", true);
    settings(project, "settings.local.json", false);
    expect(pluginEnabledState(project, home)).toBe(false);
  });

  it("falls through a file that does not mention the plugin", () => {
    settings(project, "settings.json", undefined);
    settings(home, "settings.json", true);
    expect(pluginEnabledState(project, home)).toBe(true);
  });

  it("ignores a malformed settings file", () => {
    mkdirSync(join(project, ".claude"), { recursive: true });
    writeFileSync(join(project, ".claude", "settings.json"), "{ not json");
    expect(pluginEnabledState(project, home)).toBeUndefined();
  });
});

describe("isPluginInstalledFor", () => {
  it("is false without an install record", () => {
    expect(isPluginInstalledFor(project, home)).toBe(false);
  });

  it("accepts a user install", () => {
    installRecord([{ scope: "user", installPath: "/x" }]);
    expect(isPluginInstalledFor(project, home)).toBe(true);
  });

  it("accepts a project install for this directory or an ancestor only", () => {
    installRecord([{ scope: "project", projectPath: project }]);
    expect(isPluginInstalledFor(project, home)).toBe(true);
    const sub = join(project, "packages", "app");
    mkdirSync(sub, { recursive: true });
    expect(isPluginInstalledFor(sub, home)).toBe(true);

    installRecord([{ scope: "project", projectPath: join(project, "other") }]);
    expect(isPluginInstalledFor(project, home)).toBe(false);
  });

  it("ignores a malformed record", () => {
    installRecord("not an array");
    expect(isPluginInstalledFor(project, home)).toBe(false);
  });

  it("reads the record from CLAUDE_CODE_PLUGIN_CACHE_DIR when set", () => {
    const root = join(home, "elsewhere");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "installed_plugins.json"),
      JSON.stringify({ plugins: { [OCR_PLUGIN_KEY]: [{ scope: "user" }] } }),
    );
    process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR = root;
    try {
      expect(isPluginInstalledFor(project, home)).toBe(true);
    } finally {
      delete process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
    }
  });
});

describe("claudeCodePlugin", () => {
  it("provides Claude Code's skills and commands", () => {
    expect(claudeCodePlugin.provides).toEqual(["skills", "commands"]);
  });

  it("is installed only when recorded and not turned off in settings", () => {
    expect(claudeCodePlugin.isInstalled(project, home)).toBe(false);
    installRecord([{ scope: "user" }]);
    expect(claudeCodePlugin.isInstalled(project, home)).toBe(true);
    settings(project, "settings.local.json", false);
    expect(claudeCodePlugin.isInstalled(project, home)).toBe(false);
  });
});
