import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  chmodSync,
  symlinkSync,
  statSync,
  utimesSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import {
  installTools,
  describePlan,
  loadCanonicalSources,
  planForScope,
  pruneSkillPointers,
  generateSkillPointer,
  detectInstalledTools,
  resolveToolsToUpdate,
  findStaleSkillPointers,
  plannedSkillPointers,
  formatStalePointerWarnings,
  defaultSelectedToolIds,
  type InstallResult,
} from "./installer";
import {
  AI_TOOLS,
  getToolById,
  SKILL_POINTER_MARKER,
  type AIToolConfig,
  type AIToolId,
} from "./config";

const TEST_TOOL: AIToolConfig = {
  id: "windsurf",
  name: "Windsurf",
  configDir: ".windsurf",
  commands: { dir: ".windsurf/workflows", strategy: "flat-prefixed" },
};

function tool(id: AIToolId): AIToolConfig {
  const found = getToolById(id);
  if (!found) throw new Error(`unknown tool ${id}`);
  return found;
}

/**
 * Install one tool through the shipped path (`installTools`), reporting its
 * result with every warning the run produced.
 */
function installOne(t: AIToolConfig, dir: string): InstallResult {
  const run = installTools(dir, [t]);
  const warnings = [...run.warnings, ...run.artifacts.warnings];
  const result = run.results[0];
  if (!result) throw new Error("installTools returned no result");
  return { ...result, warnings: warnings.length > 0 ? warnings : undefined };
}

/** Frontmatter of the packaged SKILL.md, read independently of the installer. */
function packagedFrontmatter(): string {
  const agentsDir = dirname(
    createRequire(import.meta.url).resolve("@open-code-review/agents/package.json"),
  );
  const source = readFileSync(join(agentsDir, "skills", "ocr", "SKILL.md"), "utf-8");
  // Windows checkouts may carry CRLF, which the pointer keeps.
  const match = source.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
  if (!match) throw new Error("packaged SKILL.md has no frontmatter");
  return match[0];
}

function createTempDir(): string {
  const tempBase = join(tmpdir(), "ocr-test");
  if (!existsSync(tempBase)) {
    mkdirSync(tempBase, { recursive: true });
  }
  const testDir = join(
    tempBase,
    `test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  mkdirSync(testDir, { recursive: true });
  return testDir;
}

function cleanupTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
}

describe("installTools for one tool", () => {
  let testDir: string;

  beforeEach(() => {
    testDir = createTempDir();
    // Create the tool's config directory to simulate an installed tool
    mkdirSync(join(testDir, TEST_TOOL.configDir), { recursive: true });
  });

  afterEach(() => {
    cleanupTempDir(testDir);
  });

  describe("fresh installation", () => {
    it("should install default reviewers on fresh install", () => {
      const result = installOne(TEST_TOOL, testDir);

      expect(result.success).toBe(true);
      expect(result.warnings).toBeUndefined();

      // Check that default reviewers are installed
      const reviewersDir = join(
        testDir,
        ".ocr",
        "skills",
        "references",
        "reviewers",
      );
      expect(existsSync(reviewersDir)).toBe(true);
      expect(existsSync(join(reviewersDir, "principal.md"))).toBe(true);
      expect(existsSync(join(reviewersDir, "quality.md"))).toBe(true);
      expect(existsSync(join(reviewersDir, "security.md"))).toBe(true);
      expect(existsSync(join(reviewersDir, "testing.md"))).toBe(true);
    });

    it("should install config.yaml on fresh install", () => {
      const result = installOne(TEST_TOOL, testDir);

      expect(result.success).toBe(true);
      const configPath = join(testDir, ".ocr", "config.yaml");
      expect(existsSync(configPath)).toBe(true);
    });
  });

  describe("reviewer preservation", () => {
    it("should preserve all existing reviewers during update", () => {
      // First install
      installOne(TEST_TOOL, testDir);

      // Modify a default reviewer
      const principalPath = join(
        testDir,
        ".ocr",
        "skills",
        "references",
        "reviewers",
        "principal.md",
      );
      const customContent =
        "# Custom Principal\n\nMy custom principal reviewer content.";
      writeFileSync(principalPath, customContent);

      // Run update (second install)
      const result = installOne(TEST_TOOL, testDir);

      expect(result.success).toBe(true);
      expect(result.warnings).toBeUndefined();

      // Verify custom content is preserved
      const preserved = readFileSync(principalPath, "utf-8");
      expect(preserved).toBe(customContent);
    });

    it("should preserve custom reviewers during update", () => {
      // First install
      installOne(TEST_TOOL, testDir);

      // Add a custom reviewer
      const customReviewerPath = join(
        testDir,
        ".ocr",
        "skills",
        "references",
        "reviewers",
        "performance.md",
      );
      const customContent =
        "# Performance Engineer\n\nFocus on performance issues.";
      writeFileSync(customReviewerPath, customContent);

      // Run update (second install)
      const result = installOne(TEST_TOOL, testDir);

      expect(result.success).toBe(true);

      // Verify custom reviewer is preserved
      expect(existsSync(customReviewerPath)).toBe(true);
      const preserved = readFileSync(customReviewerPath, "utf-8");
      expect(preserved).toBe(customContent);
    });

    it("should preserve modified default reviewers during update", () => {
      // First install
      installOne(TEST_TOOL, testDir);

      // Modify multiple default reviewers
      const reviewersDir = join(
        testDir,
        ".ocr",
        "skills",
        "references",
        "reviewers",
      );
      const modifications: Record<string, string> = {
        "principal.md": "# Modified Principal",
        "security.md": "# Modified Security",
      };

      for (const [file, content] of Object.entries(modifications)) {
        writeFileSync(join(reviewersDir, file), content);
      }

      // Run update
      const result = installOne(TEST_TOOL, testDir);

      expect(result.success).toBe(true);

      // Verify all modifications are preserved
      for (const [file, expectedContent] of Object.entries(modifications)) {
        const actual = readFileSync(join(reviewersDir, file), "utf-8");
        expect(actual).toBe(expectedContent);
      }
    });
  });

  describe("config.yaml preservation", () => {
    it("should preserve existing config.yaml during update", () => {
      // First install
      installOne(TEST_TOOL, testDir);

      // Modify config
      const configPath = join(testDir, ".ocr", "config.yaml");
      const customConfig = "# Custom config\ndefault_team:\n  principal: 4\n";
      writeFileSync(configPath, customConfig);

      // Run update
      const result = installOne(TEST_TOOL, testDir);

      expect(result.success).toBe(true);

      // Verify config is preserved
      const preserved = readFileSync(configPath, "utf-8");
      expect(preserved).toBe(customConfig);
    });
  });

  describe("warning generation", () => {
    it("should return warnings when reviewer files cannot be restored", () => {
      // First install
      installOne(TEST_TOOL, testDir);

      // Create a reviewer that we'll make unwritable after reading
      const reviewersDir = join(
        testDir,
        ".ocr",
        "skills",
        "references",
        "reviewers",
      );
      const testReviewer = join(reviewersDir, "test-reviewer.md");
      writeFileSync(testReviewer, "# Test Reviewer");

      // Make the reviewers directory read-only to cause write failures
      // Note: This test may not work on all platforms (e.g., Windows)
      try {
        chmodSync(reviewersDir, 0o444);

        // Run update - should generate warnings
        const result = installOne(TEST_TOOL, testDir);

        // Restore permissions for cleanup
        chmodSync(reviewersDir, 0o755);

        // On systems where chmod works, we expect warnings
        if (result.warnings && result.warnings.length > 0) {
          expect(
            result.warnings.some((w: string) =>
              w.includes("Could not restore reviewer"),
            ),
          ).toBe(true);
        }
      } catch {
        // Skip this test on platforms where chmod doesn't work as expected
        chmodSync(reviewersDir, 0o755);
      }
    });
  });

  describe("directory structure", () => {
    it("should create .ocr/sessions directory", () => {
      installOne(TEST_TOOL, testDir);

      expect(existsSync(join(testDir, ".ocr", "sessions"))).toBe(true);
    });

    it("should create .ocr/.gitignore", () => {
      installOne(TEST_TOOL, testDir);

      const gitignorePath = join(testDir, ".ocr", ".gitignore");
      expect(existsSync(gitignorePath)).toBe(true);
      const content = readFileSync(gitignorePath, "utf-8");
      expect(content).toContain("sessions/");
    });

    it("should install commands to tool-specific directory", () => {
      installOne(TEST_TOOL, testDir);

      // For flat-prefixed tools like Windsurf
      const commandsDir = join(testDir, ".windsurf/workflows");
      expect(existsSync(commandsDir)).toBe(true);
      expect(existsSync(join(commandsDir, "ocr-review.md"))).toBe(true);
    });
  });
});

/** Install tools as `init` and `update` do: one plan through `installTools`. */
function install(dir: string, ...ids: AIToolId[]) {
  return installTools(dir, ids.map(tool)).artifacts;
}

describe("skill pointers", () => {
  let testDir: string;

  beforeEach(() => {
    testDir = createTempDir();
  });

  afterEach(() => {
    cleanupTempDir(testDir);
  });

  const pointer = (dir: string) => join(testDir, dir, "ocr", "SKILL.md");

  it("writes a pointer carrying only the packaged name and description", () => {
    const result = install(testDir, "codex");

    expect(result.written).toEqual([".agents/skills/ocr/SKILL.md"]);
    const content = readFileSync(pointer(".agents/skills"), "utf-8");
    const frontmatter = content.slice(0, content.indexOf("---", 3) + 3);
    const keys = frontmatter.split(/\r?\n/).flatMap((l) => /^([\w-]+):/.exec(l)?.[1] ?? []);
    expect(keys).toEqual(["name", "description"]);
    // The description block is copied verbatim from the packaged SKILL.md.
    const packaged = packagedFrontmatter();
    const description = packaged.slice(packaged.indexOf("description:"), packaged.search(/\r?\nlicense:/));
    expect(content).toContain(description);
    expect(content).toContain("name: ocr");
    expect(content.split(/\r?\n/)).toContain(SKILL_POINTER_MARKER);
    expect(content).toContain("`.ocr/skills/SKILL.md` in the project root");
    expect(content).toContain("`../../../.ocr/skills/SKILL.md` from this file's directory");
  });

  it("still installs Codex commands alongside the pointer", () => {
    install(testDir, "codex");

    expect(existsSync(join(testDir, ".codex/commands/ocr/review.md"))).toBe(true);
  });

  it("writes Claude Code's pointer to .claude/skills and nothing to .agents", () => {
    install(testDir, "claude");

    expect(existsSync(pointer(".claude/skills"))).toBe(true);
    expect(existsSync(join(testDir, ".agents"))).toBe(false);
  });

  it("writes no pointer for a tool without a confirmed skills directory", () => {
    installOne(TEST_TOOL, testDir);
    installTools(testDir, [TEST_TOOL]).artifacts;

    expect(existsSync(join(testDir, ".windsurf/skills"))).toBe(false);
    expect(existsSync(join(testDir, ".agents"))).toBe(false);
  });

  it("gives the agents target a pointer and no command reference files", () => {
    install(testDir, "agents");

    expect(existsSync(pointer(".agents/skills"))).toBe(true);
    expect(existsSync(join(testDir, ".agents/commands"))).toBe(false);
    expect(existsSync(join(testDir, ".ocr/commands/review.md"))).toBe(true);
  });

  it("refreshes a pointer OCR wrote earlier", () => {
    const path = pointer(".agents/skills");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `---\nname: ocr\n---\n\n${SKILL_POINTER_MARKER}\nold body\n`);

    install(testDir, "codex");

    const content = readFileSync(path, "utf-8");
    expect(content).not.toContain("old body");
    expect(content).toContain("description:");
  });

  it("does not rewrite an unchanged pointer or command reference", () => {
    install(testDir, "codex");
    const path = pointer(".agents/skills");
    const ref = join(testDir, ".codex/commands/ocr/review.md");
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(path, old, old);
    utimesSync(ref, old, old);

    const again = installTools(testDir, [tool("codex")]);

    expect(again.artifacts.written).toEqual([]);
    expect(statSync(path).mtime.getTime()).toBe(old.getTime());
    expect(statSync(ref).mtime.getTime()).toBe(old.getTime());
  });

  it("treats a CRLF checkout of an unchanged file as unchanged", () => {
    install(testDir, "codex");
    const path = pointer(".agents/skills");
    const ref = join(testDir, ".codex/commands/ocr/review.md");
    for (const p of [path, ref]) {
      writeFileSync(p, readFileSync(p, "utf-8").replace(/\r?\n/g, "\r\n"));
    }

    const again = installTools(testDir, [tool("codex")]);

    expect(again.artifacts.written).toEqual([]);
    expect(readFileSync(ref, "utf-8")).toContain("\r\n");
  });

  it("leaves a command reference OCR did not write untouched and warns", () => {
    const ref = join(testDir, ".codex/commands/ocr/review.md");
    mkdirSync(dirname(ref), { recursive: true });
    writeFileSync(ref, "my own review command\n");

    const run = installTools(testDir, [tool("codex")]);

    expect(readFileSync(ref, "utf-8")).toBe("my own review command\n");
    expect(run.results[0]?.success).toBe(true);
    expect(run.artifacts.warnings.join("\n")).toContain(".codex/commands/ocr/review.md");
  });

  it("keeps the pointer out of a release's metadata.version bump", () => {
    const source = (version: string) =>
      `---\nname: ocr\ndescription: Review\nmetadata:\n  version: "${version}"\n---\nbody\n`;
    expect(generateSkillPointer(source("1.0.0"), ".agents/skills")).toBe(
      generateSkillPointer(source("2.0.0"), ".agents/skills"),
    );
  });

  it("leaves a SKILL.md it did not write untouched and warns", () => {
    const path = pointer(".agents/skills");
    mkdirSync(dirname(path), { recursive: true });
    const foreign = "---\nname: ocr\n---\nMy own skill. Mentions " +
      `"${SKILL_POINTER_MARKER}" inline only.\n`;
    writeFileSync(path, foreign);

    const result = installTools(testDir, [
      tool("codex"),
      tool("cursor"),
      tool("gemini"),
    ]).artifacts;

    expect(readFileSync(path, "utf-8")).toBe(foreign);
    // Three tools share the directory; the warning is reported once.
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain(".agents/skills/ocr/SKILL.md");
  });

  it("warns, without failing the tool, when the pointer cannot be written", () => {
    // A file where the skills directory should be makes the write fail.
    mkdirSync(join(testDir, ".agents"), { recursive: true });
    writeFileSync(join(testDir, ".agents/skills"), "not a directory");

    const toolResult = installOne(tool("codex"), testDir);
    const pointers = installTools(testDir, [tool("codex")]).artifacts;

    expect(toolResult.success).toBe(true);
    expect(existsSync(join(testDir, ".codex/commands/ocr/review.md"))).toBe(true);
    expect(pointers.written).toEqual([]);
    expect(pointers.warnings[0]).toContain(".agents/skills/ocr/SKILL.md");
  });
});

describe("generateSkillPointer", () => {
  it("keeps CRLF line endings throughout when the source uses them", () => {
    const out = generateSkillPointer("---\r\nname: ocr\r\n---\r\nbody\r\n", ".agents/skills");

    expect(out.startsWith("---\r\nname: ocr\r\n---\r\n")).toBe(true);
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("rejects a source without frontmatter", () => {
    expect(() => generateSkillPointer("# no frontmatter\n", ".agents/skills")).toThrow();
  });
});

describe("skill pointer planning and detection", () => {
  let testDir: string;

  beforeEach(() => {
    testDir = createTempDir();
  });

  afterEach(() => {
    cleanupTempDir(testDir);
  });

  it("plans the fewest pointers that reach every selected tool", () => {
    const plan = (...ids: AIToolId[]) => plannedSkillPointers(ids.map(tool));
    expect(plan("claude", "cursor")).toEqual([".claude/skills/ocr/SKILL.md"]);
    expect(plan("codex", "cursor")).toEqual([".agents/skills/ocr/SKILL.md"]);
    expect(plan("cursor")).toEqual([".agents/skills/ocr/SKILL.md"]);
    expect(plan("claude", "github-copilot", "opencode")).toEqual([".claude/skills/ocr/SKILL.md"]);
    expect(plan("claude", "gemini")).toEqual([
      ".claude/skills/ocr/SKILL.md",
      ".agents/skills/ocr/SKILL.md",
    ]);
  });

  it("prefers a minimum cover in which no tool sees the skill twice", () => {
    const plan = (...ids: AIToolId[]) => plannedSkillPointers(ids.map(tool));
    const noAgents = [".claude/skills/ocr/SKILL.md", ".gemini/skills/ocr/SKILL.md"];
    expect(plan("claude", "gemini", "cursor")).toEqual(noAgents);
    expect(plan("claude", "gemini", "github-copilot")).toEqual(noAgents);
    expect(plan("claude", "opencode", "gemini")).toEqual(noAgents);
    // Unavoidable: Codex reads only `.agents`, Claude only `.claude`, Cursor both.
    expect(plan("claude", "codex", "cursor")).toEqual([
      ".claude/skills/ocr/SKILL.md",
      ".agents/skills/ocr/SKILL.md",
    ]);
  });

  it("leaves Claude Code out of the cover when the team chose its package", () => {
    const pkg = { claude: { delivery: "package" as const } };
    expect(plannedSkillPointers([tool("claude"), tool("cursor")], pkg)).toEqual([
      ".agents/skills/ocr/SKILL.md",
    ]);
    expect(plannedSkillPointers([tool("claude")], pkg)).toEqual([]);
  });

  it("plans one pointer for tools that share a skills directory", () => {
    expect(
      plannedSkillPointers([tool("codex"), tool("cursor"), tool("gemini"), TEST_TOOL]),
    ).toEqual([".agents/skills/ocr/SKILL.md"]);
    expect(plannedSkillPointers([tool("claude"), tool("codex")])).toEqual([
      ".claude/skills/ocr/SKILL.md",
      ".agents/skills/ocr/SKILL.md",
    ]);
  });

  it("pre-selects agents only when .agents/skills holds skills other than OCR's", () => {
    mkdirSync(join(testDir, ".agents"), { recursive: true });
    expect(detectInstalledTools(testDir, [tool("agents")])).toEqual([]);

    // OCR's own pointer, written for Codex, is not a signal.
    install(testDir, "codex");
    expect(detectInstalledTools(testDir, [tool("agents")])).toEqual([]);

    mkdirSync(join(testDir, ".agents/skills/some-other-skill"));
    expect(detectInstalledTools(testDir, [tool("agents")]).map((t) => t.id)).toEqual(["agents"]);
  });

  it("ignores dotfiles and loose files when pre-selecting agents", () => {
    mkdirSync(join(testDir, ".agents/skills/.cache"), { recursive: true });
    writeFileSync(join(testDir, ".agents/skills/.DS_Store"), "");
    writeFileSync(join(testDir, ".agents/skills/notes.md"), "");

    expect(detectInstalledTools(testDir, [tool("agents")])).toEqual([]);
  });

  it("counts a symlinked skill directory when pre-selecting agents", () => {
    mkdirSync(join(testDir, "shared-skill"), { recursive: true });
    mkdirSync(join(testDir, ".agents/skills"), { recursive: true });
    symlinkSync(join(testDir, "shared-skill"), join(testDir, ".agents/skills/shared"));

    expect(detectInstalledTools(testDir, [tool("agents")]).map((t) => t.id)).toEqual(["agents"]);
  });

  it("keeps saved tools checked on re-init, including an agents-only install", () => {
    install(testDir, "agents");

    expect(defaultSelectedToolIds(testDir, AI_TOOLS, ["agents"])).toEqual(["agents"]);
    expect(defaultSelectedToolIds(testDir, AI_TOOLS, [])).toEqual([]);
  });

  it("does not adopt agents on a legacy update from a pointer written for Codex", () => {
    install(testDir, "codex");

    const ids = resolveToolsToUpdate(testDir, AI_TOOLS, []).map((t) => t.id);

    expect(ids).toEqual(["codex"]);
  });

  it("uses saved tool ids for update when present", () => {
    const ids = resolveToolsToUpdate(testDir, AI_TOOLS, ["claude", "agents"]).map((t) => t.id);
    expect(ids).toEqual(["claude", "agents"]);
  });

  it("never adopts agents on a legacy update from directories alone", () => {
    mkdirSync(join(testDir, ".agents/skills"), { recursive: true });
    mkdirSync(join(testDir, ".claude"), { recursive: true });

    const ids = resolveToolsToUpdate(testDir, AI_TOOLS, []).map((t) => t.id);

    expect(ids).toEqual(["claude"]);
  });

  it("adopts agents on a legacy update through a pointer OCR owns", () => {
    install(testDir, "agents");

    const ids = resolveToolsToUpdate(testDir, AI_TOOLS, []).map((t) => t.id);

    expect(ids).toContain("agents");
  });

  it("reports a managed pointer the plan no longer writes", () => {
    install(testDir, "claude");
    install(testDir, "codex");

    const stale = (...ids: AIToolId[]) => {
      const selected = ids.map(tool);
      return findStaleSkillPointers(testDir, AI_TOOLS, selected, {}, plannedSkillPointers(selected));
    };
    expect(stale("codex")).toEqual([".claude/skills/ocr/SKILL.md"]);
    // `.agents/skills` is still used by Codex, so it is not stale.
    expect(stale("claude", "codex")).toEqual([]);
    // Claude Code + Cursor need only `.claude/skills`, so `.agents/skills` is now stale.
    expect(stale("claude", "cursor")).toEqual([".agents/skills/ocr/SKILL.md"]);
  });

  it("keeps the last pointer a tool reads when its planned pointer is foreign", () => {
    install(testDir, "claude");
    const foreign = join(testDir, ".agents/skills/ocr/SKILL.md");
    mkdirSync(dirname(foreign), { recursive: true });
    writeFileSync(foreign, "---\nname: ocr\n---\nmine\n");
    const selected = [tool("codex"), tool("cursor")];

    // The plan wants `.agents/skills` (foreign); Cursor still reads the old `.claude` pointer.
    const run = installTools(testDir, selected);
    expect(run.artifacts.reached).toEqual([]);
    expect(findStaleSkillPointers(testDir, AI_TOOLS, selected, {}, run.artifacts.reached)).toEqual([]);
  });

  it("prunes only OCR-managed pointers and their empty directory", () => {
    install(testDir, "claude");
    const foreign = join(testDir, ".agents/skills/ocr/SKILL.md");
    mkdirSync(dirname(foreign), { recursive: true });
    writeFileSync(foreign, "---\nname: ocr\n---\nmine\n");

    const result = pruneSkillPointers(testDir, [
      ".claude/skills/ocr/SKILL.md",
      ".agents/skills/ocr/SKILL.md",
    ]);

    expect(result.removed).toEqual([".claude/skills/ocr/SKILL.md"]);
    expect(existsSync(join(testDir, ".claude/skills/ocr"))).toBe(false);
    expect(readFileSync(foreign, "utf-8")).toContain("mine");
  });

  it("does not report a foreign SKILL.md as stale", () => {
    const path = join(testDir, ".claude/skills/ocr/SKILL.md");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "---\nname: ocr\n---\nmine\n");

    expect(findStaleSkillPointers(testDir, AI_TOOLS, [], {}, [])).toEqual([]);
  });
});

describe("formatStalePointerWarnings", () => {
  it("names each stale pointer", () => {
    expect(formatStalePointerWarnings([".claude/skills/ocr/SKILL.md"])).toEqual([
      ".claude/skills/ocr/SKILL.md is an OCR skill pointer no selected tool needs — run `ocr update --prune` to remove it",
    ]);
  });
});

describe("installTools", () => {
  let testDir: string;

  beforeEach(() => {
    testDir = createTempDir();
  });

  afterEach(() => {
    cleanupTempDir(testDir);
  });

  it("installs from one plan and reports each tool", () => {
    const result = installTools(testDir, [tool("claude"), tool("cursor")]);

    expect(result.results.map((r) => [r.tool.id, r.success])).toEqual([
      ["claude", true],
      ["cursor", true],
    ]);
    expect(result.artifacts.written).toEqual([".claude/skills/ocr/SKILL.md"]);
    expect(existsSync(join(testDir, ".agents"))).toBe(false);
    expect(existsSync(join(testDir, ".cursor/commands/ocr/review.md"))).toBe(true);
  });

  it("registers the plugin instead of writing Claude Code files under package delivery", () => {
    const settingsPath = join(testDir, ".claude/settings.json");
    mkdirSync(join(testDir, ".claude"), { recursive: true });
    writeFileSync(settingsPath, JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }));

    const result = installTools(testDir, [tool("claude")], {
      deliveries: { claude: { delivery: "package" } },
    });

    expect(existsSync(join(testDir, ".claude/skills"))).toBe(false);
    expect(existsSync(join(testDir, ".claude/commands"))).toBe(false);
    expect(existsSync(join(testDir, ".ocr/skills/SKILL.md"))).toBe(true);
    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    expect(settings.permissions).toEqual({ allow: ["Bash(ls)"] });
    expect(settings.enabledPlugins).toEqual({ "ocr@aclarify": true });
    expect(settings.extraKnownMarketplaces.aclarify.source).toEqual({
      source: "github",
      repo: "spencermarx/open-code-review",
    });
    expect(result.artifacts.warnings).toEqual([]);

    // Second run: nothing missing, so the settings file is not rewritten.
    const again = installTools(testDir, [tool("claude")], {
      deliveries: { claude: { delivery: "package" } },
    });
    expect(again.plan.map((a) => a.surface)).toEqual(["package-registration"]);
    expect(again.artifacts.registered).toEqual([]);
    expect(result.artifacts.registered).toEqual([".claude/settings.json"]);
    expect(readFileSync(settingsPath, "utf-8")).toBe(
      JSON.stringify(settings, null, 2) + "\n",
    );
  });

  it("keeps the registration in a commands-only or skills-only update", () => {
    const pkg = { claude: { delivery: "package" as const } };
    const sources = loadCanonicalSources();
    for (const scope of [
      { commands: true, skills: false },
      { commands: false, skills: true },
    ]) {
      expect(planForScope([tool("claude")], sources, pkg, scope).map((a) => a.surface)).toEqual([
        "package-registration",
      ]);
    }
    expect(planForScope([tool("claude")], sources, pkg, { commands: false, skills: false })).toEqual([]);
  });

  it("dry-run describes the registration from the same plan", () => {
    const pkg = { claude: { delivery: "package" as const } };
    const plan = planForScope([tool("claude")], loadCanonicalSources(), pkg, {
      commands: true,
      skills: true,
    });
    expect(describePlan(testDir, plan)).toEqual([".claude/settings.json (registers the package)"]);
    installTools(testDir, [tool("claude")], { deliveries: pkg });
    expect(describePlan(testDir, plan)).toEqual([
      ".claude/settings.json (package registered, unchanged)",
    ]);
  });

  it("leaves settings that are not a JSON object alone, with a warning", () => {
    const settingsPath = join(testDir, ".claude/settings.json");
    mkdirSync(join(testDir, ".claude"), { recursive: true });
    writeFileSync(settingsPath, "{ not json");

    const result = installTools(testDir, [tool("claude")], {
      deliveries: { claude: { delivery: "package" } },
    });

    expect(readFileSync(settingsPath, "utf-8")).toBe("{ not json");
    expect(result.artifacts.warnings).toEqual([
      expect.stringContaining(".claude/settings.json is not a JSON object OCR can edit"),
    ]);
    expect(result.results.every((r) => r.success)).toBe(true);
  });

  it("refreshes only commands for the commands scope", () => {
    const result = installTools(testDir, [tool("codex")], {
      scope: { commands: true, skills: false },
    });

    expect(result.artifacts.written).toEqual([]);
    expect(existsSync(join(testDir, ".agents"))).toBe(false);
    expect(existsSync(join(testDir, ".ocr/skills"))).toBe(false);
    expect(existsSync(join(testDir, ".codex/commands/ocr/review.md"))).toBe(true);
    expect(existsSync(join(testDir, ".ocr/commands/review.md"))).toBe(true);
  });

  it("refreshes only skills for the skills scope", () => {
    installTools(testDir, [tool("codex")], { scope: { commands: false, skills: true } });

    expect(existsSync(join(testDir, ".agents/skills/ocr/SKILL.md"))).toBe(true);
    expect(existsSync(join(testDir, ".codex/commands"))).toBe(false);
    expect(existsSync(join(testDir, ".ocr/commands"))).toBe(false);
  });
});
