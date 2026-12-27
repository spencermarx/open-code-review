import { Command } from "commander";
import { checkbox } from "@inquirer/prompts";
import chalk from "chalk";
import ora from "ora";
import {
  AI_TOOLS,
  getToolIds,
  parseToolsArg,
  type AIToolConfig,
  type AIToolId,
} from "../lib/config.js";
import {
  installTools,
  defaultSelectedToolIds,
  findStaleSkillPointers,
  formatStalePointerWarnings,
  plannedSkillPointers,
} from "../lib/installer.js";
import { isOcrPluginEnabled, PLUGIN_OVERRIDE } from "../lib/claude-plugin.js";
import {
  injectIntoProjectFiles,
  findStaleInstructionFiles,
  formatStaleWarnings,
} from "../lib/injector.js";
import { printBanner } from "../lib/banner.js";
import {
  getConfiguredToolIds,
  getToolOverrides,
  setConfiguredToolIds,
  setToolOverrides,
  stampCliVersion,
} from "../lib/cli-config.js";
import { CLI_VERSION } from "../lib/version.js";
import {
  checkDependencies,
  printDepChecks,
  printCapabilities,
} from "../lib/deps.js";

export const initCommand = new Command("init")
  .description("Set up OCR for AI coding environments")
  .option(
    "-t, --tools <tools>",
    `Comma-separated tool IDs or "all" (${getToolIds().join(", ")})`,
  )
  .option("--no-inject", "Skip injecting instructions into project instruction files (AGENTS.md + each tool's native file)")
  .action(async (options: { tools?: string; inject: boolean }) => {
    printBanner();

    const depResult = checkDependencies();
    printDepChecks(depResult);
    printCapabilities(depResult);
    console.log();

    const targetDir = process.cwd();
    let selectedTools: AIToolConfig[];

    if (options.tools) {
      try {
        const toolIds = parseToolsArg(options.tools);
        selectedTools = toolIds
          .map((id) => AI_TOOLS.find((t) => t.id === id))
          .filter((t): t is AIToolConfig => t !== undefined);
      } catch (error) {
        console.error(
          chalk.red(
            `Error: ${error instanceof Error ? error.message : "Invalid tools argument"}`,
          ),
        );
        console.error();
        console.error(
          chalk.dim(`Valid tool IDs: ${AI_TOOLS.map((t) => t.id).join(", ")}`),
        );
        process.exit(1);
      }
    } else {
      const savedIds = getConfiguredToolIds(targetDir);
      const preselected = defaultSelectedToolIds(targetDir, AI_TOOLS, savedIds);

      const choices = AI_TOOLS.map((tool) => {
        const checked = preselected.includes(tool.id);
        const label = savedIds.includes(tool.id) ? "(configured)" : "(detected)";
        return {
          name: checked ? `${tool.name} ${chalk.dim(label)}` : tool.name,
          value: tool.id,
          checked,
        };
      });

      try {
        const selectedIds = await checkbox<AIToolId>({
          message: "Select AI tools to configure",
          choices,
          pageSize: 15,
        });

        if (selectedIds.length === 0) {
          console.log(chalk.yellow("No tools selected. Exiting."));
          process.exit(0);
        }

        selectedTools = selectedIds
          .map((id) => AI_TOOLS.find((t) => t.id === id))
          .filter((t): t is AIToolConfig => t !== undefined);
      } catch {
        console.log(chalk.yellow("\nOperation cancelled."));
        process.exit(0);
      }
    }

    console.log();
    const spinner = ora("Installing OCR...").start();

    // Claude Code already has the skill and commands when the OCR plugin is
    // enabled. A saved choice wins; otherwise detect, say so, and save it.
    const overrides = { ...getToolOverrides(targetDir) };
    const pluginDetected =
      selectedTools.some((t) => t.id === "claude") &&
      overrides.claude === undefined &&
      isOcrPluginEnabled(targetDir);
    if (pluginDetected) overrides.claude = PLUGIN_OVERRIDE;

    spinner.text = "Installing for selected tools...";
    const install = installTools(targetDir, selectedTools, { overrides });
    const results = install.results;
    const pointers = install.pointers;

    spinner.stop();

    const successful = results.filter((r) => r.success);
    const failed = results.filter((r) => !r.success);

    if (successful.length > 0) {
      console.log(chalk.green("✓ OCR installed successfully"));
      console.log();

      for (const result of successful) {
        console.log(`  ${chalk.green("✓")} ${result.tool.name}`);
      }
      for (const path of pointers.written) {
        console.log(`  ${chalk.green("✓")} ${path}`);
      }

      if (pluginDetected) {
        console.log(
          chalk.dim(
            "  OCR Claude Code plugin detected — skipping the project skill and commands for Claude Code.",
          ),
        );
        console.log(
          chalk.dim(
            "  Saved as toolOverrides.claude in .ocr/cli-config.json; remove it to install them anyway.",
          ),
        );
      }

      // Save configured tools and stamp CLI version for drift detection
      const successfulToolIds = successful.map((r) => r.tool.id);
      setConfiguredToolIds(targetDir, successfulToolIds);
      setToolOverrides(targetDir, overrides);
      stampCliVersion(targetDir, CLI_VERSION);
    }

    if (failed.length > 0) {
      console.log();
      console.error(chalk.red("✗ Some installations failed:"));
      for (const result of failed) {
        console.error(`  ${chalk.red("✗")} ${result.tool.name}: ${result.error}`);
      }
    }

    // Preservation and skill-pointer warnings (relevant for re-init scenarios)
    const allWarnings = [...install.warnings, ...pointers.warnings];
    if (allWarnings.length > 0) {
      console.log();
      console.error(chalk.yellow("⚠ Warnings:"));
      for (const warning of allWarnings) {
        console.error(`  ${chalk.yellow("⚠")} ${warning}`);
      }
    }

    const stalePointers = findStaleSkillPointers(
      targetDir,
      AI_TOOLS,
      plannedSkillPointers(selectedTools, overrides),
    );
    for (const warning of formatStalePointerWarnings(stalePointers)) {
      console.log(chalk.yellow(`  ⚠ ${warning}`));
    }

    if (options.inject && successful.length > 0) {
      console.log();
      const injectSpinner = ora(
        "Injecting OCR instructions into project files...",
      ).start();

      const installedTools = successful.map((r) => r.tool);
      const injectResults = injectIntoProjectFiles(targetDir, installedTools);
      injectSpinner.stop();

      if (injectResults.written.length > 0) {
        console.log(chalk.green("✓ OCR instructions injected"));
        for (const path of injectResults.written) {
          console.log(`  ${chalk.green("✓")} ${path}`);
        }
      }

      const stale = findStaleInstructionFiles(targetDir, injectResults.written);
      for (const warning of formatStaleWarnings(stale, "init")) {
        console.log(chalk.yellow(`  ⚠ ${warning}`));
      }
    }

    console.log();
    console.log(chalk.bold("Next steps:"));
    console.log();
    console.log(
      `  ${chalk.cyan("1.")} Review ${chalk.yellow(".ocr/config.yaml")}`,
    );
    console.log(
      chalk.dim(
        "     Add project context, review rules, and customize settings.",
      ),
    );
    console.log();
    // Command-less installs (just `agents`) get no slash commands; the agent
    // picks up the `ocr` skill from its skills directory instead.
    const hasCommands = successful.some((r) => r.tool.commands);
    console.log(
      hasCommands
        ? `  ${chalk.cyan("2.")} Run ${chalk.yellow("/ocr:review")} in your IDE to start a code review.`
        : `  ${chalk.cyan("2.")} Ask your agent to ${chalk.yellow("review my changes")} — it loads the ${chalk.yellow("ocr")} skill.`,
    );
    console.log();
    console.log(
      `  ${chalk.cyan("3.")} Run ${chalk.yellow("ocr dashboard")} to open the web dashboard.`,
    );
    if (depResult.capabilities.dashboardAi) {
      console.log(
        chalk.dim("     Command Center and Ask the Team are ready."),
      );
    } else {
      console.log(
        chalk.dim(
          "     Read-only mode — install Claude Code or OpenCode for full features.",
        ),
      );
    }
    console.log();
  });
