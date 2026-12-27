import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { injectOcrInstructions } from "./injector";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ocr-injector-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("injectOcrInstructions", () => {
  it("does not rewrite a file that already holds the current block", () => {
    const file = join(dir, "AGENTS.md");
    injectOcrInstructions(file);
    // User content added after the block must stay where it is.
    writeFileSync(file, `${readFileSync(file, "utf-8")}\n## My notes\n`);
    const before = readFileSync(file, "utf-8");
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(file, old, old);

    expect(injectOcrInstructions(file)).toBe(true);

    expect(readFileSync(file, "utf-8")).toBe(before);
    expect(statSync(file).mtime.getTime()).toBe(old.getTime());
  });

  it("refreshes an outdated block", () => {
    const file = join(dir, "AGENTS.md");
    injectOcrInstructions(file);
    const current = readFileSync(file, "utf-8");
    writeFileSync(file, current.replace("Open Code Review", "Old Code Review"));

    injectOcrInstructions(file);

    expect(readFileSync(file, "utf-8")).toBe(current);
  });
});
