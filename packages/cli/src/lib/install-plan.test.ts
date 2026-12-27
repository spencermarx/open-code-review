import { describe, expect, it } from "vitest";
import { AI_TOOLS, type AIToolId } from "./config";
import { planToolArtifacts, type CanonicalSources } from "./install-plan";

const SOURCES: CanonicalSources = {
  commands: [{ name: "review.md", description: "Run a review" }],
  skill: "---\nname: ocr\ndescription: Review code\n---\n\n# OCR\n",
};

function tools(...ids: AIToolId[]) {
  return AI_TOOLS.filter((t) => ids.includes(t.id));
}

describe("planToolArtifacts", () => {
  it("names command references by each tool's strategy", () => {
    const paths = planToolArtifacts(tools("claude", "windsurf"), SOURCES)
      .filter((a) => a.surface === "command-reference")
      .map((a) => a.path);
    expect(paths).toEqual([".claude/commands/ocr/review.md", ".windsurf/workflows/ocr-review.md"]);
  });

  it("plans no command references for a command-less target", () => {
    const artifacts = planToolArtifacts(tools("agents"), SOURCES);
    expect(artifacts.map((a) => a.surface)).toEqual(["skill-pointer"]);
  });

  it("shares one pointer between tools that use the same skills dir", () => {
    const pointers = planToolArtifacts(tools("codex", "gemini"), SOURCES).filter(
      (a) => a.surface === "skill-pointer",
    );
    expect(pointers).toHaveLength(1);
    expect(pointers[0]?.path).toBe(".agents/skills/ocr/SKILL.md");
    expect(pointers[0]?.providedFor).toEqual(["codex", "gemini"]);
  });

  it("is pure: the same input gives the same plan", () => {
    const selection = tools("claude", "codex", "windsurf");
    expect(planToolArtifacts(selection, SOURCES)).toEqual(planToolArtifacts(selection, SOURCES));
  });
});
