# Change: Project one OCR source into each tool by a pure install plan

## Why

The OCR skill (`packages/agents/skills/ocr/SKILL.md`) is written in the Agent Skills format, but `ocr init` never puts it anywhere an agent looks for skills. The full skill goes only to `.ocr/skills/`, so an agent finds OCR only through the managed block in `AGENTS.md` / `CLAUDE.md` or through a slash command. Every tool entry in the registry declares a `skillsDir`, but no code reads it, and most of the declared values are not directories the tool actually scans.

Closing that gap naively writes redundant files into users' repositories: two identical pointers that Cursor, Copilot and OpenCode all see, a pointer that changes on every release because it copies `metadata.version`, and Claude Code files that duplicate what the OCR Claude Code plugin already provides. The installer also decides and writes in the same loop, so dry-run, stale detection and `ocr update --commands` each re-implement part of the decision and drift apart (`--commands` writes skill pointers today).

This change supersedes community PR #79 (`add-universal-agents-skills`). It keeps that PR's pointer format, ownership marker, stale-pointer warning and update resolution, and credits its author.

## What Changes

- **One canonical source, projected by plan.** `.ocr/` stays the single source (synced from `packages/agents/`). A pure planner turns *(tool registry × saved selection × files on disk)* into a list of artifacts `{ path, surface, content, providedFor }`. One executor writes it, only when content changed, and never touches a file OCR did not write. `--dry-run`, stale reports, `--prune` and the `update` surface flags all read or filter that one plan.
- **Tools stay data.** Each registry entry declares the surfaces it reads: an instruction file, optional `commands: { dir, strategy }`, and `skillsDirs`, **every** project skills directory the vendor documents (as of 2026-12-27):

  | Tool | `skillsDirs` |
  |------|--------------|
  | Claude Code | `.claude/skills` |
  | Codex | `.agents/skills` |
  | Cursor | `.agents/skills`, `.cursor/skills`, `.claude/skills`, `.codex/skills` |
  | Gemini CLI | `.agents/skills`, `.gemini/skills` |
  | GitHub Copilot | `.agents/skills`, `.github/skills`, `.claude/skills` |
  | OpenCode | `.agents/skills`, `.opencode/skills`, `.claude/skills` |
  | `agents` | `.agents/skills` |

  Every other tool declares none until its support is confirmed.
- **Fewest pointers.** The planner writes the smallest set of `<dir>/ocr/SKILL.md` pointers that reaches every selected tool, and among those the one where the fewest tools read two: Claude + Cursor → `.claude/skills` only; Codex + Cursor → `.agents/skills` only; Claude + Gemini + Cursor → `.claude` + `.gemini`; Claude + Codex → both (unavoidable; the files are identical).
- **Churn-free pointer.** It carries only `name` and `description` from the packaged frontmatter, the marker line, and a body deferring to `.ocr/skills/SKILL.md`. No version, so releases do not touch users' committed files.
- **Per-harness package delivery (strategy behind the adapter).** A registry entry may declare a `package`: data (`id`, `name`, `provides`, `registration`, `installCommands`) plus one strategy function, `status(project, home)` → enabled | disabled | missing. Today only Claude Code does (`ocr@aclarify`, providing skills and commands). The team picks a delivery per harness, `project` (OCR writes the files) or `package` (the harness's own package provides them), and `init` saves it in the committed `.ocr/cli-config.json` as `"harnesses": { "claude": { "delivery": "package" } }`, so the whole team gets one setup. With `package`, the planner drops the provided surfaces and adds one artifact that registers the package in the harness's project settings (for Claude Code, `enabledPlugins` and `extraKnownMarketplaces` in `.claude/settings.json`; only missing keys are added). `status` only informs: it pre-selects `init`'s answer, and on each run a developer whose machine lacks the package gets a warning with its install commands (or the setting that turns it off). It never changes the saved choice. After a switch back to `project`, a leftover registration is reported, not removed. A harness whose project settings are a JSON object of objects gains a package by declaring one, without editing the planner; other settings formats (arrays, TOML, JSONC) would need a new registration writer. (Replaces round 4's per-run detection, which let one machine's plugin decide for the team, and the Claude-only `toolOverrides`.)
- **Surface flags filter the plan.** `--commands` → `.ocr/commands/` + command references; `--skills` → `.ocr/skills/` + pointers; `--inject` → instruction blocks.
- **Prune on request.** Stale OCR-managed pointers are reported; `ocr update --prune` removes them.
- Add the `agents` target ("Other agents (.agents/skills)") with no commands, and make `commands` optional in the registry.
- **Ownership and churn.** Every surface carries an OCR marker line; the executor never overwrites a file without it, and compares content ignoring line endings. Instruction files that already hold the current block are not rewritten.
- **Behaviour change for existing installs:** `ocr update` writes pointers for already-selected tools (for example `.claude/skills/ocr/SKILL.md` for Claude Code users without the plugin). Called out through the `feat` commit.

## Impact

- Affected specs: `cli` (new Install Plan, Tool Skill Discovery, Harness Package Delivery, Stale Pointer Pruning; modified Supported AI Tools, Tool-Specific Command Installation, Update Command)
- Affected code: `packages/cli/src/lib/{config,cli-config,installer,injector}.ts`, a new planner module, a harness package strategy module (`claude-plugin.ts`), `packages/cli/src/commands/{init,update}.ts`, tests in `packages/cli` and `packages/cli-e2e`
- Not affected: skill sources in `packages/agents/`, `ocr host capabilities`.
- Out of scope: symlinks instead of pointer files (break on Windows checkouts), user-level tool detection other than the package check, automatic deletion, packages for other harnesses (the seam is there; each needs its own strategy), installing the package for the user.
