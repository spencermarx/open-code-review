import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import chalk from "chalk";
import type { AIToolId } from "./config";
import type { HarnessDeliveries } from "./install-plan";

/**
 * CLI configuration stored in .ocr/cli-config.json
 * Persists user preferences across CLI commands
 */
export type CLIConfig = {
  /** Tools the user has chosen to configure OCR for */
  configuredTools: AIToolId[];
  /**
   * The team's delivery per harness that has an OCR package, e.g.
   * `{ "claude": { "delivery": "package" } }` to get OCR in Claude Code from
   * the OCR plugin instead of project files. Committed with `.ocr/`, so the
   * whole team shares one setup; chosen in `ocr init`, never detected.
   */
  harnesses?: HarnessDeliveries;
  /** Version of the CLI that created this config */
  cliVersion?: string;
  /** Timestamp of last update */
  lastUpdated?: string;
};

const CLI_CONFIG_FILE = "cli-config.json";

/**
 * Get the path to the CLI config file
 */
export function getCliConfigPath(targetDir: string): string {
  return join(targetDir, ".ocr", CLI_CONFIG_FILE);
}

/**
 * Load CLI config from .ocr/cli-config.json
 * Returns null if file doesn't exist or is invalid
 */
export function loadCliConfig(targetDir: string): CLIConfig | null {
  const configPath = getCliConfigPath(targetDir);

  if (!existsSync(configPath)) {
    return null;
  }

  try {
    const content = readFileSync(configPath, "utf-8");
    return JSON.parse(content) as CLIConfig;
  } catch {
    return null;
  }
}

/**
 * Save CLI config to .ocr/cli-config.json
 */
export function saveCliConfig(targetDir: string, config: CLIConfig): boolean {
  const configPath = getCliConfigPath(targetDir);

  try {
    const configWithMeta: CLIConfig = {
      ...config,
      lastUpdated: new Date().toISOString(),
    };
    writeFileSync(configPath, JSON.stringify(configWithMeta, null, 2) + "\n");
    return true;
  } catch {
    return false;
  }
}

/**
 * Get configured tools from CLI config, or empty array if not set
 */
export function getConfiguredToolIds(targetDir: string): AIToolId[] {
  const config = loadCliConfig(targetDir);
  return config?.configuredTools ?? [];
}

/**
 * Update configured tools in CLI config
 */
export function setConfiguredToolIds(
  targetDir: string,
  toolIds: AIToolId[],
): boolean {
  const existing = loadCliConfig(targetDir) ?? { configuredTools: [] };
  return saveCliConfig(targetDir, {
    ...existing,
    configuredTools: toolIds,
  });
}

/** The saved delivery per harness, or none. */
export function getHarnessDeliveries(targetDir: string): HarnessDeliveries {
  return loadCliConfig(targetDir)?.harnesses ?? {};
}

/** Save the delivery of each given harness, keeping the others' entries. */
export function setHarnessDeliveries(
  targetDir: string,
  deliveries: HarnessDeliveries,
): boolean {
  const existing = loadCliConfig(targetDir) ?? { configuredTools: [] };
  if (Object.keys(deliveries).length === 0) return true;
  return saveCliConfig(targetDir, {
    ...existing,
    harnesses: { ...existing.harnesses, ...deliveries },
  });
}

// ── Version stamping ──

/**
 * Write the running CLI version into .ocr/cli-config.json.
 * Called after successful `ocr init` and `ocr update`.
 */
export function stampCliVersion(targetDir: string, version: string): boolean {
  const existing = loadCliConfig(targetDir) ?? { configuredTools: [] };
  return saveCliConfig(targetDir, { ...existing, cliVersion: version });
}

// ── Local artifact drift detection ──

export type VersionDrift = {
  storedVersion: string;
  runningVersion: string;
};

/**
 * Compare the CLI version stamped in .ocr/cli-config.json against the
 * currently running CLI version. Returns drift info when they differ,
 * or null when up-to-date or when no stamp exists (first-time users).
 */
export function checkLocalArtifactVersion(
  targetDir: string,
  runningVersion: string,
): VersionDrift | null {
  const config = loadCliConfig(targetDir);
  if (!config?.cliVersion) return null; // no stamp yet — don't nag
  if (config.cliVersion === runningVersion) return null;
  return { storedVersion: config.cliVersion, runningVersion };
}

/**
 * Print a styled one-line hint to stderr when local artifacts are stale.
 */
export function printLocalVersionHint(drift: VersionDrift): void {
  const msg =
    chalk.yellow("  Local .ocr/ files were installed with ") +
    chalk.dim(`v${drift.storedVersion}`) +
    chalk.yellow(" but you're running ") +
    chalk.green(`v${drift.runningVersion}`) +
    chalk.yellow(".");

  const hint =
    chalk.dim("  Run ") +
    chalk.bold("ocr update") +
    chalk.dim(" to refresh local assets.");

  process.stderr.write(`\n${msg}\n${hint}\n\n`);
}
