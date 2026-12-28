/**
 * The Claude Code adapter's package: the OCR Claude Code plugin. When the
 * team chooses it (`harnesses.claude.delivery: "package"`), Claude Code gets
 * the `ocr` skill and the `/ocr:*` commands from the plugin, so OCR writes no
 * `.claude/skills` or `.claude/commands` files and registers the plugin in
 * the committed `.claude/settings.json` instead.
 */
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { HarnessPackage, PackageStatus } from "./config.js";
import { isRecord, parseJson } from "./json.js";

/** `enabledPlugins` key of the OCR plugin: `<plugin>@<marketplace>`. */
export const OCR_PLUGIN_KEY = "ocr@aclarify";
const MARKETPLACE = "aclarify";
const MARKETPLACE_REPO = "spencermarx/open-code-review";

function readJson(path: string): unknown {
  try {
    return parseJson(readFileSync(path, "utf-8"));
  } catch {
    return undefined;
  }
}

/** Claude Code's user config directory: `CLAUDE_CONFIG_DIR`, else `~/.claude`. */
function claudeConfigDir(homeDir: string): string {
  return process.env.CLAUDE_CONFIG_DIR || join(homeDir, ".claude");
}

/** The plugin's `enabledPlugins` value in one settings file, if it sets one. */
function enabledIn(path: string): boolean | undefined {
  const settings = readJson(path);
  const plugins = isRecord(settings) ? settings.enabledPlugins : undefined;
  const value = isRecord(plugins) ? plugins[OCR_PLUGIN_KEY] : undefined;
  return typeof value === "boolean" ? value : undefined;
}

/**
 * The plugin's enabled state for this project and the file that sets it, by
 * Claude Code's precedence: `.claude/settings.local.json` over
 * `.claude/settings.json` over the user's `settings.json`. Undefined when no
 * file sets it.
 */
export function pluginEnabledState(
  targetDir: string,
  homeDir: string,
): { enabled: boolean; file: string } | undefined {
  for (const [path, file] of [
    [join(targetDir, ".claude", "settings.local.json"), ".claude/settings.local.json"],
    [join(targetDir, ".claude", "settings.json"), ".claude/settings.json"],
    [join(claudeConfigDir(homeDir), "settings.json"), "your user settings.json"],
  ] as const) {
    const enabled = enabledIn(path);
    if (enabled !== undefined) return { enabled, file };
  }
  return undefined;
}

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** `dir` is `root` or inside it. */
function isWithin(root: string, dir: string): boolean {
  const rel = relative(canonical(root), canonical(dir));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Does Claude Code's install record list the plugin for `targetDir`: a user
 * install, or a project/local install for this directory or an ancestor? The
 * record (`installed_plugins.json` in the plugins root:
 * `CLAUDE_CODE_PLUGIN_CACHE_DIR`, else `plugins/` in the user config
 * directory) is read directly; it
 * is not a promised interface, so a miss only makes OCR print the install
 * command.
 */
export function isPluginInstalledFor(targetDir: string, homeDir: string): boolean {
  const root =
    process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR || join(claudeConfigDir(homeDir), "plugins");
  const record = readJson(join(root, "installed_plugins.json"));
  const plugins = isRecord(record) ? record.plugins : undefined;
  const installs = isRecord(plugins) ? plugins[OCR_PLUGIN_KEY] : undefined;
  if (!Array.isArray(installs)) return false;
  return installs.some(
    (install) =>
      isRecord(install) &&
      (install.scope === "user" ||
        (typeof install.projectPath === "string" &&
          isWithin(install.projectPath, targetDir))),
  );
}

export const claudeCodePlugin: HarnessPackage = {
  id: OCR_PLUGIN_KEY,
  name: "the OCR Claude Code plugin",
  provides: ["skills", "commands"],
  registration: {
    path: ".claude/settings.json",
    add: {
      enabledPlugins: { [OCR_PLUGIN_KEY]: true },
      extraKnownMarketplaces: {
        [MARKETPLACE]: { source: { source: "github", repo: MARKETPLACE_REPO } },
      },
    },
  },
  installCommands: [
    `claude plugin marketplace add ${MARKETPLACE_REPO}`,
    `claude plugin install ${OCR_PLUGIN_KEY} --scope project`,
  ],
  status: (targetDir, homeDir): PackageStatus => {
    if (!isPluginInstalledFor(targetDir, homeDir)) return { state: "missing" };
    const setting = pluginEnabledState(targetDir, homeDir);
    return setting?.enabled === false
      ? { state: "disabled", by: `"${OCR_PLUGIN_KEY}": false in ${setting.file}` }
      : { state: "enabled" };
  },
};
