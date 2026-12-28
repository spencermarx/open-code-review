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
  type PackageSurface,
  type SettingsRegistration,
} from "./config.js";
import { isRecord, parseJson } from "./json.js";

/**
 * How a harness gets OCR's surfaces: `project` (OCR writes files into the
 * project) or `package` (the harness's own OCR package provides them). The
 * team's choice, saved in `.ocr/cli-config.json` under `harnesses`.
 */
export type Delivery = "project" | "package";
export type HarnessDeliveries = Partial<Record<AIToolId, { delivery: Delivery }>>;

/** Does `tool` get OCR from its package under the saved `deliveries`? */
export function usesPackage(deliveries: HarnessDeliveries, tool: AIToolConfig): boolean {
  return tool.package !== undefined && deliveries[tool.id]?.delivery === "package";
}

/** Does OCR write `surface` for `tool` (no chosen package provides it)? */
export function surfaceEnabled(
  deliveries: HarnessDeliveries,
  tool: AIToolConfig,
  surface: PackageSurface,
): boolean {
  return !(usesPackage(deliveries, tool) && tool.package?.provides.includes(surface));
}

/** The kinds of file OCR projects into a tool's directories. */
export type FileSurface = "command-reference" | "skill-pointer";
export type Surface = FileSurface | "package-registration";

/** One file the plan writes, relative to the project root (POSIX separators). */
export type FileArtifact = {
  path: string;
  surface: FileSurface;
  content: string;
  /** Tools that read this file; several tools can share one artifact. */
  providedFor: AIToolId[];
};

/**
 * Keys merged into a harness's JSON project settings to register its package.
 * The result depends on the file's current content, so it is rendered at
 * apply time by `mergeSettings`, which stays pure.
 */
export type RegistrationArtifact = {
  path: string;
  surface: "package-registration";
  add: SettingsRegistration["add"];
  providedFor: AIToolId[];
};

export type Artifact = FileArtifact | RegistrationArtifact;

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
  },
  "flat-prefixed": {
    file: (name) => `ocr-${name}`,
    installedMarker: "ocr-review.md",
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

/** A line in every OCR command reference, matched as a whole line (ownership). */
export const COMMAND_REFERENCE_MARKER = "This command is managed by Open Code Review.";

/** The ownership marker each surface writes into its files. */
export const SURFACE_MARKER: Record<FileSurface, string> = {
  "command-reference": COMMAND_REFERENCE_MARKER,
  "skill-pointer": SKILL_POINTER_MARKER,
};

/** Does `content` carry `marker` as a whole line? */
export function hasMarkerLine(content: string, marker: string): boolean {
  return content.split(/\r?\n/).includes(marker);
}

/**
 * Same text, ignoring line endings: a Windows checkout with
 * `core.autocrlf=true` turns a committed LF file into CRLF, which must not
 * count as a change.
 */
export function sameContent(a: string, b: string): boolean {
  return a.replace(/\r\n/g, "\n") === b.replace(/\r\n/g, "\n");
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

${COMMAND_REFERENCE_MARKER}

**Execute this command by reading and following:** \`.ocr/commands/${baseName}.md\`
`;
}

/**
 * Keep only the given top-level keys of a YAML frontmatter block, verbatim
 * (a key's indented continuation lines, e.g. a `description: |` block, stay
 * with it). Avoids a YAML round-trip that could reformat the values.
 */
function pickFrontmatterKeys(frontmatter: string, keys: readonly string[], eol: string): string {
  const lines = frontmatter.split(/\r?\n/);
  const inner = lines.slice(1, lines.lastIndexOf("---"));
  const kept: string[] = [];
  let keep = false;
  for (const line of inner) {
    const key = /^([A-Za-z_][\w-]*):/.exec(line)?.[1];
    if (key !== undefined) keep = keys.includes(key);
    if (keep) kept.push(line);
  }
  return ["---", ...kept, "---", ""].join(eol);
}

/**
 * The thin pointer skill written to `<skillsDir>/ocr/SKILL.md`. Its
 * frontmatter keeps only `name` and `description` from the packaged SKILL.md,
 * the two fields skill discovery needs, so the pointer does not change when a
 * release bumps `metadata.version`. The body defers to the single source of
 * truth in `.ocr/skills/SKILL.md` and reuses the source's line ending so the
 * file is never mixed CRLF/LF.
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
  const eol = match[0].endsWith("\r\n") ? "\r\n" : "\n";
  const frontmatter = pickFrontmatterKeys(match[0], ["name", "description"], eol);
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
  deliveries: HarnessDeliveries = {},
): FileArtifact[] {
  return tools.flatMap((tool) => {
    if (!tool.commands || !surfaceEnabled(deliveries, tool, "commands")) return [];
    const { dir, strategy } = tool.commands;
    return commands.map((command) => ({
      path: posix.join(dir, COMMAND_NAMING[strategy].file(command.name)),
      surface: "command-reference" as const,
      content: generateCommandReference(command.name, command.description),
      providedFor: [tool.id],
    }));
  });
}

/** Every skills directory any of `tools` reads, in first-seen order. */
export function allSkillsDirs(tools: readonly AIToolConfig[]): string[] {
  return [...new Set(tools.flatMap((t) => t.skillsDirs ?? []))];
}

/** Tools that read skills from `dir`. */
function readersOf(tools: readonly AIToolConfig[], dir: string): AIToolConfig[] {
  return tools.filter((t) => t.skillsDirs?.includes(dir));
}

/** Every k-element combination of `items`, in lexicographic index order. */
function* combinations<T>(items: readonly T[], k: number, start = 0): Generator<T[]> {
  if (k === 0) {
    yield [];
    return;
  }
  for (let i = start; i <= items.length - k; i++) {
    for (const rest of combinations(items, k - 1, i + 1)) {
      yield [items[i] as T, ...rest];
    }
  }
}

/**
 * The fewest skills directories that reach every tool in `tools` with skills
 * turned on: one pointer per directory. Claude Code + Cursor →
 * `.claude/skills` (Cursor scans it too); Codex + Cursor → `.agents/skills`;
 * Claude Code + Codex → both, as no one directory reaches both.
 *
 * Among covers of that minimum size, the one where the fewest tools see the
 * skill twice wins (Claude Code + Gemini CLI + Cursor → `.claude` + `.gemini`,
 * not `.claude` + `.agents`, which Cursor would both read). A tool sees two
 * copies only when no minimum cover avoids it (Claude Code + Codex + Cursor).
 * Remaining ties go to the directory more selected tools read, then to the
 * order tools list them (each lists its preferred directory first). The
 * registry has a handful of directories, so an exact search is cheap.
 */
export function plannedSkillsDirs(
  tools: readonly AIToolConfig[],
  deliveries: HarnessDeliveries = {},
): string[] {
  const wanting = tools.filter(
    (t) => (t.skillsDirs?.length ?? 0) > 0 && surfaceEnabled(deliveries, t, "skills"),
  );
  const seen = allSkillsDirs(wanting);
  const candidates = [...seen].sort(
    (a, b) => readersOf(wanting, b).length - readersOf(wanting, a).length ||
      seen.indexOf(a) - seen.indexOf(b),
  );
  const sightings = (dirs: readonly string[], t: AIToolConfig) =>
    dirs.filter((d) => t.skillsDirs?.includes(d)).length;
  for (let k = 1; k <= candidates.length; k++) {
    let best: { dirs: string[]; duplicates: number } | undefined;
    for (const dirs of combinations(candidates, k)) {
      if (!wanting.every((t) => sightings(dirs, t) > 0)) continue;
      const duplicates = wanting.reduce((n, t) => n + sightings(dirs, t) - 1, 0);
      // Strictly fewer only: the first cover found keeps the earlier tie-breaks.
      if (!best || duplicates < best.duplicates) best = { dirs, duplicates };
    }
    if (best) {
      return [...best.dirs].sort((a, b) => seen.indexOf(a) - seen.indexOf(b));
    }
  }
  return [];
}

/** The skill pointers that reach every tool in `tools` with skills turned on. */
export function planSkillPointers(
  tools: readonly AIToolConfig[],
  skill: string,
  deliveries: HarnessDeliveries = {},
): FileArtifact[] {
  return plannedSkillsDirs(tools, deliveries).map((dir) => ({
    path: skillPointerPath(dir),
    surface: "skill-pointer" as const,
    content: generateSkillPointer(skill, dir),
    providedFor: readersOf(tools, dir)
      .filter((t) => surfaceEnabled(deliveries, t, "skills"))
      .map((t) => t.id),
  }));
}

/** Every tool-directory artifact for `tools`. */
export function planToolArtifacts(
  tools: readonly AIToolConfig[],
  sources: CanonicalSources,
  deliveries: HarnessDeliveries = {},
): Artifact[] {
  return [
    ...planCommandReferences(tools, sources.commands, deliveries),
    ...planSkillPointers(tools, sources.skill, deliveries),
    ...planRegistrations(tools, deliveries),
  ];
}

/** One registration per tool whose team chose its package. */
export function planRegistrations(
  tools: readonly AIToolConfig[],
  deliveries: HarnessDeliveries = {},
): RegistrationArtifact[] {
  return tools.flatMap((tool) =>
    tool.package && usesPackage(deliveries, tool)
      ? [
          {
            path: tool.package.registration.path,
            surface: "package-registration" as const,
            add: tool.package.registration.add,
            providedFor: [tool.id],
          },
        ]
      : [],
  );
}

/** The settings text parsed as a JSON object, `{}` when absent or blank, or undefined when OCR must not edit it. */
function settingsObject(existing: string | undefined): Record<string, unknown> | undefined {
  if (existing === undefined || existing.replace(/^\uFEFF/, "").trim() === "") return {};
  const parsed = parseJson(existing);
  return isRecord(parsed) ? parsed : undefined;
}

/** The indentation the file already uses (first indented line), else two spaces. */
function detectIndent(text: string | undefined): string {
  return /^([ \t]+)\S/m.exec(text ?? "")?.[1] ?? "  ";
}

/**
 * The settings file with the registration's missing keys added, or
 * undefined when `existing` is not a JSON object of objects OCR can safely
 * edit (left to its owner; a `null` counts as not an object). Values already
 * set, including `false`, are never changed. When nothing is missing the file
 * is returned as is, so it is not rewritten. A rewrite keeps the file's
 * indentation, line endings and byte-order mark.
 */
export function mergeSettings(
  existing: string | undefined,
  add: SettingsRegistration["add"],
): string | undefined {
  const settings = settingsObject(existing);
  if (settings === undefined) return undefined;
  let changed = false;
  const merged: Record<string, unknown> = { ...settings };
  for (const [key, entries] of Object.entries(add)) {
    const current = key in merged ? merged[key] : {};
    if (!isRecord(current)) return undefined;
    const next = { ...current };
    for (const [subKey, value] of Object.entries(entries)) {
      if (!(subKey in next)) {
        next[subKey] = value;
        changed = true;
      }
    }
    merged[key] = next;
  }
  if (!changed && existing !== undefined) return existing;
  const eol = existing?.includes("\r\n") ? "\r\n" : "\n";
  const bom = existing?.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = JSON.stringify(merged, null, detectIndent(existing)) + "\n";
  return bom + body.replace(/\n/g, eol);
}

/** Does the settings text still carry every entry of the registration, as OCR adds them? */
export function registrationPresent(
  existing: string | undefined,
  add: SettingsRegistration["add"],
): boolean {
  const settings = settingsObject(existing);
  if (!settings) return false;
  return Object.entries(add).every(([key, entries]) => {
    const current = settings[key];
    return (
      isRecord(current) &&
      Object.entries(entries).every(
        ([subKey, value]) => JSON.stringify(current[subKey]) === JSON.stringify(value),
      )
    );
  });
}
