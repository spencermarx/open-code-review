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
const ENV = ["CLAUDE_CODE_PLUGIN_CACHE_DIR", "CLAUDE_CONFIG_DIR"] as const;
const savedEnv: Partial<Record<(typeof ENV)[number], string>> = {};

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
  for (const name of ENV) {
    savedEnv[name] = process.env[name];
    delete process.env[name];
  }
});

afterEach(() => {
  for (const name of ENV) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  rmSync(project, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("pluginEnabledState", () => {
  it("is undefined with no settings files", () => {
    expect(pluginEnabledState(project, home)).toBeUndefined();
  });

  it("reads each of the three settings files", () => {
    settings(home, "settings.json", true);
    expect(pluginEnabledState(project, home)).toEqual({
      enabled: true,
      file: "your user settings.json",
    });

    rmSync(join(home, ".claude"), { recursive: true });
    settings(project, "settings.json", true);
    expect(pluginEnabledState(project, home)).toEqual({ enabled: true, file: ".claude/settings.json" });

    rmSync(join(project, ".claude"), { recursive: true });
    settings(project, "settings.local.json", true);
    expect(pluginEnabledState(project, home)?.file).toBe(".claude/settings.local.json");
  });

  it("lets local settings override project and user settings", () => {
    settings(home, "settings.json", true);
    settings(project, "settings.json", true);
    settings(project, "settings.local.json", false);
    expect(pluginEnabledState(project, home)?.enabled).toBe(false);
  });

  it("reads user settings from CLAUDE_CONFIG_DIR when set", () => {
    const dir = join(home, "config");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ enabledPlugins: { [OCR_PLUGIN_KEY]: true } }));
    process.env.CLAUDE_CONFIG_DIR = dir;
    expect(pluginEnabledState(project, home)?.enabled).toBe(true);
  });

  it("falls through a file that does not mention the plugin", () => {
    settings(project, "settings.json", undefined);
    settings(home, "settings.json", true);
    expect(pluginEnabledState(project, home)?.enabled).toBe(true);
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

    const dotted = join(project, "..sub");
    mkdirSync(dotted, { recursive: true });
    installRecord([{ scope: "project", projectPath: project }]);
    expect(isPluginInstalledFor(dotted, home)).toBe(true);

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
    expect(isPluginInstalledFor(project, home)).toBe(true);
  });
});

describe("claudeCodePlugin", () => {
  it("provides Claude Code's skills and commands", () => {
    expect(claudeCodePlugin.provides).toEqual(["skills", "commands"]);
  });

  it("tells missing, enabled and turned-off apart, naming the setting that turns it off", () => {
    expect(claudeCodePlugin.status(project, home)).toEqual({ state: "missing" });
    installRecord([{ scope: "user" }]);
    expect(claudeCodePlugin.status(project, home)).toEqual({ state: "enabled" });
    settings(project, "settings.local.json", false);
    expect(claudeCodePlugin.status(project, home)).toEqual({
      state: "disabled",
      by: '"ocr@aclarify": false in .claude/settings.local.json',
    });
  });
});
