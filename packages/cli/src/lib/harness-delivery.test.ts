import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AIToolConfig, HarnessPackage, PackageStatus } from "./config";
import {
  defaultDelivery,
  deliveryNotices,
  PackagesArgError,
  parsePackagesArg,
  resolveDeliveries,
  toolsWithPackage,
} from "./harness-delivery";
import {
  mergeSettings,
  planRegistrations,
  registrationPresent,
  surfaceEnabled,
} from "./install-plan";

let project: string;
beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "ocr-delivery-"));
});
afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

const ENABLED: PackageStatus = { state: "enabled" };
const MISSING: PackageStatus = { state: "missing" };

/** A harness with a fake package, so the seam is tested without Claude Code. */
function harness(
  installed: boolean | PackageStatus,
): AIToolConfig & { package: HarnessPackage } {
  const status: PackageStatus =
    typeof installed === "boolean" ? (installed ? ENABLED : MISSING) : installed;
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
      status: () => status,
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

  it("keeps the file's indentation and byte-order mark", () => {
    expect(mergeSettings('{\n\t"a": 1\n}\n', add)).toBe(
      '{\n\t"a": 1,\n\t"enabledPlugins": {\n\t\t"ocr@aclarify": true\n\t}\n}\n',
    );
    expect(mergeSettings('\uFEFF{ "a": 1 }', add)?.startsWith('\uFEFF{\n  "a": 1,')).toBe(true);
  });

  it("refuses a file that is not a JSON object", () => {
    expect(mergeSettings("{ not json", add)).toBeUndefined();
    expect(mergeSettings("[]", add)).toBeUndefined();
    expect(mergeSettings('{ "enabledPlugins": [] }', add)).toBeUndefined();
    expect(mergeSettings('{ "enabledPlugins": null }', add)).toBeUndefined();
  });
});

describe("registrationPresent", () => {
  const add = { enabledPlugins: { "ocr@aclarify": true }, extra: { m: { x: 1 } } };

  it("is true only when every entry is there as OCR adds it", () => {
    expect(registrationPresent(mergeSettings(undefined, add), add)).toBe(true);
    expect(registrationPresent('{ "enabledPlugins": { "ocr@aclarify": true } }', add)).toBe(false);
    expect(
      registrationPresent('{ "enabledPlugins": { "ocr@aclarify": false }, "extra": { "m": { "x": 1 } } }', add),
    ).toBe(false);
    expect(registrationPresent(undefined, add)).toBe(false);
    expect(registrationPresent("{ not json", add)).toBe(false);
  });
});

describe("defaultDelivery", () => {
  it("prefers the saved choice, then this machine's package state", () => {
    // `init`'s delivery prompt passes this as its `default`.
    expect(defaultDelivery(harness(true), { codex: { delivery: "project" } }, ENABLED)).toBe("project");
    expect(defaultDelivery(harness(true), {}, ENABLED)).toBe("package");
    expect(defaultDelivery(harness(false), {}, MISSING)).toBe("project");
    expect(defaultDelivery(harness(false), {}, { state: "disabled", by: "x" })).toBe("project");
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
    expect(() => parsePackagesArg("cursor", [harness(false), plain])).toThrow(PackagesArgError);
    expect(() => parsePackagesArg("cursor", [harness(false), plain])).toThrow(
      /--packages: "cursor" is not a selected tool with an OCR package \(choose from: codex, or none\)/,
    );
    expect(parsePackagesArg(" Codex ", [harness(false)])).toEqual(["codex"]);
  });
});

describe("deliveryNotices", () => {
  it("warns with the install commands when the chosen package is missing here", () => {
    const { warnings, notes } = deliveryNotices(project, [harness(false)], {
      codex: { delivery: "package" },
    });
    expect(warnings).toEqual([
      "This project gets OCR for Codex from the test package (ocr@test), which OCR could not find on this machine. Install it with: codex install ocr",
    ]);
    expect(notes).toEqual([]);
  });

  it("notes how to switch when the package is installed but the team uses project files", () => {
    const { warnings, notes } = deliveryNotices(project, [harness(true)], {});
    expect(warnings).toEqual([]);
    expect(notes).toEqual([expect.stringContaining("`ocr init --packages codex`")]);
  });

  it("names the setting when the chosen package is installed but turned off", () => {
    const { warnings } = deliveryNotices(project, [harness({ state: "disabled", by: "X in y.json" })], {
      codex: { delivery: "package" },
    });
    expect(warnings).toEqual([
      "This project gets OCR for Codex from the test package (ocr@test), which is installed but turned off by X in y.json. Remove that setting to use it.",
    ]);
  });

  it("warns when the team switched back to project files but the registration is still there", () => {
    mkdirSync(join(project, ".codex"));
    writeFileSync(join(project, ".codex", "settings.json"), '{ "packages": { "ocr@test": true } }');
    const { warnings, notes } = deliveryNotices(project, [harness(true)], {
      codex: { delivery: "project" },
    });
    expect(warnings).toEqual([
      ".codex/settings.json still registers the test package (ocr@test), but this project uses project files for Codex, so teammates who have it get OCR twice. Remove OCR's packages entries there if unwanted.",
    ]);
    expect(notes).toEqual([]);
  });

  it("says nothing when the machine matches the team's choice", () => {
    expect(deliveryNotices(project, [harness(true)], { codex: { delivery: "package" } })).toEqual({
      warnings: [],
      notes: [],
    });
    expect(toolsWithPackage([plain])).toEqual([]);
  });
});
