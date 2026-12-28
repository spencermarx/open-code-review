/**
 * CLI smoke tests.
 *
 * These spawn the built OCR binary as a real subprocess — no mocks,
 * no imports. Each test verifies observable behavior: exit codes,
 * stdout content, and filesystem side effects.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, afterAll } from "vitest";
import { spawnCli } from "./helpers/spawn-cli.js";
import {
  createTempProject,
  createInitializedProject,
  type TempProject,
} from "./helpers/temp-project.js";

const cleanups: (() => void)[] = [];
afterAll(() => cleanups.forEach((fn) => fn()));

function tracked<T extends TempProject>(project: T): T {
  cleanups.push(project.cleanup);
  return project;
}

describe("CLI smoke tests", () => {
  describe("ocr --version", () => {
    it("exits 0 and outputs a semver version", async () => {
      const result = await spawnCli(["--version"]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim()).toMatch(/\d+\.\d+\.\d+/);
    });
  });

  describe("ocr --help", () => {
    it("exits 0 and lists available commands", async () => {
      const result = await spawnCli(["--help"]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("init");
      expect(result.stdout).toContain("dashboard");
      expect(result.stdout).toContain("doctor");
    });
  });

  describe("ocr doctor — storage engine", () => {
    it("loads node:sqlite and does NOT leak the experimental warning to stderr", async () => {
      // `doctor` probes the engine, which loads node:sqlite. The runtime guard
      // must suppress its one-line ExperimentalWarning so the engine load is
      // honest + clean (the machine-readable stdout contract stays untouched).
      const result = await spawnCli(["doctor"]);

      expect(result.stdout).toContain("node:sqlite");
      expect(result.stdout).not.toContain("failed");
      expect(result.stderr).not.toMatch(/experimental/i);
    });

    it("--engine-only --probe-write exits 0 from a non-OCR dir (the install-gate condition)", async () => {
      // The release install gate runs from a bare consumer dir (no .ocr/, no AI
      // CLI). A full `doctor` exits 1 on those expected gaps; --engine-only
      // checks only the engine + write probe and exits on THAT — so the gate's
      // assertions are reachable under `set -o pipefail`.
      const bare = tracked(createTempProject()); // git repo, NOT `ocr init`'d
      const result = await spawnCli(["doctor", "--engine-only", "--probe-write"], {
        cwd: bare.dir,
      });

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("node:sqlite");
      expect(result.stdout).toContain("write probe");
      expect(result.stdout).not.toContain("OCR Installation");
    });
  });

  describe("ocr init", () => {
    it("creates .ocr/ directory structure in a git repo", async () => {
      const project = tracked(createTempProject());

      const result = await spawnCli(["init", "--tools", "cursor"], {
        cwd: project.dir,
      });

      expect(result.exitCode).toBe(0);
      expect(existsSync(resolve(project.dir, ".ocr"))).toBe(true);
      expect(existsSync(resolve(project.dir, ".ocr", "skills"))).toBe(true);
    });
  });

  describe("skill pointers", () => {
    const pointerIn = (dir: string, skillsDir: string) =>
      resolve(dir, skillsDir, "ocr", "SKILL.md");
    // `init` and `update` read ~/.claude for the OCR plugin; isolate it from
    // the machine running the tests.
    const home = tracked(createTempProject()).dir;
    const run = (args: string[], project: TempProject) =>
      spawnCli(args, {
        cwd: project.dir,
        env: { HOME: home, USERPROFILE: home, CLAUDE_CODE_PLUGIN_CACHE_DIR: "", CLAUDE_CONFIG_DIR: "" },
      });

    it("ocr init --tools codex,claude writes each tool's pointer and keeps commands", async () => {
      const project = tracked(createTempProject());

      const result = await run(["init", "--tools", "codex,claude"], project);

      expect(result.exitCode).toBe(0);
      expect(readFileSync(pointerIn(project.dir, ".agents/skills"), "utf-8")).toContain(
        "`.ocr/skills/SKILL.md` in the project root",
      );
      expect(existsSync(pointerIn(project.dir, ".claude/skills"))).toBe(true);
      expect(existsSync(resolve(project.dir, ".codex", "commands", "ocr", "review.md"))).toBe(true);
      expect(result.stdout.split("Next steps:")[1] ?? "").toContain("/ocr:review");
    });

    it("ocr init --tools agents writes the pointer and no command references", async () => {
      const project = tracked(createTempProject());

      const result = await run(["init", "--tools", "agents"], project);

      expect(result.exitCode).toBe(0);
      expect(existsSync(pointerIn(project.dir, ".agents/skills"))).toBe(true);
      expect(existsSync(resolve(project.dir, ".agents", "commands"))).toBe(false);
      const nextSteps = result.stdout.split("Next steps:")[1] ?? "";
      expect(nextSteps).toContain("review my changes");
      expect(nextSteps).not.toContain("/ocr:review");
    });

    it("ocr update adds the pointer to an install that predates it", async () => {
      const project = tracked(createTempProject());
      await run(["init", "--tools", "claude"], project);
      const pointer = pointerIn(project.dir, ".claude/skills");
      const fresh = readFileSync(pointer, "utf-8");
      // Simulate an install made before pointers existed.
      rmSync(pointer);

      const dryRun = await run(["update", "--dry-run"], project);
      const result = await run(["update"], project);

      expect(dryRun.stdout.split("Preserved (not modified):")[0] ?? "").toContain(
        ".claude/skills/ocr/SKILL.md (skill pointer)",
      );
      expect(result.exitCode).toBe(0);
      expect(readFileSync(pointer, "utf-8")).toBe(fresh);
    });

    it("ocr update --dry-run flags a SKILL.md OCR did not write, and update leaves it", async () => {
      const project = tracked(createTempProject());
      await run(["init", "--tools", "codex"], project);
      const pointer = pointerIn(project.dir, ".agents/skills");
      writeFileSync(pointer, "---\nname: ocr\n---\nmine\n");

      const dryRun = await run(["update", "--dry-run"], project);
      const result = await run(["update"], project);

      expect(dryRun.stdout).toContain(
        ".agents/skills/ocr/SKILL.md (not written by OCR — will be left untouched)",
      );
      expect(result.exitCode).toBe(0);
      expect(readFileSync(pointer, "utf-8")).toBe("---\nname: ocr\n---\nmine\n");
      expect(result.stdout).toContain("Commands and skills updated");
      expect(result.stdout).toContain("Codex");
      expect(result.stderr).toContain(
        ".agents/skills/ocr/SKILL.md exists and was not written by OCR",
      );
      expect(result.stderr).not.toContain("Some updates failed");
    });

    it("ocr init keeps a tool whose skills directory cannot be written", async () => {
      const project = tracked(createTempProject());
      mkdirSync(resolve(project.dir, ".agents"));
      writeFileSync(resolve(project.dir, ".agents", "skills"), "not a directory");

      const result = await run(["init", "--tools", "codex"], project);

      expect(result.exitCode).toBe(0);
      expect(result.stderr).not.toContain("Some installations failed");
      expect(result.stderr).toContain(".agents/skills/ocr/SKILL.md");
      const saved = JSON.parse(
        readFileSync(resolve(project.dir, ".ocr", "cli-config.json"), "utf-8"),
      ) as { configuredTools?: string[] };
      expect(saved.configuredTools).toContain("codex");
    });

    it("ocr init --tools claude,cursor writes one pointer both tools read", async () => {
      const project = tracked(createTempProject());

      const result = await run(["init", "--tools", "claude,cursor"], project);

      expect(result.exitCode).toBe(0);
      expect(existsSync(pointerIn(project.dir, ".claude/skills"))).toBe(true);
      expect(existsSync(resolve(project.dir, ".agents"))).toBe(false);
    });

    const configOf = (project: TempProject) =>
      JSON.parse(readFileSync(resolve(project.dir, ".ocr", "cli-config.json"), "utf-8")) as {
        harnesses?: Record<string, { delivery: string }>;
      };
    const installPluginForUser = () => {
      mkdirSync(resolve(home, ".claude", "plugins"), { recursive: true });
      writeFileSync(
        resolve(home, ".claude", "plugins", "installed_plugins.json"),
        JSON.stringify({ plugins: { "ocr@aclarify": [{ scope: "user" }] } }),
      );
    };
    const uninstallPlugin = () => rmSync(resolve(home, ".claude"), { recursive: true, force: true });

    it("ocr init --packages claude saves the team's choice and registers the plugin", async () => {
      const project = tracked(createTempProject());
      mkdirSync(resolve(project.dir, ".claude"));
      writeFileSync(
        resolve(project.dir, ".claude", "settings.json"),
        JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }),
      );

      const result = await run(["init", "--tools", "claude", "--packages", "claude"], project);

      expect(result.exitCode).toBe(0);
      expect(configOf(project).harnesses).toEqual({ claude: { delivery: "package" } });
      expect(result.stdout).toContain(".claude/settings.json (package registered)");
      expect(existsSync(resolve(project.dir, ".claude", "commands"))).toBe(false);
      expect(existsSync(resolve(project.dir, ".claude", "skills"))).toBe(false);
      const settings = JSON.parse(
        readFileSync(resolve(project.dir, ".claude", "settings.json"), "utf-8"),
      ) as Record<string, Record<string, unknown>>;
      expect(settings.permissions).toEqual({ allow: ["Bash(ls)"] });
      expect(settings.enabledPlugins).toEqual({ "ocr@aclarify": true });
      expect(Object.keys(settings.extraKnownMarketplaces ?? {})).toEqual(["aclarify"]);
    });

    it("a teammate without the plugin gets no Claude Code files and the install command", async () => {
      const project = tracked(createTempProject());
      await run(["init", "--tools", "claude", "--packages", "claude"], project);

      const result = await run(["update"], project);

      expect(result.exitCode).toBe(0);
      expect(existsSync(resolve(project.dir, ".claude", "commands"))).toBe(false);
      expect(existsSync(resolve(project.dir, ".claude", "skills"))).toBe(false);
      expect(result.stdout).toContain("could not find on this machine");
      expect(result.stdout).toContain("claude plugin install ocr@aclarify --scope project");
    });

    it("the saved project choice wins over a plugin installed on this machine", async () => {
      const project = tracked(createTempProject());
      installPluginForUser();
      try {
        const init = await run(["init", "--tools", "claude"], project);
        const result = await run(["update"], project);

        expect(init.exitCode).toBe(0);
        expect(result.exitCode).toBe(0);
        expect(configOf(project).harnesses).toEqual({ claude: { delivery: "project" } });
        expect(existsSync(pointerIn(project.dir, ".claude/skills"))).toBe(true);
        expect(existsSync(resolve(project.dir, ".claude", "commands", "ocr", "review.md"))).toBe(true);
        expect(result.stdout).toContain("ocr init --packages claude");
      } finally {
        uninstallPlugin();
      }
    });

    it("the plugin covers only Claude Code", async () => {
      const project = tracked(createTempProject());

      const result = await run(["init", "--tools", "claude,cursor", "--packages", "claude"], project);

      expect(result.exitCode).toBe(0);
      expect(existsSync(pointerIn(project.dir, ".agents/skills"))).toBe(true);
      expect(existsSync(pointerIn(project.dir, ".claude/skills"))).toBe(false);
      expect(existsSync(resolve(project.dir, ".cursor", "commands", "ocr", "review.md"))).toBe(true);
    });

    const setSavedDelivery = (project: TempProject, delivery: string) => {
      const path = resolve(project.dir, ".ocr", "cli-config.json");
      const config = JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
      writeFileSync(path, JSON.stringify({ ...config, harnesses: { claude: { delivery } } }));
    };

    it("ocr update after the team moves to the plugin reports what the plugin now provides", async () => {
      const project = tracked(createTempProject());
      await run(["init", "--tools", "claude"], project);
      setSavedDelivery(project, "package");

      const result = await run(["update"], project);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain(".claude/settings.json (package registered)");
      expect(result.stdout).toContain(".claude/skills/ocr/SKILL.md is an OCR skill pointer");
      expect(result.stdout).toContain(
        ".claude/commands still holds OCR command references that the OCR Claude Code plugin now provides",
      );
    });

    it("switching back to project files warns that the plugin is still registered", async () => {
      const project = tracked(createTempProject());
      await run(["init", "--tools", "claude", "--packages", "claude"], project);

      const result = await run(["init", "--tools", "claude", "--packages", "none"], project);

      expect(result.exitCode).toBe(0);
      expect(configOf(project).harnesses).toEqual({ claude: { delivery: "project" } });
      expect(existsSync(pointerIn(project.dir, ".claude/skills"))).toBe(true);
      expect(result.stdout).toContain(
        ".claude/settings.json still registers the OCR Claude Code plugin (ocr@aclarify)",
      );
    });

    it("ocr init rejects --packages for a tool without a package", async () => {
      const project = tracked(createTempProject());

      const result = await run(["init", "--tools", "codex", "--packages", "codex"], project);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('--packages: "codex" is not a selected tool with an OCR package');
    });

    it("ocr update --commands leaves skill pointers alone", async () => {
      const project = tracked(createTempProject());
      await run(["init", "--tools", "codex"], project);
      const pointer = pointerIn(project.dir, ".agents/skills");
      rmSync(pointer);

      const result = await run(["update", "--commands"], project);

      expect(result.exitCode).toBe(0);
      expect(existsSync(pointer)).toBe(false);
      expect(existsSync(resolve(project.dir, ".codex", "commands", "ocr", "review.md"))).toBe(true);
    });

    it("ocr update --prune removes a pointer no selected tool needs", async () => {
      const project = tracked(createTempProject());
      await run(["init", "--tools", "codex,claude"], project);
      const reinit = await run(["init", "--tools", "codex"], project);
      const stale = pointerIn(project.dir, ".claude/skills");

      expect(reinit.stdout).toContain("ocr update --prune");
      expect(existsSync(stale)).toBe(true);

      const result = await run(["update", "--prune"], project);

      expect(result.exitCode).toBe(0);
      expect(existsSync(stale)).toBe(false);
      expect(existsSync(pointerIn(project.dir, ".agents/skills"))).toBe(true);
    });

    it("ocr init --help lists the valid tool ids", async () => {
      const result = await spawnCli(["init", "--help"]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("agents");
      expect(result.stdout).toContain("claude");
    });
  });

  describe("ocr doctor", () => {
    it("exits 0 in an initialized project", async () => {
      const project = tracked(createInitializedProject());

      const result = await spawnCli(["doctor"], { cwd: project.dir });

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("git");
    });

    it("exits 1 in a directory without .ocr/", async () => {
      const project = tracked(createTempProject());

      const result = await spawnCli(["doctor"], { cwd: project.dir });

      expect(result.exitCode).toBe(1);
    });
  });

  describe("ocr state show", () => {
    it("runs without error in an initialized project", async () => {
      const project = tracked(createInitializedProject());

      const result = await spawnCli(["state", "show"], { cwd: project.dir });

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("No active session");
    });
  });

  describe("unknown subcommand", () => {
    it("exits with non-zero and shows help", async () => {
      const result = await spawnCli(["nonexistent-command"]);

      expect(result.exitCode).not.toBe(0);
    });
  });
});
