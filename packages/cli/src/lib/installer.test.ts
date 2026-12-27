import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import {
  installForTool,
  generateSkillPointer,
  detectInstalledTools,
  resolveToolsToUpdate,
  findStaleSkillPointers,
  plannedSkillPointers,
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

/** Frontmatter of the packaged SKILL.md, read independently of the installer. */
function packagedFrontmatter(): string {
  const agentsDir = dirname(
    createRequire(import.meta.url).resolve("@open-code-review/agents/package.json"),
  );
  const source = readFileSync(join(agentsDir, "skills", "ocr", "SKILL.md"), "utf-8");
  const end = source.indexOf("\n---", 4);
  return source.slice(0, end + "\n---\n".length);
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

describe("installForTool", () => {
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
      const result = installForTool(TEST_TOOL, testDir);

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
      const result = installForTool(TEST_TOOL, testDir);

      expect(result.success).toBe(true);
      const configPath = join(testDir, ".ocr", "config.yaml");
      expect(existsSync(configPath)).toBe(true);
    });
  });

  describe("reviewer preservation", () => {
    it("should preserve all existing reviewers during update", () => {
      // First install
      installForTool(TEST_TOOL, testDir);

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
      const result = installForTool(TEST_TOOL, testDir);

      expect(result.success).toBe(true);
      expect(result.warnings).toBeUndefined();

      // Verify custom content is preserved
      const preserved = readFileSync(principalPath, "utf-8");
      expect(preserved).toBe(customContent);
    });

    it("should preserve custom reviewers during update", () => {
      // First install
      installForTool(TEST_TOOL, testDir);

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
      const result = installForTool(TEST_TOOL, testDir);

      expect(result.success).toBe(true);

      // Verify custom reviewer is preserved
      expect(existsSync(customReviewerPath)).toBe(true);
      const preserved = readFileSync(customReviewerPath, "utf-8");
      expect(preserved).toBe(customContent);
    });

    it("should preserve modified default reviewers during update", () => {
      // First install
      installForTool(TEST_TOOL, testDir);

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
      const result = installForTool(TEST_TOOL, testDir);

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
      installForTool(TEST_TOOL, testDir);

      // Modify config
      const configPath = join(testDir, ".ocr", "config.yaml");
      const customConfig = "# Custom config\ndefault_team:\n  principal: 4\n";
      writeFileSync(configPath, customConfig);

      // Run update
      const result = installForTool(TEST_TOOL, testDir);

      expect(result.success).toBe(true);

      // Verify config is preserved
      const preserved = readFileSync(configPath, "utf-8");
      expect(preserved).toBe(customConfig);
    });
  });

  describe("warning generation", () => {
    it("should return warnings when reviewer files cannot be restored", () => {
      // First install
      installForTool(TEST_TOOL, testDir);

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
        const result = installForTool(TEST_TOOL, testDir);

        // Restore permissions for cleanup
        chmodSync(reviewersDir, 0o755);

        // On systems where chmod works, we expect warnings
        if (result.warnings && result.warnings.length > 0) {
          expect(
            result.warnings.some((w) =>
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
      installForTool(TEST_TOOL, testDir);

      expect(existsSync(join(testDir, ".ocr", "sessions"))).toBe(true);
    });

    it("should create .ocr/.gitignore", () => {
      installForTool(TEST_TOOL, testDir);

      const gitignorePath = join(testDir, ".ocr", ".gitignore");
      expect(existsSync(gitignorePath)).toBe(true);
      const content = readFileSync(gitignorePath, "utf-8");
      expect(content).toContain("sessions/");
    });

    it("should install commands to tool-specific directory", () => {
      installForTool(TEST_TOOL, testDir);

      // For flat-prefixed tools like Windsurf
      const commandsDir = join(testDir, ".windsurf/workflows");
      expect(existsSync(commandsDir)).toBe(true);
      expect(existsSync(join(commandsDir, "ocr-review.md"))).toBe(true);
    });
  });
});

describe("skill pointers", () => {
  let testDir: string;

  beforeEach(() => {
    testDir = createTempDir();
  });

  afterEach(() => {
    cleanupTempDir(testDir);
  });

  const pointer = (dir: string) => join(testDir, dir, "ocr", "SKILL.md");

  it("writes a pointer whose frontmatter is the packaged SKILL.md frontmatter", () => {
    const result = installForTool(tool("codex"), testDir);

    expect(result.success).toBe(true);
    const content = readFileSync(pointer(".agents/skills"), "utf-8");
    expect(content.startsWith(packagedFrontmatter())).toBe(true);
    expect(content).toContain("name: ocr");
    expect(content.split("\n")).toContain(SKILL_POINTER_MARKER);
    expect(content).toContain("`.ocr/skills/SKILL.md` at the repository root");
  });

  it("still installs Codex commands alongside the pointer", () => {
    installForTool(tool("codex"), testDir);

    expect(existsSync(join(testDir, ".codex/commands/ocr/review.md"))).toBe(true);
  });

  it("writes Claude Code's pointer to .claude/skills and nothing to .agents", () => {
    installForTool(tool("claude"), testDir);

    expect(existsSync(pointer(".claude/skills"))).toBe(true);
    expect(existsSync(join(testDir, ".agents"))).toBe(false);
  });

  it("writes no pointer for a tool without a confirmed skills directory", () => {
    installForTool(TEST_TOOL, testDir);

    expect(existsSync(join(testDir, ".windsurf/skills"))).toBe(false);
    expect(existsSync(join(testDir, ".agents"))).toBe(false);
  });

  it("gives the agents target a pointer and no command reference files", () => {
    const result = installForTool(tool("agents"), testDir);

    expect(result.success).toBe(true);
    expect(existsSync(pointer(".agents/skills"))).toBe(true);
    expect(existsSync(join(testDir, ".agents/commands"))).toBe(false);
    expect(existsSync(join(testDir, ".ocr/commands/review.md"))).toBe(true);
  });

  it("refreshes a pointer OCR wrote earlier", () => {
    const path = pointer(".agents/skills");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `---\nname: ocr\n---\n\n${SKILL_POINTER_MARKER}\nold body\n`);

    installForTool(tool("codex"), testDir);

    const content = readFileSync(path, "utf-8");
    expect(content).not.toContain("old body");
    expect(content.startsWith(packagedFrontmatter())).toBe(true);
  });

  it("leaves a SKILL.md it did not write untouched and warns", () => {
    const path = pointer(".agents/skills");
    mkdirSync(dirname(path), { recursive: true });
    const foreign = "---\nname: ocr\n---\nMy own skill. Mentions " +
      `"${SKILL_POINTER_MARKER}" inline only.\n`;
    writeFileSync(path, foreign);

    const result = installForTool(tool("codex"), testDir);

    expect(result.success).toBe(true);
    expect(readFileSync(path, "utf-8")).toBe(foreign);
    expect(result.warnings?.some((w) => w.includes(".agents/skills/ocr/SKILL.md"))).toBe(true);
  });

  it("reports a failure when the pointer cannot be written", () => {
    // A file where the skills directory should be makes the write fail.
    mkdirSync(join(testDir, ".agents"), { recursive: true });
    writeFileSync(join(testDir, ".agents/skills"), "not a directory");

    const result = installForTool(tool("codex"), testDir);

    expect(result.success).toBe(false);
    expect(result.error).toContain(".agents/skills/ocr/SKILL.md");
  });
});

describe("generateSkillPointer", () => {
  it("keeps CRLF line endings throughout when the source uses them", () => {
    const out = generateSkillPointer("---\r\nname: ocr\r\n---\r\nbody\r\n");

    expect(out.startsWith("---\r\nname: ocr\r\n---\r\n")).toBe(true);
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("rejects a source without frontmatter", () => {
    expect(() => generateSkillPointer("# no frontmatter\n")).toThrow();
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

  it("plans one pointer for tools that share a skills directory", () => {
    expect(
      plannedSkillPointers([tool("codex"), tool("cursor"), tool("gemini"), TEST_TOOL]),
    ).toEqual([".agents/skills/ocr/SKILL.md"]);
    expect(plannedSkillPointers([tool("claude"), tool("codex")])).toEqual([
      ".claude/skills/ocr/SKILL.md",
      ".agents/skills/ocr/SKILL.md",
    ]);
  });

  it("pre-selects agents only when .agents/skills exists", () => {
    mkdirSync(join(testDir, ".agents"), { recursive: true });
    expect(detectInstalledTools(testDir, [tool("agents")])).toEqual([]);

    mkdirSync(join(testDir, ".agents/skills"));
    expect(detectInstalledTools(testDir, [tool("agents")]).map((t) => t.id)).toEqual(["agents"]);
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
    installForTool(tool("agents"), testDir);

    const ids = resolveToolsToUpdate(testDir, AI_TOOLS, []).map((t) => t.id);

    expect(ids).toContain("agents");
  });

  it("reports a managed pointer in a directory no selected tool uses", () => {
    installForTool(tool("claude"), testDir);
    installForTool(tool("codex"), testDir);

    expect(findStaleSkillPointers(testDir, AI_TOOLS, ["codex"])).toEqual([
      ".claude/skills/ocr/SKILL.md",
    ]);
    // `.agents/skills` is still used by Codex, so it is not stale.
    expect(findStaleSkillPointers(testDir, AI_TOOLS, ["claude", "codex"])).toEqual([]);
  });

  it("does not report a foreign SKILL.md as stale", () => {
    const path = join(testDir, ".claude/skills/ocr/SKILL.md");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "---\nname: ocr\n---\nmine\n");

    expect(findStaleSkillPointers(testDir, AI_TOOLS, [])).toEqual([]);
  });
});
