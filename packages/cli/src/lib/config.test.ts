import { describe, it, expect } from "vitest";
import {
  AI_TOOLS,
  getToolById,
  getHostCapabilities,
  getToolIds,
  DEFAULT_HOST_CAPABILITIES,
  parseToolsArg,
  skillPointerPath,
} from "./config.js";

describe("host capabilities (issue #28)", () => {
  it("declares explicit capabilities for the known agentic hosts", () => {
    expect(getHostCapabilities("claude")).toEqual({ subagentSpawn: true, perTaskModel: true });
    expect(getHostCapabilities("opencode")).toEqual({ subagentSpawn: true, perTaskModel: false });
    expect(getHostCapabilities("gemini")).toEqual({ subagentSpawn: false, perTaskModel: false });
    expect(getHostCapabilities("codex")).toEqual({ subagentSpawn: false, perTaskModel: false });
  });

  it("falls back to the conservative default for editor hosts (no Task tool assumed)", () => {
    // Cursor is an editor that consumes skills but declares no host capabilities.
    expect(getHostCapabilities("cursor")).toEqual(DEFAULT_HOST_CAPABILITIES);
    expect(DEFAULT_HOST_CAPABILITIES).toEqual({ subagentSpawn: false, perTaskModel: false });
  });

  it("resolves a complete capability descriptor for every tool — no host silently defaults to Claude", () => {
    for (const id of getToolIds()) {
      const caps = getHostCapabilities(id);
      expect(typeof caps.subagentSpawn).toBe("boolean");
      expect(typeof caps.perTaskModel).toBe("boolean");
    }
  });
});

describe("instruction-file mapping (issue #28)", () => {
  it("maps native files only where they differ from AGENTS.md", () => {
    expect(getToolById("claude")?.instructionFiles).toEqual([
      { path: "CLAUDE.md", format: "markdown" },
    ]);
    expect(getToolById("gemini")?.instructionFiles).toEqual([
      { path: "GEMINI.md", format: "markdown" },
    ]);
    expect(getToolById("github-copilot")?.instructionFiles).toEqual([
      { path: ".github/copilot-instructions.md", format: "markdown" },
    ]);
    expect(getToolById("windsurf")?.instructionFiles).toEqual([
      { path: ".windsurfrules", format: "plaintext" },
    ]);
  });

  it("declares no native file for AGENTS.md-native tools (no stray CLAUDE.md)", () => {
    for (const id of ["codex", "opencode", "cursor"] as const) {
      expect(getToolById(id)?.instructionFiles ?? []).toEqual([]);
    }
  });

  it("only the spawnable agentic CLIs declare a vendorBinary", () => {
    const withVendor = AI_TOOLS.filter((t) => t.vendorBinary).map((t) => t.id).sort();
    expect(withVendor).toEqual(["claude", "codex", "gemini", "opencode"]);
  });
});

describe("skills directories", () => {
  it("declares every skills dir the vendor documents, and none otherwise", () => {
    const declared = Object.fromEntries(
      AI_TOOLS.filter((t) => t.skillsDirs).map((t) => [t.id, t.skillsDirs]),
    );
    expect(declared).toEqual({
      claude: [".claude/skills"],
      codex: [".agents/skills"],
      cursor: [".agents/skills", ".cursor/skills", ".claude/skills", ".codex/skills"],
      gemini: [".agents/skills", ".gemini/skills"],
      "github-copilot": [".agents/skills", ".github/skills", ".claude/skills"],
      opencode: [".agents/skills", ".opencode/skills", ".claude/skills"],
      agents: [".agents/skills"],
    });
  });

  it("accepts agents as a tool id, includes it in all, and gives it no commands", () => {
    expect(parseToolsArg("agents")).toEqual(["agents"]);
    expect(parseToolsArg("all")).toContain("agents");
    expect(getToolById("agents")?.commands).toBeUndefined();
  });

  it("keeps commands for every listed tool", () => {
    const withoutCommands = AI_TOOLS.filter((t) => !t.commands).map((t) => t.id);
    expect(withoutCommands).toEqual(["agents"]);
  });

  it("builds the pointer path inside the skills dir", () => {
    expect(skillPointerPath(".agents/skills")).toBe(".agents/skills/ocr/SKILL.md");
  });
});
