import {
  existsSync,
  mkdirSync,
  cpSync,
  writeFileSync,
  readdirSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import {
  skillPointerPath,
  SKILL_POINTER_MARKER,
  type AIToolConfig,
} from "./config.js";
import {
  COMMAND_NAMING,
  extractDescription,
  normalizeCommandName,
  planCommandReferences,
  planSkillPointers,
  plannedSkillsDirs,
  type Artifact,
  type CanonicalCommand,
} from "./install-plan.js";

export { generateSkillPointer } from "./install-plan.js";
import { ensureGitignore } from "./gitignore.js";
import type { ReviewersMeta, ReviewerMeta, ReviewerTier } from "@open-code-review/persistence/state";
import { parseTeamConfigYaml } from "@open-code-review/config/team-config";
import { defaultIconFor } from "@open-code-review/platform";

const require = createRequire(import.meta.url);

export type InstallResult = {
  tool: AIToolConfig;
  success: boolean;
  error?: string;
  warnings?: string[];
};

function ensureDir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

function getAgentsPackagePath(): string {
  try {
    const agentsPath = require.resolve("@open-code-review/agents/package.json");
    return dirname(agentsPath);
  } catch {
    const localPath = join(process.cwd(), "packages", "agents");
    if (existsSync(localPath)) {
      return localPath;
    }
    throw new Error(
      "Could not find @open-code-review/agents package. Run from OCR repo or install the package.",
    );
  }
}

function copyDirSafe(src: string, dest: string): boolean {
  try {
    ensureDir(dirname(dest));
    cpSync(src, dest, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function copyFileSafe(src: string, dest: string): boolean {
  try {
    ensureDir(dirname(dest));
    const content = readFileSync(src);
    writeFileSync(dest, content);
    return true;
  } catch {
    return false;
  }
}

/** The packaged commands, as the plan's canonical command list. */
function loadCanonicalCommands(commandsSource: string): CanonicalCommand[] {
  return readdirSync(commandsSource)
    .filter((f) => f.endsWith(".md"))
    .map((file) => ({
      name: normalizeCommandName(file),
      description: extractDescription(
        readFileSync(join(commandsSource, file), "utf-8"),
      ),
    }));
}

export type ApplyPlanResult = {
  written: Artifact[];
  /** Skill pointers left alone because a file OCR did not write is in the way. */
  foreign: Artifact[];
  failed: { artifact: Artifact; error: string }[];
};

/**
 * The one writer for plan artifacts. A skill pointer never replaces a
 * `SKILL.md` OCR did not write; command references are OCR-owned paths.
 */
export function applyPlan(
  targetDir: string,
  artifacts: readonly Artifact[],
): ApplyPlanResult {
  const result: ApplyPlanResult = { written: [], foreign: [], failed: [] };
  for (const artifact of artifacts) {
    if (
      artifact.surface === "skill-pointer" &&
      isForeignSkillPointer(targetDir, artifact.path)
    ) {
      result.foreign.push(artifact);
      continue;
    }
    try {
      const dest = join(targetDir, artifact.path);
      ensureDir(dirname(dest));
      writeFileSync(dest, artifact.content);
      result.written.push(artifact);
    } catch (err) {
      const error = err instanceof Error ? err.message : "unknown error";
      result.failed.push({ artifact, error });
    }
  }
  return result;
}

/**
 * Install commands to central .ocr/commands/ and create references in tool directories
 * - Central: .ocr/commands/review.md (full command)
 * - Tool refs: .claude/commands/ocr/review.md (pointer to central)
 */
function installCommandsForTool(
  tool: AIToolConfig,
  commandsSource: string,
  targetDir: string,
): boolean {
  const centralCommandsDir = join(targetDir, ".ocr", "commands");
  ensureDir(centralCommandsDir);

  try {
    const commandFiles = readdirSync(commandsSource).filter((f) =>
      f.endsWith(".md"),
    );

    for (const file of commandFiles) {
      const centralPath = join(centralCommandsDir, normalizeCommandName(file));
      if (!copyFileSafe(join(commandsSource, file), centralPath)) {
        return false;
      }
    }

    // Targets without a commands dir (e.g. `agents`) get only the central copies.
    const refs = planCommandReferences([tool], loadCanonicalCommands(commandsSource));
    return applyPlan(targetDir, refs).failed.length === 0;
  } catch {
    return false;
  }
}

/** Is the file at `path` an OCR-generated skill pointer (has the marker line)? */
export function isManagedSkillPointer(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    return readFileSync(path, "utf-8")
      .split(/\r?\n/)
      .includes(SKILL_POINTER_MARKER);
  } catch {
    return false;
  }
}

/** Distinct pointer paths the given tools install, in registry order. */
export function plannedSkillPointers(tools: AIToolConfig[]): string[] {
  return plannedSkillsDirs(tools).map(skillPointerPath);
}

/** A planned pointer path exists and OCR did not write it, so it is left alone. */
export function isForeignSkillPointer(targetDir: string, relPath: string): boolean {
  const path = join(targetDir, relPath);
  return existsSync(path) && !isManagedSkillPointer(path);
}

export type SkillPointerInstallResult = {
  written: string[];
  /** Problems that left a pointer unwritten. Never fails a tool's install. */
  warnings: string[];
};

/**
 * Write one pointer per distinct skills directory of `tools`. The pointer is
 * a per-directory artifact shared by several tools, so it is installed once,
 * after the per-tool installs, and a problem with it is a warning: the tools'
 * commands and instruction files are unaffected. A `SKILL.md` OCR did not
 * write is left untouched.
 */
export function installSkillPointers(
  targetDir: string,
  tools: AIToolConfig[],
): SkillPointerInstallResult {
  const result: SkillPointerInstallResult = { written: [], warnings: [] };
  if (plannedSkillsDirs(tools).length === 0) return result;

  let artifacts: Artifact[];
  try {
    const sourcePath = join(getAgentsPackagePath(), "skills", "ocr", "SKILL.md");
    artifacts = planSkillPointers(tools, readFileSync(sourcePath, "utf-8"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown error";
    result.warnings.push(`Could not read the packaged OCR SKILL.md: ${msg}`);
    return result;
  }

  const applied = applyPlan(targetDir, artifacts);
  result.written = applied.written.map((a) => a.path);
  for (const artifact of applied.foreign) {
    result.warnings.push(
      `${artifact.path} exists and was not written by OCR — left untouched. Remove or rename it to install the OCR skill pointer.`,
    );
  }
  for (const { artifact, error } of applied.failed) {
    result.warnings.push(
      `Could not write the OCR skill pointer ${artifact.path}: ${error}`,
    );
  }
  return result;
}

// ── Built-in reviewer metadata for static generation ──
//
// The reviewer→icon mapping lives in `@open-code-review/platform`
// (`defaultIconFor`) so the CLI and dashboard share one source of truth.

const HOLISTIC_IDS = new Set(["architect", "fullstack", "reliability", "staff-engineer", "principal"]);
const SPECIALIST_IDS = new Set([
  "frontend", "backend", "infrastructure", "performance", "accessibility",
  "data", "devops", "dx", "mobile", "security", "quality", "testing", "ai", "docs-writer",
]);
const PERSONA_IDS = new Set([
  "martin-fowler", "kent-beck", "john-ousterhout", "anders-hejlsberg",
  "vladimir-khorikov", "kent-dodds", "tanner-linsley", "kamil-mysliwiec",
  "sandi-metz", "rich-hickey",
]);

function classifyTier(id: string): ReviewerTier {
  if (PERSONA_IDS.has(id)) return "persona";
  if (HOLISTIC_IDS.has(id)) return "holistic";
  if (SPECIALIST_IDS.has(id)) return "specialist";
  return "custom";
}

function extractReviewerName(content: string): string {
  const match = content.match(/^#\s+(.+?)(?:\s+—\s+Reviewer|\s+Reviewer)\s*$/m);
  if (match?.[1]) return match[1];
  const titleMatch = content.match(/^#\s+(.+)$/m);
  return titleMatch?.[1]?.replace(/\s*Reviewer\s*$/, "").trim() ?? "Unknown";
}

function extractReviewerDescription(content: string): string {
  // First non-heading, non-blockquote paragraph
  const lines = content.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(">")) continue;
    if (trimmed.startsWith("You are a **") || trimmed.startsWith("You are reviewing")) {
      return trimmed.replace(/\*\*/g, "").replace(/^You are a /, "").replace(/^You are reviewing code through the lens of .*?\.\s*/, "").trim();
    }
  }
  return "";
}

function extractFocusAreas(content: string): string[] {
  const areas: string[] = [];
  const focusMatch = content.match(/## Your Focus Areas\n([\s\S]*?)(?=\n##|\n---|\z)/);
  if (focusMatch?.[1]) {
    const bullets = focusMatch[1].match(/- \*\*(.+?)\*\*/g);
    if (bullets) {
      for (const b of bullets) {
        const m = b.match(/- \*\*(.+?)\*\*/);
        if (m?.[1]) areas.push(m[1]);
      }
    }
  }
  return areas;
}

function extractPersonaFields(content: string): { known_for?: string; philosophy?: string } {
  const knownMatch = content.match(/>\s*\*\*Known for\*\*:\s*(.+)/);
  const philMatch = content.match(/>\s*\*\*Philosophy\*\*:\s*([\s\S]*?)(?=\n(?!>)|\n\n)/);

  const result: { known_for?: string; philosophy?: string } = {};
  if (knownMatch?.[1]) result.known_for = knownMatch[1].trim();
  if (philMatch?.[1]) {
    result.philosophy = philMatch[1]
      .split("\n")
      .map((l) => l.replace(/^>\s*/, "").trim())
      .join(" ")
      .trim();
  }
  return result;
}

export function generateReviewersMeta(
  reviewersDir: string,
  configPath: string,
): ReviewersMeta | null {
  if (!existsSync(reviewersDir)) return null;

  const files = readdirSync(reviewersDir).filter((f) => f.endsWith(".md"));
  if (files.length === 0) return null;

  // Read default_team from config via the shared three-form parser.
  // The parser handles all three schema forms (number / object / array of
  // instances) and is the single source of truth for `default_team` reads.
  const defaultTeamIds = new Set<string>();
  if (existsSync(configPath)) {
    try {
      const configContent = readFileSync(configPath, "utf-8");
      const { team } = parseTeamConfigYaml(configContent);
      for (const inst of team) {
        defaultTeamIds.add(inst.persona);
      }
    } catch {
      // Ignore config parse errors — `is_default` is best-effort metadata.
    }
  }

  const reviewers: ReviewerMeta[] = [];
  for (const file of files) {
    const id = file.replace(/\.md$/, "");
    try {
      const content = readFileSync(join(reviewersDir, file), "utf-8");
      const tier = classifyTier(id);
      const isBuiltin = HOLISTIC_IDS.has(id) || SPECIALIST_IDS.has(id) || PERSONA_IDS.has(id);

      const reviewer: ReviewerMeta = {
        id,
        name: extractReviewerName(content),
        tier,
        icon: defaultIconFor(id, tier),
        description: extractReviewerDescription(content),
        focus_areas: extractFocusAreas(content),
        is_default: defaultTeamIds.has(id),
        is_builtin: isBuiltin,
      };

      if (tier === "persona") {
        const persona = extractPersonaFields(content);
        if (persona.known_for) reviewer.known_for = persona.known_for;
        if (persona.philosophy) reviewer.philosophy = persona.philosophy;
      }

      reviewers.push(reviewer);
    } catch {
      // Skip unreadable files
    }
  }

  return {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    reviewers,
  };
}

export function installForTool(
  tool: AIToolConfig,
  targetDir: string,
): InstallResult {
  const agentsPath = getAgentsPackagePath();
  // Skills are now at skills/ocr/ for Claude Code plugin compatibility
  const ocrSkillsSource = join(agentsPath, "skills", "ocr");
  const commandsSource = join(agentsPath, "commands");

  const ocrDir = join(targetDir, ".ocr");
  const ocrSkillsDest = join(ocrDir, "skills");

  ensureDir(ocrDir);
  ensureDir(join(ocrDir, "sessions"));

  ensureGitignore(ocrDir);

  // Preserve user-customized config.yaml if it exists
  const configPath = join(ocrDir, "config.yaml");
  let existingConfig: Buffer | null = null;
  if (existsSync(configPath)) {
    try {
      existingConfig = readFileSync(configPath);
    } catch {
      // Ignore read errors - will use fresh template
    }
  }

  // Preserve existing reviewers directory (users may have customized or added reviewers)
  const reviewersDir = join(ocrSkillsDest, "references", "reviewers");
  const existingReviewers: Map<string, Buffer> = new Map();
  const warnings: string[] = [];
  if (existsSync(reviewersDir)) {
    try {
      const reviewerFiles = readdirSync(reviewersDir).filter((f) =>
        f.endsWith(".md"),
      );
      for (const file of reviewerFiles) {
        const filePath = join(reviewersDir, file);
        try {
          existingReviewers.set(file, readFileSync(filePath));
        } catch (err) {
          const msg = err instanceof Error ? err.message : "unknown error";
          warnings.push(`Could not read reviewer ${file}: ${msg}`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown error";
      warnings.push(`Could not read reviewers directory: ${msg}`);
    }
  }

  // Install skills to .ocr/skills/
  const skillsOk = copyDirSafe(ocrSkillsSource, ocrSkillsDest);

  if (!skillsOk) {
    return {
      tool,
      success: false,
      error: "Failed to install OCR skills to .ocr/",
    };
  }

  // Install config.yaml to .ocr/config.yaml (if not already customized)
  const configSource = join(ocrSkillsSource, "assets", "config.yaml");
  if (existingConfig) {
    // Restore user's customized config
    try {
      writeFileSync(configPath, existingConfig);
    } catch {
      // Ignore write errors
    }
  } else if (existsSync(configSource)) {
    // Install fresh config template
    copyFileSafe(configSource, configPath);
  }

  // Remove duplicate config.yaml from skills/assets/ (source template, not needed in target)
  const duplicateConfig = join(ocrSkillsDest, "assets", "config.yaml");
  if (existsSync(duplicateConfig)) {
    try {
      unlinkSync(duplicateConfig);
    } catch {
      // Ignore deletion errors
    }
  }

  // Restore preserved reviewers (all reviewers are preserved during updates)
  if (existingReviewers.size > 0) {
    ensureDir(reviewersDir);
    for (const [file, content] of existingReviewers) {
      try {
        writeFileSync(join(reviewersDir, file), content);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unknown error";
        warnings.push(`Could not restore reviewer ${file}: ${msg}`);
      }
    }
  }

  // Generate reviewers-meta.json for dashboard (if not already present or if reviewers changed)
  const metaPath = join(ocrDir, "reviewers-meta.json");
  try {
    const meta = generateReviewersMeta(reviewersDir, configPath);
    if (meta) {
      writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n");
    }
  } catch (err) {
    // Non-fatal — user can run /ocr:sync-reviewers manually — but surface it
    // via the warnings channel rather than swallowing it silently.
    const msg = err instanceof Error ? err.message : "unknown error";
    warnings.push(`Could not generate reviewers-meta.json: ${msg}`);
  }

  // Install commands using tool-specific strategy
  const commandsOk = installCommandsForTool(tool, commandsSource, targetDir);

  if (!commandsOk) {
    return {
      tool,
      success: false,
      error: `Failed to install OCR commands to ${tool.commands?.dir ?? ".ocr/commands"}`,
    };
  }

  return {
    tool,
    success: true,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}

/**
 * Detect which AI tools are installed based on their config directories.
 * Uses smarter detection for tools with ambiguous config directories.
 */
export function detectInstalledTools(
  targetDir: string,
  tools: AIToolConfig[],
): AIToolConfig[] {
  return tools.filter((tool) => {
    const configPath = join(targetDir, tool.configDir);

    // Special case: GitHub Copilot uses .github/ which exists in all GitHub repos
    // Check for copilot-instructions.md or .github/copilot/ as actual Copilot indicators
    if (tool.id === "github-copilot") {
      const copilotInstructions = join(
        targetDir,
        ".github",
        "copilot-instructions.md",
      );
      const copilotDir = join(targetDir, ".github", "copilot");
      const copilotCommands = join(targetDir, ".github", "commands");
      return (
        existsSync(copilotInstructions) ||
        existsSync(copilotDir) ||
        existsSync(copilotCommands)
      );
    }

    // A target without commands (e.g. `agents`) shares its root with rules
    // and subagent definitions, so only the skills directory signals intent.
    // OCR's own pointer (written for e.g. Codex) is not a signal either.
    if (!tool.commands && tool.skillsDir) {
      try {
        return readdirSync(join(targetDir, tool.skillsDir), {
          withFileTypes: true,
        }).some(
          (entry) =>
            (entry.isDirectory() || entry.isSymbolicLink()) &&
            entry.name !== "ocr" &&
            !entry.name.startsWith("."),
        );
      } catch {
        return false;
      }
    }

    return existsSync(configPath);
  });
}

/**
 * Tools that already carry an OCR install: OCR command references in the
 * tool's commands dir or, for a target without commands, an OCR-managed
 * pointer skill (a foreign `SKILL.md` without the marker does not count).
 */
export function detectConfiguredTools(
  targetDir: string,
  tools: AIToolConfig[],
): AIToolConfig[] {
  return tools.filter((tool) => {
    if (!tool.commands) {
      return (
        tool.skillsDir !== undefined &&
        isManagedSkillPointer(join(targetDir, skillPointerPath(tool.skillsDir)))
      );
    }
    const { dir, strategy } = tool.commands;
    return existsSync(
      join(targetDir, dir, COMMAND_NAMING[strategy].installedMarker),
    );
  });
}

/**
 * Which tools `ocr update` refreshes. Saved preferences from `ocr init` win.
 * Without them (legacy installs), fall back to tools that already carry an
 * OCR install, plus tools with commands whose config directory exists. A
 * target without commands is never adopted from directory presence alone
 * (`update` writes without asking): only through a pointer OCR owns that no
 * adopted tool already accounts for.
 */
export function resolveToolsToUpdate(
  targetDir: string,
  tools: AIToolConfig[],
  savedToolIds: readonly string[],
): AIToolConfig[] {
  if (savedToolIds.length > 0) {
    return tools.filter((tool) => savedToolIds.includes(tool.id));
  }
  const configured = new Set(
    detectConfiguredTools(targetDir, tools).map((t) => t.id),
  );
  const installed = new Set(
    detectInstalledTools(
      targetDir,
      tools.filter((t) => t.commands),
    ).map((t) => t.id),
  );
  const adopted = tools.filter(
    (tool) =>
      tool.commands !== undefined &&
      (configured.has(tool.id) || installed.has(tool.id)),
  );
  // An owned pointer in a shared directory cannot say which tool it was
  // written for. Adopt a command-less target only when no adopted tool
  // already accounts for that directory.
  const coveredDirs = new Set(
    adopted.flatMap((t) => (t.skillsDir ? [t.skillsDir] : [])),
  );
  return tools.filter(
    (tool) =>
      adopted.includes(tool) ||
      (tool.commands === undefined &&
        configured.has(tool.id) &&
        !(tool.skillsDir && coveredDirs.has(tool.skillsDir))),
  );
}

/**
 * OCR-managed pointer skills in skills directories that no selected tool uses
 * (e.g. Claude Code was deselected). Reported, never deleted, as with stale
 * instruction files.
 */
export function findStaleSkillPointers(
  targetDir: string,
  tools: AIToolConfig[],
  selectedToolIds: readonly string[],
): string[] {
  const selected = new Set(
    plannedSkillPointers(tools.filter((t) => selectedToolIds.includes(t.id))),
  );
  return plannedSkillPointers(tools)
    .filter((relPath) => !selected.has(relPath))
    .filter((relPath) => isManagedSkillPointer(join(targetDir, relPath)));
}

/** User-facing lines for stale pointers, so init and update share one copy. */
export function formatStalePointerWarnings(paths: string[]): string[] {
  return paths.map(
    (path) =>
      `${path} is an OCR skill pointer that no selected tool uses — delete it if unwanted`,
  );
}

/**
 * Tool ids the interactive `init` checks by default: those saved by a previous
 * `init`, so re-running with the defaults keeps them, plus tools detected in
 * the project since.
 */
export function defaultSelectedToolIds(
  targetDir: string,
  tools: AIToolConfig[],
  savedToolIds: readonly string[],
): string[] {
  const detected = new Set(detectInstalledTools(targetDir, tools).map((t) => t.id));
  return tools
    .filter((t) => savedToolIds.includes(t.id) || detected.has(t.id))
    .map((t) => t.id);
}
