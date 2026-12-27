/**
 * Detect the OCR Claude Code plugin. When it is enabled, Claude Code already
 * has the `ocr` skill and the `/ocr:*` commands from the plugin, so the
 * project skill pointer and command references would only duplicate them.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AIToolConfig } from "./config.js";
import type { SurfaceToggles, ToolOverrides } from "./install-plan.js";

/** `enabledPlugins` key of the OCR plugin: `<plugin>@<marketplace>`. */
export const OCR_PLUGIN_KEY = "ocr@aclarify";

/** The plugin's value in one settings file, or undefined if it is not set there. */
function enabledIn(path: string): boolean | undefined {
  try {
    const settings: unknown = JSON.parse(readFileSync(path, "utf-8"));
    if (typeof settings !== "object" || settings === null) return undefined;
    const plugins = (settings as { enabledPlugins?: unknown }).enabledPlugins;
    if (typeof plugins !== "object" || plugins === null) return undefined;
    const value = (plugins as Record<string, unknown>)[OCR_PLUGIN_KEY];
    return typeof value === "boolean" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The settings file that enables the OCR plugin for this project, or
 * undefined. Claude Code's precedence applies: `.claude/settings.local.json`
 * over `.claude/settings.json` over the user's `~/.claude/settings.json`; a
 * higher file that sets it `false` turns it off.
 */
export function ocrPluginSource(
  targetDir: string,
  homeDir: string = homedir(),
): string | undefined {
  const files = [
    { path: join(targetDir, ".claude", "settings.local.json"), label: ".claude/settings.local.json" },
    { path: join(targetDir, ".claude", "settings.json"), label: ".claude/settings.json" },
    { path: join(homeDir, ".claude", "settings.json"), label: "~/.claude/settings.json" },
  ];
  for (const file of files) {
    const value = enabledIn(file.path);
    if (value !== undefined) return value ? file.label : undefined;
  }
  return undefined;
}

/** Is the OCR plugin enabled for this project? See `ocrPluginSource`. */
export function isOcrPluginEnabled(
  targetDir: string,
  homeDir: string = homedir(),
): boolean {
  return ocrPluginSource(targetDir, homeDir) !== undefined;
}

/** The Claude Code surfaces the plugin provides, so OCR skips them. */
export const PLUGIN_OVERRIDE: SurfaceToggles = { skills: false, commands: false };

export type EffectiveOverrides = {
  overrides: ToolOverrides;
  /** Settings file that enabled the plugin, when detection applied this run. */
  pluginSource?: string;
};

/**
 * Overrides for this run. Plugin state is per machine (it may come from the
 * user's own settings), so it is detected on every run and never saved into
 * the shared `.ocr/cli-config.json`. A saved `toolOverrides.claude` is an
 * explicit choice and wins over detection.
 */
export function effectiveOverrides(
  targetDir: string,
  saved: ToolOverrides,
  tools: readonly AIToolConfig[],
  homeDir: string = homedir(),
): EffectiveOverrides {
  if (saved.claude !== undefined || !tools.some((t) => t.id === "claude")) {
    return { overrides: saved };
  }
  const pluginSource = ocrPluginSource(targetDir, homeDir);
  return pluginSource
    ? { overrides: { ...saved, claude: PLUGIN_OVERRIDE }, pluginSource }
    : { overrides: saved };
}

/** The user-facing note for a run where the plugin was detected. */
export function pluginNote(pluginSource: string): string[] {
  return [
    `OCR Claude Code plugin enabled in ${pluginSource} — skipping the project skill and commands for Claude Code.`,
    'To install them anyway, set "toolOverrides": { "claude": { "skills": true, "commands": true } } in .ocr/cli-config.json.',
  ];
}
