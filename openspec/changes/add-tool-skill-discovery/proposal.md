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
- **OCR Claude Code plugin.** When `ocr@aclarify` is enabled in a Claude settings file, the Claude skill pointer and command references are skipped, and the CLI names the file. Plugin state is per machine (often the user's own settings), so it is detected on every `init` and `update` and never saved into the shared `.ocr/cli-config.json`; an explicit `toolOverrides.claude` there wins over detection. (This refines the approved design, which saved the detected value: review round 4 showed that leaks one developer's plugin to the whole team and skips existing installs.)
- **Surface flags filter the plan.** `--commands` → `.ocr/commands/` + command references; `--skills` → `.ocr/skills/` + pointers; `--inject` → instruction blocks.
- **Prune on request.** Stale OCR-managed pointers are reported; `ocr update --prune` removes them.
- Add the `agents` target ("Other agents (.agents/skills)") with no commands, and make `commands` optional in the registry.
- **Ownership and churn.** Every surface carries an OCR marker line; the executor never overwrites a file without it, and compares content ignoring line endings. Instruction files that already hold the current block are not rewritten.
- **Behaviour change for existing installs:** `ocr update` writes pointers for already-selected tools (for example `.claude/skills/ocr/SKILL.md` for Claude Code users without the plugin). Called out through the `feat` commit.

## Impact

- Affected specs: `cli` (new Install Plan, Tool Skill Discovery, Claude Code Plugin Detection, Stale Pointer Pruning; modified Supported AI Tools, Tool-Specific Command Installation, Update Command)
- Affected code: `packages/cli/src/lib/{config,cli-config,installer,injector}.ts`, a new planner module, `packages/cli/src/commands/{init,update}.ts`, tests in `packages/cli` and `packages/cli-e2e`
- Not affected: skill sources in `packages/agents/`, `ocr host capabilities`.
- Out of scope: symlinks instead of pointer files (break on Windows checkouts), user-level tool detection other than the plugin check, automatic deletion, plugins for other harnesses.
