import { Command } from "commander";
import { checkbox, select } from "@inquirer/prompts";
import chalk from "chalk";
import { homedir } from "node:os";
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
  formatSupersededCommandWarnings,
  supersededCommandDirs,
} from "../lib/installer.js";
import {
  defaultDelivery,
  deliveryNotices,
  PackagesArgError,
  resolveDeliveries,
  toolsWithPackage,
} from "../lib/harness-delivery.js";
import type { Delivery, HarnessDeliveries } from "../lib/install-plan.js";
import {
  injectIntoProjectFiles,
  findStaleInstructionFiles,
  formatStaleWarnings,
} from "../lib/injector.js";
import { printBanner } from "../lib/banner.js";
import {
  getConfiguredToolIds,
  getHarnessDeliveries,
  setConfiguredToolIds,
  setHarnessDeliveries,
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
  .option(
    "--packages <tools>",
    `Tools that get OCR from their harness package instead of project files, or "none" (${toolsWithPackage(AI_TOOLS)
      .map((t) => `${t.id}: ${t.package.id}`)
      .join(", ")})`,
  )
  .option("--no-inject", "Skip injecting instructions into project instruction files (AGENTS.md + each tool's native file)")
  .action(async (options: { tools?: string; packages?: string; inject: boolean }) => {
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

    // The team's delivery per harness with a package: from --packages, else
    // asked interactively (pre-selected by the saved choice, then this
    // machine's state), else the saved choice. A bad --packages is a usage
    // error; only the prompt's own cancel counts as a cancel.
    const savedDeliveries = getHarnessDeliveries(targetDir);
    let deliveries: HarnessDeliveries;
    try {
      deliveries =
        options.tools || options.packages !== undefined
          ? resolveDeliveries(selectedTools, savedDeliveries, options.packages)
          : await askDeliveries(targetDir, selectedTools, savedDeliveries);
    } catch (error) {
      if (error instanceof PackagesArgError) {
        console.error(chalk.red(`Error: ${error.message}`));
        process.exit(1);
      }
      if (error instanceof Error && error.name === "ExitPromptError") {
        console.log(chalk.yellow("\nOperation cancelled."));
        process.exit(0);
      }
      throw error;
    }

    console.log();
    const spinner = ora("Installing OCR...").start();

    spinner.text = "Installing for selected tools...";
    const install = installTools(targetDir, selectedTools, { deliveries });
    const results = install.results;
    const pointers = install.artifacts;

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
      for (const path of pointers.registered) {
        console.log(`  ${chalk.green("✓")} ${path} (package registered)`);
      }

      // Save configured tools, the team's deliveries, and stamp CLI version
      const successfulToolIds = successful.map((r) => r.tool.id);
      setConfiguredToolIds(targetDir, successfulToolIds);
      setHarnessDeliveries(targetDir, deliveries);
      stampCliVersion(targetDir, CLI_VERSION);
    }

    if (failed.length > 0) {
      console.log();
      console.error(chalk.red("✗ Some installations failed:"));
      for (const result of failed) {
        console.error(`  ${chalk.red("✗")} ${result.tool.name}: ${result.error}`);
      }
    }

    // Preservation, skill-pointer and registration warnings (relevant for re-init scenarios)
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
      selectedTools,
      deliveries,
      pointers.reached,
    );
    const notices = deliveryNotices(targetDir, selectedTools, deliveries);
    for (const warning of [
      ...formatStalePointerWarnings(stalePointers),
      ...formatSupersededCommandWarnings(
        supersededCommandDirs(targetDir, selectedTools, deliveries),
      ),
      ...notices.warnings,
    ]) {
      console.log(chalk.yellow(`  ⚠ ${warning}`));
    }
    for (const note of notices.notes) {
      console.log(chalk.dim(`  ${note}`));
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

/** Ask, per selected harness with a package, how it gets OCR. */
async function askDeliveries(
  targetDir: string,
  selected: readonly AIToolConfig[],
  saved: HarnessDeliveries,
): Promise<HarnessDeliveries> {
  const deliveries: HarnessDeliveries = {};
  for (const tool of toolsWithPackage(selected)) {
    const status = tool.package.status(targetDir, homedir());
    const here = { enabled: " (installed here)", disabled: " (installed here, turned off)", missing: "" }[
      status.state
    ];
    const delivery = await select<Delivery>({
      message: `How should ${tool.name} get OCR's skills and commands? (saved for the whole team)`,
      choices: [
        {
          name: `From ${tool.package.name} (${tool.package.id})${chalk.dim(here)}`,
          value: "package",
          description: "Each teammate installs the package; OCR registers it in the project settings.",
        },
        {
          name: "From project files OCR writes",
          value: "project",
          description: "Works without installing anything else.",
        },
      ],
      default: defaultDelivery(tool, saved, status),
    });
    deliveries[tool.id] = { delivery };
  }
  return deliveries;
}
