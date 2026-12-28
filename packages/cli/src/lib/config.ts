import {
  hostCapabilitiesFor,
  type HostCapabilities,
} from "@open-code-review/platform";
import { claudeCodePlugin } from "./claude-plugin.js";

// Re-export so consumers (the skill via `getHostCapabilities`, tests) have one
// import surface; the canonical capability data lives in the platform kernel.
export {
  hostCapabilitiesFor,
  DEFAULT_HOST_CAPABILITIES,
  type HostCapabilities,
} from "@open-code-review/platform";

export type AIToolId =
  | "amazon-q"
  | "augment"
  | "claude"
  | "cline"
  | "codex"
  | "continue"
  | "cursor"
  | "gemini"
  | "github-copilot"
  | "kilo-code"
  | "opencode"
  | "qoder"
  | "roo-code"
  | "windsurf"
  | "agents";

/**
 * Command installation strategy:
 * - 'subdirectory': Creates `ocr/` folder with unprefixed files → `/ocr:doctor`
 * - 'flat-prefixed': Copies files with `ocr-` prefix directly → `/ocr-doctor`
 */
export type CommandStrategy = "subdirectory" | "flat-prefixed";

/**
 * How the OCR managed block is wrapped inside an instruction file:
 * - 'markdown'  → HTML-comment markers (CLAUDE.md, AGENTS.md, GEMINI.md, …)
 * - 'plaintext' → line-comment markers for non-markdown files (.windsurfrules)
 */
export type InstructionFileFormat = "markdown" | "plaintext";

/**
 * One native instruction-file target for a tool, relative to the project root.
 * `AGENTS.md` is written universally by the injector and is intentionally NOT
 * listed here — only the tool-specific file(s) that differ from AGENTS.md.
 */
export type InstructionFileTarget = {
  path: string;
  format: InstructionFileFormat;
};

/** Where a tool's OCR command reference files go, and how they are named. */
export type CommandsConfig = {
  dir: string;
  strategy: CommandStrategy;
};

/** OCR surfaces a harness package can provide in place of project files. */
export type PackageSurface = "skills" | "commands";

/**
 * Keys OCR adds to a harness's project settings file (JSON) to register its
 * package for the team: `{ topKey: { subKey: value } }`. Only missing
 * sub-keys are added; values already there are never changed.
 */
export type SettingsRegistration = {
  path: string;
  add: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
};

/**
 * A package's state on this machine for a project: enabled, installed but
 * turned off (`by` names the setting that turns it off), or not found.
 */
export type PackageStatus =
  | { state: "enabled" }
  | { state: "disabled"; by: string }
  | { state: "missing" };

/**
 * A harness's own OCR package (e.g. the Claude Code plugin). What differs
 * between harnesses is data; only the status check is behaviour, so it is
 * the one strategy function. A harness whose project settings are a JSON
 * object of objects gains package delivery by declaring one of these on its
 * registry entry, without changes to the planner.
 */
export type HarnessPackage = {
  /** The package id in the harness's own terms, e.g. `ocr@aclarify`. */
  id: string;
  /** User-facing name, e.g. "the OCR Claude Code plugin". */
  name: string;
  /** Surfaces the package provides, so OCR writes no project files for them. */
  provides: readonly PackageSurface[];
  /** Registration written to the harness's project settings. */
  registration: SettingsRegistration;
  /** Commands that install the package on a developer's machine. */
  installCommands: readonly string[];
  /** Best-effort: the package's state for `targetDir` on this machine. */
  status(targetDir: string, homeDir: string): PackageStatus;
};

export type AIToolConfig = {
  id: AIToolId;
  name: string;
  configDir: string;
  /**
   * Where the tool reads slash commands. Omitted ⇒ OCR writes no command
   * reference files for it (the full commands still go to `.ocr/commands/`).
   *
   * Omitting it also marks the entry as a target with a shared root (today
   * only `agents`, whose `.agents/` also holds rules and subagents): it is
   * pre-selected by other content in its skills directory rather than by
   * `configDir`, and a legacy `ocr update` adopts it only through a pointer
   * OCR owns that no adopted tool accounts for. See `detectInstalledTools` /
   * `resolveToolsToUpdate`.
   */
  commands?: CommandsConfig;
  /**
   * Every project skills directory the tool scans, per its vendor's docs
   * (as of 2026-12-27), preferred directory first. The planner writes the
   * fewest `<dir>/ocr/SKILL.md` pointers that reach every selected tool, so
   * listing all of them is what lets one file serve several tools. Omitted
   * until a vendor confirms support.
   */
  skillsDirs?: readonly string[];
  /**
   * The tool's NATIVE instruction file(s), beyond the universal `AGENTS.md`.
   * Omitted ⇒ the tool reads `AGENTS.md` natively (Codex, OpenCode, Cursor,
   * Amazon Q, …) and needs no extra file.
   */
  instructionFiles?: InstructionFileTarget[];
  /**
   * The harness's own OCR package, if one exists. The team chooses per tool
   * whether it delivers OCR's surfaces (`harnesses` in `.ocr/cli-config.json`).
   */
  package?: HarnessPackage;
  /**
   * The spawnable agentic CLI binary for this tool, if any. Joins this
   * install-time entry to the dashboard's runtime adapter registry. Absent for
   * editors that consume OCR skills but have no OCR-spawnable agentic CLI.
   */
  vendorBinary?: string;
};

// NOTE on splitting AIToolConfig (watch-list): the install-time fields and the
// runtime cluster (`vendorBinary`) are not a Data Clump today. Consider splitting
// when ANY of: (a) the runtime cluster grows a third field, (b) a function takes
// `Pick<AIToolConfig, 'vendorBinary' | ...>`, (c) a non-CLI package imports
// `AIToolConfig` to read a runtime field. Host capabilities are resolved by
// binary/id from the platform kernel, so the dashboard never imports this type.

export const AI_TOOLS: AIToolConfig[] = [
  {
    id: "amazon-q",
    name: "Amazon Q Developer",
    configDir: ".aws/amazonq",
    commands: { dir: ".aws/amazonq/commands", strategy: "subdirectory" },
  },
  {
    id: "augment",
    name: "Augment (Auggie)",
    configDir: ".augment",
    commands: { dir: ".augment/commands", strategy: "subdirectory" },
  },
  {
    id: "claude",
    name: "Claude Code",
    configDir: ".claude",
    commands: { dir: ".claude/commands", strategy: "subdirectory" },
    skillsDirs: [".claude/skills"],
    instructionFiles: [{ path: "CLAUDE.md", format: "markdown" }],
    package: claudeCodePlugin,
    vendorBinary: "claude",
  },
  {
    id: "cline",
    name: "Cline",
    configDir: ".cline",
    commands: { dir: ".cline/commands", strategy: "subdirectory" },
  },
  {
    id: "codex",
    name: "Codex",
    configDir: ".codex",
    commands: { dir: ".codex/commands", strategy: "subdirectory" },
    skillsDirs: [".agents/skills"],
    // Codex reads AGENTS.md natively — no extra instruction file.
    vendorBinary: "codex",
  },
  {
    id: "continue",
    name: "Continue",
    configDir: ".continue",
    commands: { dir: ".continue/commands", strategy: "subdirectory" },
  },
  {
    id: "cursor",
    name: "Cursor",
    configDir: ".cursor",
    commands: { dir: ".cursor/commands", strategy: "subdirectory" },
    skillsDirs: [".agents/skills", ".cursor/skills", ".claude/skills", ".codex/skills"],
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    configDir: ".gemini",
    commands: { dir: ".gemini/commands", strategy: "subdirectory" },
    skillsDirs: [".agents/skills", ".gemini/skills"],
    instructionFiles: [{ path: "GEMINI.md", format: "markdown" }],
    vendorBinary: "gemini",
  },
  {
    id: "github-copilot",
    name: "GitHub Copilot",
    configDir: ".github",
    commands: { dir: ".github/commands", strategy: "subdirectory" },
    skillsDirs: [".agents/skills", ".github/skills", ".claude/skills"],
    instructionFiles: [
      { path: ".github/copilot-instructions.md", format: "markdown" },
    ],
  },
  {
    id: "kilo-code",
    name: "Kilo Code",
    configDir: ".kilocode",
    commands: { dir: ".kilocode/commands", strategy: "subdirectory" },
  },
  {
    id: "opencode",
    name: "OpenCode",
    configDir: ".opencode",
    commands: { dir: ".opencode/commands", strategy: "subdirectory" },
    skillsDirs: [".agents/skills", ".opencode/skills", ".claude/skills"],
    // OpenCode reads AGENTS.md natively — no extra instruction file.
    vendorBinary: "opencode",
  },
  {
    id: "qoder",
    name: "Qoder",
    configDir: ".qoder",
    commands: { dir: ".qoder/commands", strategy: "subdirectory" },
  },
  {
    id: "roo-code",
    name: "RooCode",
    configDir: ".roo",
    commands: { dir: ".roo/commands", strategy: "subdirectory" },
  },
  {
    id: "windsurf",
    name: "Windsurf",
    configDir: ".windsurf",
    commands: { dir: ".windsurf/workflows", strategy: "flat-prefixed" },
    instructionFiles: [{ path: ".windsurfrules", format: "plaintext" }],
  },
  {
    // For agents OCR does not list that scan the vendor-neutral skills root.
    // Same id as OpenSpec's equivalent target. No commands, no extra
    // instruction file: the universal AGENTS.md is always written.
    id: "agents",
    name: "Other agents (.agents/skills)",
    configDir: ".agents",
    skillsDirs: [".agents/skills"],
  },
];

/**
 * A line in the body of every OCR-generated skill pointer, matched as a
 * whole line. It marks the file as OCR-managed: a `SKILL.md` without it
 * belongs to someone else and is never overwritten or treated as an OCR
 * install.
 */
export const SKILL_POINTER_MARKER = "This skill is managed by Open Code Review.";

/** Project-relative path of the pointer skill in a skills directory. */
export function skillPointerPath(skillsDir: string): string {
  return `${skillsDir}/ocr/SKILL.md`;
}

export function getToolById(id: AIToolId): AIToolConfig | undefined {
  return AI_TOOLS.find((tool) => tool.id === id);
}

/**
 * Resolve a host's Phase-4 capabilities, derived from the single platform
 * authority (`hostCapabilitiesFor`). Unknown/editor tools fall back to the
 * conservative default. The tool id equals the vendor binary for the spawnable
 * agentic CLIs, so this and the dashboard adapters resolve from the same table.
 */
export function getHostCapabilities(id: AIToolId): HostCapabilities {
  return hostCapabilitiesFor(id);
}

export function getToolIds(): AIToolId[] {
  return AI_TOOLS.map((tool) => tool.id);
}

export function parseToolsArg(toolsArg: string): AIToolId[] {
  if (toolsArg === "all") {
    return getToolIds();
  }

  const requestedIds = toolsArg.split(",").map((s) => s.trim().toLowerCase());
  const validIds = getToolIds();
  const result: AIToolId[] = [];

  for (const id of requestedIds) {
    if (validIds.includes(id as AIToolId)) {
      result.push(id as AIToolId);
    } else {
      throw new Error(
        `Invalid tool ID: "${id}". Valid options: ${validIds.join(", ")}`,
      );
    }
  }

  return result;
}
