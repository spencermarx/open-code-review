import { Command } from "commander";
import chalk from "chalk";
import ora from "ora";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { AI_TOOLS } from "../lib/config.js";
import {
  installTools,
  loadCanonicalSources,
  planForScope,
  resolveToolsToUpdate,
  describePlan,
  findStaleSkillPointers,
  formatStalePointerWarnings,
  formatSupersededCommandWarnings,
  expectedReachedPointers,
  supersededCommandDirs,
  pruneSkillPointers,
} from "../lib/installer.js";
import { deliveryNotices } from "../lib/harness-delivery.js";
import {
  injectIntoProjectFiles,
  plannedInstructionFiles,
  findStaleInstructionFiles,
  formatStaleWarnings,
} from "../lib/injector.js";
import { ensureGitignore } from "../lib/gitignore.js";
import { requireOcrSetup } from "../lib/guards.js";
import {
  getConfiguredToolIds,
  getHarnessDeliveries,
  stampCliVersion,
} from "../lib/cli-config.js";
import { CLI_VERSION } from "../lib/version.js";

type UpdateOptions = {
  commands?: boolean;
  skills?: boolean;
  inject?: boolean;
  dryRun?: boolean;
  prune?: boolean;
};

export const updateCommand = new Command("update")
  .description("Update OCR assets after package upgrade")
  .option("--commands", "Update only commands (.ocr/commands/ and each tool's command references)")
  .option(
    "--skills",
    "Update only skills (.ocr/skills/ and the skill pointers)",
  )
  .option("--inject", "Update only instruction-file injection (AGENTS.md + each tool's native file)")
  .option("--dry-run", "Preview changes without modifying files")
  .option("--prune", "Remove OCR skill pointers that no selected tool needs any more")
  .action(async (options: UpdateOptions) => {
    const targetDir = process.cwd();

    // Guard: Require OCR to be set up
    requireOcrSetup(targetDir);

    console.log();
    console.log(chalk.bold.cyan("  Open Code Review - Update"));
    console.log();

    // Saved preferences from `ocr init` win; legacy installs fall back to
    // tools that already carry an OCR install plus tools whose config
    // directory exists (see `resolveToolsToUpdate`).
    const savedToolIds = getConfiguredToolIds(targetDir);
    const toolsToUpdate = resolveToolsToUpdate(targetDir, AI_TOOLS, savedToolIds);

    if (toolsToUpdate.length === 0) {
      console.error(chalk.yellow("  No configured AI tools found."));
      console.error(chalk.dim("  Run `ocr init` to set up OCR first."));
      console.error();
      process.exit(1);
    }

    // Determine what to update (default: all if no specific flag)
    const hasSpecificFlag =
      options.commands || options.skills || options.inject;
    const updateCommands = options.commands || !hasSpecificFlag;
    const updateSkills = options.skills || !hasSpecificFlag;
    const updateInject = options.inject || !hasSpecificFlag;

    if (options.dryRun) {
      console.log(chalk.yellow("  Dry run mode - no files will be modified"));
      console.log();
    }

    console.log(chalk.dim("  Detected tools:"));
    for (const tool of toolsToUpdate) {
      console.log(`    • ${tool.name}`);
    }
    console.log();

    // Commands and skills come from one plan, filtered by the surface flags:
    // --commands → .ocr/commands/ + command references,
    // --skills   → .ocr/skills/ + skill pointers.
    // The team's saved delivery decides; this machine's package state only
    // produces notices.
    const deliveries = getHarnessDeliveries(targetDir);
    const scope = { commands: updateCommands, skills: updateSkills };
    const notices = deliveryNotices(targetDir, toolsToUpdate, deliveries);
    for (const warning of notices.warnings) {
      console.log(chalk.yellow(`  ⚠ ${warning}`));
    }
    for (const note of notices.notes) {
      console.log(chalk.dim(`  ${note}`));
    }
    if (notices.warnings.length + notices.notes.length > 0) console.log();
    if (options.prune && !scope.skills) {
      console.log(
        chalk.yellow("  ⚠ --prune removes skill pointers; it has no effect without the skills surface (add --skills)."),
      );
      console.log();
    }
    const stalePointersFor = (reached: readonly string[]) =>
      scope.skills
        ? findStaleSkillPointers(targetDir, AI_TOOLS, toolsToUpdate, deliveries, reached)
        : [];
    const superseded = scope.commands
      ? supersededCommandDirs(targetDir, toolsToUpdate, deliveries)
      : [];
    if (scope.commands || scope.skills) {
      if (options.dryRun) {
        let plan;
        try {
          plan = planForScope(toolsToUpdate, loadCanonicalSources(), deliveries, scope);
        } catch (err) {
          const msg = err instanceof Error ? err.message : "unknown error";
          console.error(chalk.red(`  ✗ Could not read the packaged OCR sources: ${msg}`));
          process.exit(1);
        }
        const stalePointers = stalePointersFor(expectedReachedPointers(targetDir, plan));
        console.log(chalk.dim("  Would update:"));
        if (scope.skills) {
          console.log(chalk.dim("    • .ocr/skills/SKILL.md (main skill)"));
          console.log(
            chalk.dim("    • .ocr/skills/references/ (except reviewers/)"),
          );
          console.log(chalk.dim("    • .ocr/skills/assets/reviewer-template.md"));
        }
        if (scope.commands) {
          console.log(chalk.dim("    • .ocr/commands/ (full commands)"));
        }
        for (const line of describePlan(targetDir, plan)) {
          console.log(chalk.dim(`    • ${line}`));
        }
        for (const path of stalePointers) {
          const verb = options.prune ? "would remove" : "stale, kept (use --prune)";
          console.log(chalk.dim(`    • ${path} (${verb})`));
        }
        for (const warning of formatSupersededCommandWarnings(superseded)) {
          console.log(chalk.dim(`    • ${warning}`));
        }
        console.log(chalk.dim("  Preserved (not modified):"));
        console.log(chalk.dim("    • .ocr/config.yaml"));
        console.log(
          chalk.dim("    • .ocr/skills/references/reviewers/ (all reviewers)"),
        );
        console.log();
      } else {
        const spinner = ora("Updating OCR commands and skills...").start();
        const install = installTools(targetDir, toolsToUpdate, { scope, deliveries });

        // Refresh managed .gitignore block
        ensureGitignore(join(targetDir, ".ocr"));

        spinner.stop();

        const successful = install.results.filter((r) => r.success);
        const failed = install.results.filter((r) => !r.success);

        if (successful.length > 0) {
          console.log(chalk.green("  ✓ Commands and skills updated"));
          if (scope.skills) {
            console.log(
              chalk.dim("    Including: SKILL.md, references/, assets/"),
            );
          }
          for (const result of successful) {
            console.log(`    ${chalk.green("✓")} ${result.tool.name}`);
          }
          for (const path of install.artifacts.written) {
            console.log(`    ${chalk.green("✓")} ${path}`);
          }
          for (const path of install.artifacts.registered) {
            console.log(`    ${chalk.green("✓")} ${path} (package registered)`);
          }
        }

        if (failed.length > 0) {
          console.log();
          console.error(chalk.red("  ✗ Some updates failed:"));
          for (const result of failed) {
            console.error(
              `    ${chalk.red("✗")} ${result.tool.name}: ${result.error}`,
            );
          }
        }

        const stalePointers = stalePointersFor(install.artifacts.reached);
        const pruned = options.prune
          ? pruneSkillPointers(targetDir, stalePointers)
          : { removed: [], warnings: [] };
        for (const path of pruned.removed) {
          console.log(`    ${chalk.green("✓")} removed ${path}`);
        }

        // Preservation, skill-pointer, registration and prune warnings
        const allWarnings = [
          ...install.warnings,
          ...install.artifacts.warnings,
          ...pruned.warnings,
        ];
        if (allWarnings.length > 0) {
          console.log();
          console.error(chalk.yellow("  ⚠ Warnings:"));
          for (const warning of allWarnings) {
            console.error(`    ${chalk.yellow("⚠")} ${warning}`);
          }
        }

        for (const warning of [
          ...(options.prune ? [] : formatStalePointerWarnings(stalePointers)),
          ...formatSupersededCommandWarnings(superseded),
        ]) {
          console.log(chalk.yellow(`  ⚠ ${warning}`));
        }

        console.log();
      }
    }

    // Update instruction-file injection (AGENTS.md + each tool's native file)
    if (updateInject) {
      const planned = plannedInstructionFiles(toolsToUpdate);

      if (options.dryRun) {
        console.log(chalk.dim("  Would update:"));
        for (const path of planned) {
          const verb = existsSync(join(targetDir, path)) ? "update" : "create";
          console.log(chalk.dim(`    • ${path} (${verb} OCR managed block)`));
        }
        const staleDry = findStaleInstructionFiles(targetDir, planned);
        for (const warning of formatStaleWarnings(staleDry, "dry-run")) {
          console.log(chalk.dim(`    • ${warning}`));
        }
        console.log();
      } else {
        const spinner = ora("Updating instruction files...").start();

        const injectResults = injectIntoProjectFiles(targetDir, toolsToUpdate);
        spinner.stop();

        if (injectResults.written.length > 0) {
          console.log(chalk.green("  ✓ Instructions updated"));
          for (const path of injectResults.written) {
            console.log(`    ${chalk.green("✓")} ${path}`);
          }
        } else {
          console.log(chalk.dim("  No instruction files to update"));
        }

        const stale = findStaleInstructionFiles(targetDir, injectResults.written);
        for (const warning of formatStaleWarnings(stale, "update")) {
          console.log(chalk.yellow(`    ⚠ ${warning}`));
        }

        console.log();
      }
    }

    if (options.dryRun) {
      console.log(chalk.dim("  Run without --dry-run to apply changes."));
    } else {
      // Stamp the running CLI version so drift detection knows artifacts are current
      stampCliVersion(targetDir, CLI_VERSION);
      console.log(chalk.green("  ✓ Update complete"));
    }
    console.log();
  });
