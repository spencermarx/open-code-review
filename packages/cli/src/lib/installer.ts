import {
  existsSync,
  mkdirSync,
  cpSync,
  writeFileSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  rmdirSync,
  statSync,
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
  plannedSkillsDirs,
  planToolArtifacts,
  allSkillsDirs,
  type Artifact,
  type CanonicalCommand,
  type CanonicalSources,
  type HarnessDeliveries,
  hasMarkerLine,
  mergeSettings,
  sameContent,
  surfaceEnabled,
  SURFACE_MARKER,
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
  /** Already on disk with the planned content (line endings aside); not rewritten. */
  unchanged: Artifact[];
  /** Left alone because a file without the surface's OCR marker is in the way. */
  foreign: Artifact[];
  failed: { artifact: Artifact; error: string }[];
};

/** A file's text, or undefined when it is missing or unreadable. */
function currentContent(path: string): string | undefined {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return undefined;
  }
}

/**
 * The content the artifact should have given what is on disk, or undefined
 * when the file there is not OCR's to change: a command reference or pointer
 * without OCR's marker line, or settings that are not a JSON object.
 */
function renderArtifact(artifact: Artifact, existing: string | undefined): string | undefined {
  if (artifact.surface === "package-registration") {
    return mergeSettings(existing, artifact.add);
  }
  return existing !== undefined && !hasMarkerLine(existing, SURFACE_MARKER[artifact.surface])
    ? undefined
    : artifact.content;
}

/** The artifact's path holds a file OCR may not change, so it is left alone. */
function isForeign(targetDir: string, artifact: Artifact): boolean {
  return renderArtifact(artifact, currentContent(join(targetDir, artifact.path))) === undefined;
}

/**
 * The one writer for plan artifacts. It writes only files whose content
 * changed, so re-running on an unchanged project touches nothing, and it
 * never replaces a file that lacks the OCR marker for its surface.
 */
export function applyPlan(
  targetDir: string,
  artifacts: readonly Artifact[],
): ApplyPlanResult {
  const result: ApplyPlanResult = { written: [], unchanged: [], foreign: [], failed: [] };
  for (const artifact of artifacts) {
    const dest = join(targetDir, artifact.path);
    const existing = currentContent(dest);
    const content = renderArtifact(artifact, existing);
    if (content === undefined) {
      result.foreign.push(artifact);
      continue;
    }
    try {
      if (existing !== undefined && sameContent(existing, content)) {
        result.unchanged.push(artifact);
        continue;
      }
      ensureDir(dirname(dest));
      writeFileSync(dest, content);
      result.written.push(artifact);
    } catch (err) {
      const error = err instanceof Error ? err.message : "unknown error";
      result.failed.push({ artifact, error });
    }
  }
  return result;
}

/** Install the full commands to the central `.ocr/commands/`. */
function installCentralCommands(commandsSource: string, targetDir: string): boolean {
  const centralCommandsDir = join(targetDir, ".ocr", "commands");
  ensureDir(centralCommandsDir);
  try {
    return readdirSync(commandsSource)
      .filter((f) => f.endsWith(".md"))
      .every((file) =>
        copyFileSafe(
          join(commandsSource, file),
          join(centralCommandsDir, normalizeCommandName(file)),
        ),
      );
  } catch {
    return false;
  }
}

/** The canonical commands and skill the plan points into. */
export function loadCanonicalSources(): CanonicalSources {
  const agentsPath = getAgentsPackagePath();
  return {
    commands: loadCanonicalCommands(join(agentsPath, "commands")),
    skill: readFileSync(join(agentsPath, "skills", "ocr", "SKILL.md"), "utf-8"),
  };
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

/** Pointer paths the plan writes for `tools`. */
export function plannedSkillPointers(
  tools: AIToolConfig[],
  deliveries: HarnessDeliveries = {},
): string[] {
  return plannedSkillsDirs(tools, deliveries).map(skillPointerPath);
}

/** A planned pointer path exists and OCR did not write it, so it is left alone. */
export function isForeignSkillPointer(targetDir: string, relPath: string): boolean {
  const path = join(targetDir, relPath);
  return existsSync(path) && !isManagedSkillPointer(path);
}

export type SkillPointerInstallResult = {
  written: string[];
  /** Pointers that exist (written now or unchanged) and so reach their tools. */
  reached: string[];
  /** Problems that left a pointer unwritten. Never fails a tool's install. */
  warnings: string[];
};

/** Pointer lines for the user: written paths, and warnings for the rest. */
function pointerOutcome(applied: ApplyPlanResult): SkillPointerInstallResult {
  const isPointer = (a: Artifact) => a.surface === "skill-pointer";
  return {
    written: applied.written.filter(isPointer).map((a) => a.path),
    reached: [...applied.written, ...applied.unchanged].filter(isPointer).map((a) => a.path),
    warnings: [
      ...applied.foreign.map((a) =>
        a.surface === "package-registration"
          ? `${a.path} is not a JSON object OCR can edit — left untouched. Register the package there by hand.`
          : isPointer(a)
            ? `${a.path} exists and was not written by OCR — left untouched. Remove or rename it to install the OCR skill pointer.`
            : `${a.path} exists and was not written by OCR — left untouched.`,
      ),
      ...applied.failed
        .filter(({ artifact }) => artifact.surface !== "command-reference")
        .map(({ artifact, error }) =>
          isPointer(artifact)
            ? `Could not write the OCR skill pointer ${artifact.path}: ${error}`
            : `Could not register the package in ${artifact.path}: ${error}`,
        ),
    ],
  };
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

/** Which canonical `.ocr/` content an install refreshes. */
export type CanonicalScope = { skills: boolean; commands: boolean };

export type CanonicalInstallResult = {
  success: boolean;
  error?: string;
  warnings: string[];
};

/**
 * Install the canonical source into `.ocr/` once: skills (preserving the
 * user's config and reviewers), reviewer metadata and the full commands.
 * Every tool's pointers defer to these files.
 */
export function installCanonical(
  targetDir: string,
  scope: CanonicalScope = { skills: true, commands: true },
): CanonicalInstallResult {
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

  if (scope.commands && !installCentralCommands(commandsSource, targetDir)) {
    return { success: false, error: "Failed to install OCR commands to .ocr/commands", warnings };
  }
  if (!scope.skills) {
    return { success: true, warnings };
  }

  // Install skills to .ocr/skills/
  const skillsOk = copyDirSafe(ocrSkillsSource, ocrSkillsDest);

  if (!skillsOk) {
    return { success: false, error: "Failed to install OCR skills to .ocr/", warnings };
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

  return { success: true, warnings };
}

export type InstallToolsOptions = {
  /** Surfaces to refresh; both by default. `--inject` is handled by the injector. */
  scope?: CanonicalScope;
  /** The team's saved delivery per harness. */
  deliveries?: HarnessDeliveries;
};

export type InstallToolsResult = {
  results: InstallResult[];
  pointers: SkillPointerInstallResult;
  /** Warnings not tied to one tool (preservation, reviewer metadata). */
  warnings: string[];
  /** Settings files where a package registration was written this run. */
  registered: string[];
  /** The tool-directory plan that was applied. */
  plan: Artifact[];
};

/**
 * Install OCR for `tools` from one plan: the canonical `.ocr/` content once,
 * then every command reference and skill pointer the plan lists. A tool fails
 * only when the canonical install or its own command references fail; a
 * pointer problem is a warning.
 */
export function installTools(
  targetDir: string,
  tools: AIToolConfig[],
  options: InstallToolsOptions = {},
): InstallToolsResult {
  const scope = options.scope ?? { skills: true, commands: true };
  const deliveries = options.deliveries ?? {};
  const fail = (error: string, warnings: string[] = []): InstallToolsResult => ({
    results: tools.map((tool) => ({ tool, success: false, error })),
    pointers: { written: [], reached: [], warnings: [] },
    warnings,
    registered: [],
    plan: [],
  });

  const canonical = installCanonical(targetDir, scope);
  if (!canonical.success) {
    return fail(canonical.error ?? "Failed to install OCR", canonical.warnings);
  }

  let plan: Artifact[];
  try {
    plan = planForScope(tools, loadCanonicalSources(), deliveries, scope);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown error";
    return fail(`Could not read the packaged OCR sources: ${msg}`, canonical.warnings);
  }

  const applied = applyPlan(targetDir, plan);
  const results = tools.map((tool): InstallResult => {
    const failedRef = applied.failed.some(
      ({ artifact }) =>
        artifact.surface === "command-reference" && artifact.providedFor.includes(tool.id),
    );
    return failedRef
      ? { tool, success: false, error: `Failed to install OCR commands to ${tool.commands?.dir}` }
      : { tool, success: true };
  });
  const registered = applied.written
    .filter((a) => a.surface === "package-registration")
    .map((a) => a.path);
  return { results, pointers: pointerOutcome(applied), warnings: canonical.warnings, registered, plan };
}

/** Some existing ancestor of `path` (below `root`) is a file, so nothing can be written there. */
function blockedByFile(root: string, path: string): boolean {
  for (let dir = dirname(path); dir.length > root.length; dir = dirname(dir)) {
    try {
      if (!statSync(dir).isDirectory()) return true;
    } catch {
      // Missing: keep walking up.
    }
  }
  return false;
}

/**
 * Dry-run lines for a plan, from the same artifacts the real run writes:
 * command references grouped by directory, each skill pointer on its own.
 */
export function describePlan(targetDir: string, plan: readonly Artifact[]): string[] {
  const status = (a: Artifact) => {
    const path = join(targetDir, a.path);
    if (isForeign(targetDir, a)) return "foreign";
    if (blockedByFile(targetDir, path)) return "blocked";
    const existing = currentContent(path);
    const content = renderArtifact(a, existing);
    return existing !== undefined && content !== undefined && sameContent(existing, content)
      ? "unchanged"
      : "changed";
  };
  const lines: string[] = [];
  const groups = new Map<string, Artifact[]>();
  for (const a of plan.filter((a) => a.surface === "command-reference")) {
    const dir = a.path.slice(0, a.path.lastIndexOf("/") + 1);
    groups.set(dir, [...(groups.get(dir) ?? []), a]);
  }
  for (const [dir, refs] of groups) {
    const changed = refs.filter((a) => status(a) === "changed").length;
    const foreign = refs.filter((a) => status(a) === "foreign").length;
    const kept = foreign > 0 ? `, ${foreign} not written by OCR — left untouched` : "";
    lines.push(`${dir} (${refs.length} command references, ${changed} to write${kept})`);
  }
  for (const a of plan.filter((a) => a.surface === "skill-pointer")) {
    const note = {
      foreign: "not written by OCR — will be left untouched",
      blocked: "cannot be written: a file is in the way",
      unchanged: "skill pointer, unchanged",
      changed: "skill pointer",
    }[status(a)];
    lines.push(`${a.path} (${note})`);
  }
  for (const a of plan.filter((a) => a.surface === "package-registration")) {
    const note = {
      foreign: "not a JSON object OCR can edit — will be left untouched",
      blocked: "cannot be written: a file is in the way",
      unchanged: "package registered, unchanged",
      changed: "registers the package",
    }[status(a)];
    lines.push(`${a.path} (${note})`);
  }
  return lines;
}

/** The tool-directory plan, filtered to the surfaces in `scope`. */
export function planForScope(
  tools: AIToolConfig[],
  sources: CanonicalSources,
  deliveries: HarnessDeliveries,
  scope: CanonicalScope,
): Artifact[] {
  // A registration stands in for both surfaces, so either one keeps it.
  const inScope = { "command-reference": scope.commands, "skill-pointer": scope.skills,
    "package-registration": scope.commands || scope.skills };
  return planToolArtifacts(tools, sources, deliveries).filter((a) => inScope[a.surface]);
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
    const ownDir = tool.skillsDirs?.[0];
    if (!tool.commands && ownDir) {
      try {
        return readdirSync(join(targetDir, ownDir), {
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
      return (tool.skillsDirs ?? []).some((dir) =>
        isManagedSkillPointer(join(targetDir, skillPointerPath(dir))),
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
  const coveredDirs = new Set(allSkillsDirs(adopted));
  return tools.filter(
    (tool) =>
      adopted.includes(tool) ||
      (tool.commands === undefined &&
        configured.has(tool.id) &&
        !(tool.skillsDirs ?? []).some((dir) => coveredDirs.has(dir))),
  );
}

/**
 * OCR-managed pointers in any registry skills directory that no selected tool
 * needs: not among the pointers that now reach the selection (`reached`), and
 * not the last pointer a selected tool can still read. The second rule keeps
 * a pointer when the planned replacement for some tool is a foreign file or
 * could not be written. Reported, and removed only by `ocr update --prune`.
 */
export function findStaleSkillPointers(
  targetDir: string,
  registry: readonly AIToolConfig[],
  selected: readonly AIToolConfig[],
  deliveries: HarnessDeliveries,
  reached: readonly string[],
): string[] {
  const unreached = selected.filter(
    (t) =>
      surfaceEnabled(deliveries, t, "skills") &&
      (t.skillsDirs?.length ?? 0) > 0 &&
      !(t.skillsDirs ?? []).some((dir) => reached.includes(skillPointerPath(dir))),
  );
  const stillNeeded = new Set(allSkillsDirs(unreached).map(skillPointerPath));
  return allSkillsDirs(registry)
    .map(skillPointerPath)
    .filter((relPath) => !reached.includes(relPath) && !stillNeeded.has(relPath))
    .filter((relPath) => isManagedSkillPointer(join(targetDir, relPath)));
}

/**
 * Pointers a dry run expects to reach the selection: the planned ones that
 * are not blocked by a foreign file.
 */
export function expectedReachedPointers(
  targetDir: string,
  plan: readonly Artifact[],
): string[] {
  return plan
    .filter((a) => a.surface === "skill-pointer" && !isForeign(targetDir, a))
    .map((a) => a.path);
}

export type SupersededCommands = { dir: string; packageName: string };

/**
 * Command-reference directories of selected tools whose chosen package now
 * provides the commands, but that still hold OCR's references.
 */
export function supersededCommandDirs(
  targetDir: string,
  selected: readonly AIToolConfig[],
  deliveries: HarnessDeliveries,
): SupersededCommands[] {
  return detectConfiguredTools(
    targetDir,
    selected.filter((t) => t.commands && !surfaceEnabled(deliveries, t, "commands")),
  ).flatMap((t) =>
    t.commands && t.package ? [{ dir: t.commands.dir, packageName: t.package.name }] : [],
  );
}

/** User-facing lines for stale pointers, so init and update share one copy. */
export function formatStalePointerWarnings(paths: string[]): string[] {
  return paths.map(
    (path) =>
      `${path} is an OCR skill pointer no selected tool needs — run \`ocr update --prune\` to remove it`,
  );
}

/** User-facing lines for OCR command references a package now provides. */
export function formatSupersededCommandWarnings(dirs: readonly SupersededCommands[]): string[] {
  return dirs.map(
    ({ dir, packageName }) =>
      `${dir} still holds OCR command references that ${packageName} now provides — delete OCR's files there if unwanted`,
  );
}

/**
 * Delete stale OCR-managed pointers and their then-empty `ocr/` directory. A
 * file without the marker line is never deleted.
 */
export function pruneSkillPointers(targetDir: string, paths: readonly string[]): {
  removed: string[];
  warnings: string[];
} {
  const removed: string[] = [];
  const warnings: string[] = [];
  for (const relPath of paths) {
    const path = join(targetDir, relPath);
    if (!isManagedSkillPointer(path)) continue;
    try {
      unlinkSync(path);
      removed.push(relPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown error";
      warnings.push(`Could not remove ${relPath}: ${msg}`);
      continue;
    }
    try {
      if (readdirSync(dirname(path)).length === 0) rmdirSync(dirname(path));
    } catch {
      // A leftover empty directory is harmless.
    }
  }
  return { removed, warnings };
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
