# Change: Install the OCR skill where each tool discovers skills

## Why

The OCR skill (`packages/agents/skills/ocr/SKILL.md`) is written in the Agent Skills format, but `ocr init` never puts it anywhere an agent looks for skills. The full skill goes only to `.ocr/skills/`, so an agent finds OCR only through the managed block in `AGENTS.md` / `CLAUDE.md` or through a slash command. Every tool entry in the registry declares a `skillsDir`, but no code reads it, and most of the declared values are not directories the tool actually scans.

Skills discovery is a property of each tool, in the same way commands are. Most of the agentic hosts OCR supports now read the vendor-neutral `.agents/skills/` root, and Claude Code reads only `.claude/skills/`. A Codex user who runs `ocr init --tools codex` should get the skill without knowing a second target exists.

This change supersedes community PR #79 (`add-universal-agents-skills`), which modelled the same gap as a separate "discovery" kind of tool. It keeps that PR's pointer format, ownership marker, stale-pointer warning and update resolution, and credits its author.

## What Changes

- `skillsDir` becomes an optional, **consumed** field: a tool declares it only where vendor documentation confirms the tool scans that directory. Values as of 2026-12-27:

  | Tool | `skillsDir` | Vendor source |
  |------|-------------|---------------|
  | Claude Code | `.claude/skills` | code.claude.com/docs/en/skills |
  | Codex | `.agents/skills` | learn.chatgpt.com/docs/build-skills |
  | Cursor | `.agents/skills` | Cursor skills docs |
  | Gemini CLI | `.agents/skills` | geminicli.com/docs/cli/skills |
  | GitHub Copilot | `.agents/skills` | docs.github.com (about agent skills) |
  | OpenCode | `.agents/skills` | opencode.ai/docs/skills |

  Every other tool declares no `skillsDir` and keeps today's behaviour until its support is confirmed.
- When a selected tool declares a `skillsDir`, `ocr init` and `ocr update` write a **thin skill pointer** to `<skillsDir>/ocr/SKILL.md`. It carries the packaged `SKILL.md` frontmatter verbatim, an OCR marker line, and a body that says to read and follow `.ocr/skills/SKILL.md` in the project root (the directory `ocr init` ran in). Tools sharing a directory share one file. A `SKILL.md` at that path that OCR did not write is never overwritten.
- Add an install target `agents` ("Other agents (.agents/skills)") for agents OCR does not list. It declares `skillsDir: .agents/skills` and no commands. The id matches OpenSpec's equivalent target.
- `commandsDir` + `commandStrategy` become one optional `commands: { dir, strategy }` field, so a target without commands is representable. Every existing tool keeps its commands unchanged.
- Pointers are installed once per directory after the per-tool installs; a pointer problem is a warning and never fails a tool.
- `init` pre-selects `agents` only when `.agents/skills/` holds a skill other than OCR's own pointer. Saved tools stay pre-selected on re-init. A legacy `ocr update` (no saved tools) adopts `agents` only through a pointer OCR owns that no adopted tool (e.g. Codex) accounts for.
- A managed pointer in a skills directory that no selected tool uses any more is reported, not deleted.
- **Behaviour change for existing installs:** `ocr update` now writes the pointer for already-selected tools that declare a `skillsDir` (for example `.claude/skills/ocr/SKILL.md` for Claude Code users, `.agents/skills/ocr/SKILL.md` for Codex users). This is the intended default; it is called out in the changelog through the `feat` commit.

## Impact

- Affected specs: `cli` (Supported AI Tools, Tool-Specific Command Installation, new Tool Skill Discovery requirement)
- Affected code: `packages/cli/src/lib/config.ts`, `packages/cli/src/lib/installer.ts`, `packages/cli/src/commands/init.ts`, `packages/cli/src/commands/update.ts`, tests in `packages/cli` and `packages/cli-e2e`
- Not affected: skill sources in `packages/agents/`, the instruction-file injector, `ocr host capabilities` (an unlisted agent querying `--tool agents` correctly receives the conservative default).
- Known trade-off: Cursor, Copilot and OpenCode also scan `.claude/skills/`, so a project that selects Claude Code together with one of them has two identical pointers those tools can see. Both defer to the same file, so behaviour is the same.
