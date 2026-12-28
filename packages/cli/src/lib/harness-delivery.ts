/**
 * Per-harness delivery: the team's decision (saved in `.ocr/cli-config.json`
 * under `harnesses`) kept apart from this machine's fact (is the harness's
 * package installed here?). The fact only informs: it pre-selects `init`'s
 * answer and produces hints. It never changes the saved decision.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AIToolConfig, AIToolId, HarnessPackage, PackageStatus } from "./config.js";
import {
  registrationPresent,
  usesPackage,
  type Delivery,
  type HarnessDeliveries,
} from "./install-plan.js";

/** A bad `--packages` value: a usage error, not a cancelled prompt. */
export class PackagesArgError extends Error {
  override name = "PackagesArgError";
}

type PackagedTool = AIToolConfig & { package: HarnessPackage };

/** Selected tools whose harness has an OCR package. */
export function toolsWithPackage(tools: readonly AIToolConfig[]): PackagedTool[] {
  return tools.filter((t): t is PackagedTool => t.package !== undefined);
}

/**
 * `init`'s pre-selected answer: the saved choice, else `package` when the
 * package is enabled on this machine (`status` from `tool.package.status`).
 */
export function defaultDelivery(
  tool: PackagedTool,
  saved: HarnessDeliveries,
  status: PackageStatus,
): Delivery {
  return saved[tool.id]?.delivery ?? (status.state === "enabled" ? "package" : "project");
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
      throw new PackagesArgError(
        `--packages: "${raw.trim()}" is not a selected tool with an OCR package` +
          (allowed.length > 0 ? ` (choose from: ${allowed.join(", ")}, or none)` : " (use none)"),
      );
    }
    return id;
  });
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return undefined;
  }
}

/**
 * Per-run lines for this machine and project:
 * - the team chose the package but it is missing here → the install commands;
 * - it is installed but turned off → the setting that turns it off;
 * - the team uses project files but the project settings still register the
 *   package (e.g. after switching back) → OCR would load twice for teammates
 *   who have it, so say what to remove;
 * - the package is enabled here but unused → how to switch the team to it.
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
    const pkg = tool.package;
    const status = pkg.status(targetDir, homeDir);
    if (usesPackage(deliveries, tool)) {
      if (status.state === "missing") {
        warnings.push(
          `This project gets OCR for ${tool.name} from ${pkg.name} (${pkg.id}), which OCR could not find on this machine. Install it with: ${pkg.installCommands.join(" && ")}`,
        );
      } else if (status.state === "disabled") {
        warnings.push(
          `This project gets OCR for ${tool.name} from ${pkg.name} (${pkg.id}), which is installed but turned off by ${status.by}. Remove that setting to use it.`,
        );
      }
      continue;
    }
    const { path, add } = pkg.registration;
    if (registrationPresent(readText(join(targetDir, path)), add)) {
      warnings.push(
        `${path} still registers ${pkg.name} (${pkg.id}), but this project uses project files for ${tool.name}, so teammates who have it get OCR twice. Remove OCR's ${Object.keys(add).join(" and ")} entries there if unwanted.`,
      );
    } else if (status.state === "enabled") {
      notes.push(
        `${pkg.name} is installed here, but this project uses project files for ${tool.name}. To switch the team to it, run \`ocr init --packages ${tool.id}\`.`,
      );
    }
  }
  return { warnings, notes };
}
