import { describe, expect, it } from "vitest";
import type { AIToolConfig, HarnessPackage } from "./config";
import {
  defaultDelivery,
  deliveryNotices,
  parsePackagesArg,
  resolveDeliveries,
  toolsWithPackage,
} from "./harness-delivery";
import { mergeSettings, planRegistrations, surfaceEnabled } from "./install-plan";

/** A harness with a fake package, so the seam is tested without Claude Code. */
function harness(installed: boolean): AIToolConfig & { package: HarnessPackage } {
  return {
    id: "codex",
    name: "Codex",
    configDir: ".codex",
    commands: { dir: ".codex/commands", strategy: "subdirectory" },
    skillsDirs: [".agents/skills"],
    package: {
      id: "ocr@test",
      name: "the test package",
      provides: ["commands"],
      registration: { path: ".codex/settings.json", add: { packages: { "ocr@test": true } } },
      installCommands: ["codex install ocr"],
      isInstalled: () => installed,
    },
  };
}
const plain: AIToolConfig = { id: "cursor", name: "Cursor", configDir: ".cursor" };

describe("surfaceEnabled", () => {
  it("turns off only the surfaces the chosen package provides", () => {
    const tool = harness(false);
    const pkg = { codex: { delivery: "package" as const } };
    expect(surfaceEnabled(pkg, tool, "commands")).toBe(false);
    expect(surfaceEnabled(pkg, tool, "skills")).toBe(true);
    expect(surfaceEnabled({ codex: { delivery: "project" } }, tool, "commands")).toBe(true);
    expect(surfaceEnabled({}, tool, "commands")).toBe(true);
  });

  it("ignores a package delivery saved for a tool without a package", () => {
    expect(surfaceEnabled({ cursor: { delivery: "package" } }, plain, "commands")).toBe(true);
  });
});

describe("planRegistrations", () => {
  it("plans the adapter's registration only under package delivery", () => {
    const tool = harness(false);
    expect(planRegistrations([tool], {})).toEqual([]);
    expect(planRegistrations([tool], { codex: { delivery: "package" } })).toEqual([
      {
        path: ".codex/settings.json",
        surface: "package-registration",
        add: { packages: { "ocr@test": true } },
        providedFor: ["codex"],
      },
    ]);
  });
});

describe("mergeSettings", () => {
  const add = { enabledPlugins: { "ocr@aclarify": true } };

  it("creates the file when missing", () => {
    expect(mergeSettings(undefined, add)).toBe(
      '{\n  "enabledPlugins": {\n    "ocr@aclarify": true\n  }\n}\n',
    );
  });

  it("adds missing keys and keeps everything else", () => {
    const merged = mergeSettings('{"model":"x","enabledPlugins":{"other@m":true}}', add);
    expect(JSON.parse(merged ?? "")).toEqual({
      model: "x",
      enabledPlugins: { "other@m": true, "ocr@aclarify": true },
    });
  });

  it("never changes a value that is already set, and returns the file as is", () => {
    const existing = '{ "enabledPlugins": { "ocr@aclarify": false } }';
    expect(mergeSettings(existing, add)).toBe(existing);
  });

  it("keeps CRLF line endings", () => {
    expect(mergeSettings('{\r\n  "a": 1\r\n}\r\n', add)).toContain('"a": 1,\r\n');
  });

  it("refuses a file that is not a JSON object", () => {
    expect(mergeSettings("{ not json", add)).toBeUndefined();
    expect(mergeSettings("[]", add)).toBeUndefined();
    expect(mergeSettings('{ "enabledPlugins": [] }', add)).toBeUndefined();
  });
});

describe("defaultDelivery", () => {
  it("prefers the saved choice, then this machine's package state", () => {
    expect(defaultDelivery("/p", harness(true), { codex: { delivery: "project" } })).toBe("project");
    expect(defaultDelivery("/p", harness(true), {})).toBe("package");
    expect(defaultDelivery("/p", harness(false), {})).toBe("project");
  });
});

describe("resolveDeliveries", () => {
  it("keeps the saved choice and defaults a new harness to project files", () => {
    expect(resolveDeliveries([harness(true), plain], { codex: { delivery: "package" } })).toEqual({
      codex: { delivery: "package" },
    });
    expect(resolveDeliveries([harness(true)], {})).toEqual({ codex: { delivery: "project" } });
  });

  it("lets --packages decide for every selected harness with a package", () => {
    expect(resolveDeliveries([harness(false)], {}, "codex")).toEqual({
      codex: { delivery: "package" },
    });
    expect(resolveDeliveries([harness(false)], { codex: { delivery: "package" } }, "none")).toEqual({
      codex: { delivery: "project" },
    });
  });
});

describe("parsePackagesArg", () => {
  it("rejects a tool that is not selected or has no package", () => {
    expect(() => parsePackagesArg("cursor", [harness(false), plain])).toThrow(
      /--packages: "cursor" is not a selected tool with an OCR package \(choose from: codex, or none\)/,
    );
    expect(parsePackagesArg(" Codex ", [harness(false)])).toEqual(["codex"]);
  });
});

describe("deliveryNotices", () => {
  it("warns with the install commands when the chosen package is missing here", () => {
    const { warnings, notes } = deliveryNotices("/p", [harness(false)], {
      codex: { delivery: "package" },
    });
    expect(warnings).toEqual([
      "This project gets OCR for Codex from the test package (ocr@test), which OCR could not find on this machine. Install it with: codex install ocr",
    ]);
    expect(notes).toEqual([]);
  });

  it("notes how to switch when the package is installed but the team uses project files", () => {
    const { warnings, notes } = deliveryNotices("/p", [harness(true)], {});
    expect(warnings).toEqual([]);
    expect(notes).toEqual([expect.stringContaining("`ocr init --packages codex`")]);
  });

  it("says nothing when the machine matches the team's choice", () => {
    expect(deliveryNotices("/p", [harness(true)], { codex: { delivery: "package" } })).toEqual({
      warnings: [],
      notes: [],
    });
    expect(toolsWithPackage([plain])).toEqual([]);
  });
});
