/**
 * The install plan: which files OCR projects from its canonical `.ocr/` source
 * into each selected tool's directories, as a pure value.
 *
 * Deciding is kept apart from doing (functional core, imperative shell): the
 * planner here reads no files and writes none, so `init`, `update`, dry-run
 * and stale-file reports all derive from the same list and cannot disagree.
 * `applyPlan` in `installer.ts` is the one place that writes it.
 */
import { posix } from "node:path";
import {
  skillPointerPath,
  SKILL_POINTER_MARKER,
  type AIToolConfig,
  type AIToolId,
  type CommandStrategy,
} from "./config.js";

/** The kinds of pointer OCR writes into a tool's directories. */
export type Surface = "command-reference" | "skill-pointer";

/** One file the plan writes, relative to the project root (POSIX separators). */
export type Artifact = {
  path: string;
  surface: Surface;
  content: string;
  /** Tools that read this file; several tools can share one artifact. */
  providedFor: AIToolId[];
};

/** A command in `.ocr/commands/`, by its normalized file name (no `ocr-` prefix). */
export type CanonicalCommand = { name: string; description: string };

/** The canonical content the plan points into. */
export type CanonicalSources = {
  commands: readonly CanonicalCommand[];
  /** The packaged `skills/ocr/SKILL.md`. */
  skill: string;
};

type CommandNaming = {
  /** Reference file for a command, relative to the tool's commands dir. */
  file(name: string): string;
  /** Path whose presence shows OCR's commands are installed (for detection). */
  installedMarker: string;
  /** Glob-like label for dry-run output. */
  pattern: string;
};

/**
 * Each command strategy once, as data: `subdirectory` → `ocr/review.md`
 * (`/ocr:review`), `flat-prefixed` → `ocr-review.md` (`/ocr-review`). A
 * `Record` over the union keeps this exhaustive at compile time.
 */
export const COMMAND_NAMING: Record<CommandStrategy, CommandNaming> = {
  subdirectory: {
    file: (name) => `ocr/${name}`,
    installedMarker: "ocr",
    pattern: "ocr/",
  },
  "flat-prefixed": {
    file: (name) => `ocr-${name}`,
    installedMarker: "ocr-review.md",
    pattern: "ocr-*.md",
  },
};

/** Command file name as installed in `.ocr/commands/` (`ocr-` prefix removed). */
export function normalizeCommandName(file: string): string {
  return file.replace(/^ocr-/, "");
}

/** Description from a command's frontmatter. */
export function extractDescription(content: string): string {
  const match = content.match(/^---[\s\S]*?description:\s*(.+?)\n/m);
  return match?.[1]?.trim() ?? "OCR command";
}

/** A reference file that points to the central `.ocr/commands/` copy. */
export function generateCommandReference(
  commandName: string,
  description: string,
): string {
  const baseName = commandName.replace(/\.md$/, "").replace(/^ocr-/, "");
  return `---
description: ${description}
---

# OCR: ${baseName.charAt(0).toUpperCase() + baseName.slice(1)}

This command is managed by Open Code Review.

**Execute this command by reading and following:** \`.ocr/commands/${baseName}.md\`
`;
}

/**
 * The thin pointer skill written to `<skillsDir>/ocr/SKILL.md`. The
 * frontmatter is copied verbatim from the packaged SKILL.md, so `name`,
 * `description` and `metadata.version` never drift; the body defers to the
 * single source of truth in `.ocr/skills/SKILL.md`. The body reuses the
 * source's line ending so the file is never mixed CRLF/LF.
 *
 * The target is given both from the project root and relative to the pointer,
 * because OCR installs into the directory `ocr init` ran in, which need not be
 * the repository root (e.g. a monorepo sub-package).
 */
export function generateSkillPointer(
  sourceSkillContent: string,
  skillsDir: string,
): string {
  const match = sourceSkillContent.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
  if (!match) {
    throw new Error("Packaged SKILL.md has no frontmatter block");
  }
  const frontmatter = match[0];
  const eol = frontmatter.endsWith("\r\n") ? "\r\n" : "\n";
  const relative = posix.relative(`${skillsDir}/ocr`, ".ocr/skills/SKILL.md");
  const body = [
    "",
    "# OCR: Code Review",
    "",
    SKILL_POINTER_MARKER,
    "",
    "**Execute this skill by reading and following:** `.ocr/skills/SKILL.md` in the " +
      `project root (\`${relative}\` from this file's directory).`,
    "",
    "If that file does not exist, OCR is not set up in this project — tell the user " +
      "to run `ocr init`.",
    "",
  ];
  return frontmatter + body.join(eol);
}

/** Command reference artifacts for each tool that declares a commands dir. */
export function planCommandReferences(
  tools: readonly AIToolConfig[],
  commands: readonly CanonicalCommand[],
): Artifact[] {
  return tools.flatMap((tool) => {
    if (!tool.commands) return [];
    const { dir, strategy } = tool.commands;
    return commands.map((command) => ({
      path: posix.join(dir, COMMAND_NAMING[strategy].file(command.name)),
      surface: "command-reference" as const,
      content: generateCommandReference(command.name, command.description),
      providedFor: [tool.id],
    }));
  });
}

/** Distinct skills directories the given tools use, in registry order. */
export function plannedSkillsDirs(tools: readonly AIToolConfig[]): string[] {
  return [...new Set(tools.flatMap((t) => (t.skillsDir ? [t.skillsDir] : [])))];
}

/** One skill pointer per distinct skills directory of `tools`. */
export function planSkillPointers(
  tools: readonly AIToolConfig[],
  skill: string,
): Artifact[] {
  return plannedSkillsDirs(tools).map((dir) => ({
    path: skillPointerPath(dir),
    surface: "skill-pointer" as const,
    content: generateSkillPointer(skill, dir),
    providedFor: tools.filter((t) => t.skillsDir === dir).map((t) => t.id),
  }));
}

/** Every tool-directory artifact for `tools`. */
export function planToolArtifacts(
  tools: readonly AIToolConfig[],
  sources: CanonicalSources,
): Artifact[] {
  return [
    ...planCommandReferences(tools, sources.commands),
    ...planSkillPointers(tools, sources.skill),
  ];
}
