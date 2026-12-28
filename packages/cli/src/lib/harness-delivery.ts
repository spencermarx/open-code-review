/**
 * Per-harness delivery: the team's decision (saved in `.ocr/cli-config.json`
 * under `harnesses`) kept apart from this machine's fact (is the harness's
 * package installed here?). The fact only informs: it pre-selects `init`'s
 * answer and produces hints. It never changes the saved decision.
 */
import { homedir } from "node:os";
import type { AIToolConfig, AIToolId, HarnessPackage } from "./config.js";
import { usesPackage, type Delivery, type HarnessDeliveries } from "./install-plan.js";

type PackagedTool = AIToolConfig & { package: HarnessPackage };

/** Selected tools whose harness has an OCR package. */
export function toolsWithPackage(tools: readonly AIToolConfig[]): PackagedTool[] {
  return tools.filter((t): t is PackagedTool => t.package !== undefined);
}

/** `init`'s pre-selected answer: the saved choice, else this machine's package state. */
export function defaultDelivery(
  targetDir: string,
  tool: PackagedTool,
  saved: HarnessDeliveries,
  homeDir: string = homedir(),
): Delivery {
  return saved[tool.id]?.delivery ??
    (tool.package.isInstalled(targetDir, homeDir) ? "package" : "project");
}

/**
 * Deliveries for a non-interactive `init`. `--packages <ids|none>` decides for
 * every selected tool with a package; without it the saved choice stays and a
 * new tool gets `project` (no machine state is turned into a team choice
 * without the user asking).
 */
export function resolveDeliveries(
  selected: readonly AIToolConfig[],
  saved: HarnessDeliveries,
  packagesArg?: string,
): HarnessDeliveries {
  const chosen = packagesArg === undefined ? undefined : parsePackagesArg(packagesArg, selected);
  const result: HarnessDeliveries = {};
  for (const tool of toolsWithPackage(selected)) {
    const delivery: Delivery = chosen
      ? chosen.includes(tool.id) ? "package" : "project"
      : saved[tool.id]?.delivery ?? "project";
    result[tool.id] = { delivery };
  }
  return result;
}

/** Tool ids from `--packages`: comma-separated, or `none`. Each must be a selected tool with a package. */
export function parsePackagesArg(arg: string, selected: readonly AIToolConfig[]): AIToolId[] {
  const value = arg.trim().toLowerCase();
  if (value === "none" || value === "") return [];
  const allowed = toolsWithPackage(selected).map((t) => t.id);
  return value.split(",").map((raw) => {
    const id = raw.trim() as AIToolId;
    if (!allowed.includes(id)) {
      throw new Error(
        `--packages: "${raw.trim()}" is not a selected tool with an OCR package` +
          (allowed.length > 0 ? ` (choose from: ${allowed.join(", ")}, or none)` : " (use none)"),
      );
    }
    return id;
  });
}

/**
 * Per-run lines for this machine: a tool whose team chose its package but
 * whose package is not installed here gets the install commands; a tool on
 * project files whose package is installed here gets a note on how to switch.
 */
export function deliveryNotices(
  targetDir: string,
  selected: readonly AIToolConfig[],
  deliveries: HarnessDeliveries,
  homeDir: string = homedir(),
): { warnings: string[]; notes: string[] } {
  const warnings: string[] = [];
  const notes: string[] = [];
  for (const tool of toolsWithPackage(selected)) {
    const installed = tool.package.isInstalled(targetDir, homeDir);
    if (usesPackage(deliveries, tool) && !installed) {
      warnings.push(
        `This project gets OCR for ${tool.name} from ${tool.package.name} (${tool.package.id}), which OCR could not find on this machine. Install it with: ${tool.package.installCommands.join(" && ")}`,
      );
    } else if (!usesPackage(deliveries, tool) && installed) {
      notes.push(
        `${tool.package.name} is installed here, but this project uses project files for ${tool.name}. To switch the team to it, run \`ocr init --packages ${tool.id}\`.`,
      );
    }
  }
  return { warnings, notes };
}
