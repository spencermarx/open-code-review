/**
 * Detect the OCR Claude Code plugin. When it is enabled, Claude Code already
 * has the `ocr` skill and the `/ocr:*` commands from the plugin, so the
 * project skill pointer and command references would only duplicate them.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SurfaceToggles } from "./install-plan.js";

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
 * Is the OCR plugin enabled for this project? Claude Code's precedence
 * applies: `.claude/settings.local.json` over `.claude/settings.json` over
 * the user's `~/.claude/settings.json`.
 */
export function isOcrPluginEnabled(
  targetDir: string,
  homeDir: string = homedir(),
): boolean {
  return (
    (enabledIn(join(targetDir, ".claude", "settings.local.json")) ??
      enabledIn(join(targetDir, ".claude", "settings.json")) ??
      enabledIn(join(homeDir, ".claude", "settings.json"))) === true
  );
}

/** The Claude Code override saved when the plugin is detected. */
export const PLUGIN_OVERRIDE: SurfaceToggles = { skills: false, commands: false };
