## ADDED Requirements

### Requirement: Install Plan

The CLI SHALL compute every file `ocr init` and `ocr update` write as one plan: a pure function of the tool registry, the saved selection and the files on disk. The same plan SHALL drive the real run, `--dry-run`, stale-file reports and pruning. The executor SHALL write a file only when its content differs, and SHALL never overwrite or delete a file OCR did not write.

#### Scenario: Re-running changes nothing

- **GIVEN** a project where `ocr init` has completed
- **WHEN** user runs `ocr update` with the same CLI version
- **THEN** no tool command reference, skill pointer or instruction file is rewritten
- **AND** a Windows checkout that turned those files' line endings into CRLF counts as unchanged

#### Scenario: Dry run prints the plan

- **GIVEN** an OCR install
- **WHEN** user runs `ocr update --dry-run`
- **THEN** the CLI lists exactly the files the real run would write, from the same plan
- **AND** no file is modified

### Requirement: Tool Skill Discovery

Each tool SHALL declare every project skills directory its vendor documents it scanning. The CLI SHALL write the fewest thin pointers, `<dir>/ocr/SKILL.md`, that reach every selected tool, preferring a cover in which no tool reads two. A pointer SHALL carry only the packaged `name` and `description`, the line `This skill is managed by Open Code Review.`, and SHALL defer to `.ocr/skills/SKILL.md` in the project root. A pointer problem SHALL be a warning, never a tool failure.

#### Scenario: Skills directories per tool

- **GIVEN** the vendor-documented skills directories as of 2026-12-27
- **WHEN** the tool registry is read
- **THEN** Claude Code declares `.claude/skills`
- **AND** Codex and `agents` declare `.agents/skills`
- **AND** Cursor declares `.agents/skills`, `.cursor/skills`, `.claude/skills` and `.codex/skills`
- **AND** Gemini CLI declares `.agents/skills` and `.gemini/skills`
- **AND** GitHub Copilot declares `.agents/skills`, `.github/skills` and `.claude/skills`
- **AND** OpenCode declares `.agents/skills`, `.opencode/skills` and `.claude/skills`
- **AND** every other tool declares no skills directory

#### Scenario: Host tool gets its skill pointer

- **GIVEN** user runs `ocr init --tools codex`
- **WHEN** installation completes
- **THEN** `.agents/skills/ocr/SKILL.md` exists
- **AND** its frontmatter holds only the packaged `name` and `description`
- **AND** its body carries the marker line and references `.ocr/skills/SKILL.md` in the project root
- **AND** Codex command reference files are installed as before

#### Scenario: One directory reaches several tools

- **GIVEN** user runs `ocr init --tools claude,cursor`
- **WHEN** installation completes
- **THEN** the only pointer is `.claude/skills/ocr/SKILL.md`

#### Scenario: Shared vendor-neutral directory

- **GIVEN** user runs `ocr init --tools codex,cursor,gemini`
- **WHEN** installation completes
- **THEN** the only pointer is `.agents/skills/ocr/SKILL.md`

#### Scenario: No single directory reaches every tool

- **GIVEN** user runs `ocr init --tools claude,codex`
- **WHEN** installation completes
- **THEN** `.claude/skills/ocr/SKILL.md` and `.agents/skills/ocr/SKILL.md` both exist with identical content

#### Scenario: Equal-size covers prefer no duplicate

- **GIVEN** user runs `ocr init --tools claude,gemini,cursor`
- **WHEN** installation completes
- **THEN** the pointers are `.claude/skills/ocr/SKILL.md` and `.gemini/skills/ocr/SKILL.md`, so Cursor reads one

#### Scenario: Pointer does not change across releases

- **GIVEN** a pointer written by one CLI release
- **WHEN** a later release whose packaged `name` and `description` are unchanged runs `ocr update`
- **THEN** the pointer file is not rewritten

#### Scenario: Tool without a confirmed skills directory

- **GIVEN** user runs `ocr init --tools windsurf`
- **WHEN** installation completes
- **THEN** no skill pointer is written

#### Scenario: Target for unlisted agents

- **GIVEN** user runs `ocr init --tools agents`
- **WHEN** installation completes
- **THEN** `.agents/skills/ocr/SKILL.md` exists
- **AND** no command reference files are written under `.agents/`
- **AND** the "Next steps" output does not advertise `/ocr:review`

#### Scenario: Existing install gains the pointer on update

- **GIVEN** an install with `claude` saved as a configured tool and no `.claude/skills/ocr/SKILL.md`
- **WHEN** user runs `ocr update`
- **THEN** `.claude/skills/ocr/SKILL.md` is written
- **AND** `ocr update --dry-run` lists it among the files it would update

#### Scenario: Foreign SKILL.md is preserved

- **GIVEN** `.agents/skills/ocr/SKILL.md` exists without the marker line
- **WHEN** user runs `ocr init --tools codex` or `ocr update`
- **THEN** the file is left unchanged
- **AND** the CLI prints one warning naming the file

#### Scenario: Unwritable skills directory

- **GIVEN** `.agents/skills` exists as a file
- **WHEN** user runs `ocr init --tools codex`
- **THEN** Codex is installed and saved as a configured tool
- **AND** the CLI prints a warning naming `.agents/skills/ocr/SKILL.md`

### Requirement: Claude Code Plugin Detection

When the OCR Claude Code plugin (`ocr@aclarify`) is enabled in a Claude settings file (local over project over user), the CLI SHALL skip the Claude Code skill pointer and command references and SHALL name that file. `init` and `update` SHALL detect this on every run and SHALL NOT save it. An explicit `toolOverrides.claude` in `.ocr/cli-config.json` SHALL win.

#### Scenario: Plugin enabled

- **GIVEN** `.claude/settings.json` has `"enabledPlugins": { "ocr@aclarify": true }`
- **WHEN** user runs `ocr init --tools claude`, then `ocr update`
- **THEN** neither `.claude/skills/ocr/SKILL.md` nor `.claude/commands/ocr/` is written
- **AND** each run prints that the OCR plugin is enabled in `.claude/settings.json`
- **AND** `.ocr/cli-config.json` gains no `toolOverrides`

#### Scenario: Plugin enabled only for one developer

- **GIVEN** one developer enables the plugin in `~/.claude/settings.json` and commits `.ocr/`
- **WHEN** a teammate without the plugin runs `ocr update`
- **THEN** the teammate gets the Claude Code skill pointer and command references

#### Scenario: Plugin covers only Claude Code

- **GIVEN** the OCR plugin is enabled
- **WHEN** user runs `ocr init --tools claude,cursor`
- **THEN** the only pointer is `.agents/skills/ocr/SKILL.md`

#### Scenario: Older install gains the plugin

- **GIVEN** an install with `claude` that has `.claude/skills/ocr/SKILL.md` and `.claude/commands/ocr/`
- **WHEN** the plugin is enabled and user runs `ocr update`
- **THEN** the CLI reports the pointer as stale and the command directory as provided by the plugin

#### Scenario: User turns the project install back on

- **GIVEN** the plugin is enabled and `.ocr/cli-config.json` sets `toolOverrides.claude` to `{ "skills": true, "commands": true }`
- **WHEN** user runs `ocr update`
- **THEN** `.claude/skills/ocr/SKILL.md` and `.claude/commands/ocr/` are written

### Requirement: Stale Pointer Pruning

The CLI SHALL report OCR-managed skill pointers that the current plan no longer needs, and SHALL delete them only on request. Files without the marker line SHALL never be deleted.

#### Scenario: Stale pointer reported

- **GIVEN** `.claude/skills/ocr/SKILL.md` is an OCR-managed pointer the plan does not need
- **WHEN** user runs `ocr init` or `ocr update`
- **THEN** the pointer is not deleted
- **AND** the CLI prints a warning naming it and `ocr update --prune`

#### Scenario: Last pointer a tool reads is kept

- **GIVEN** selected tools `codex,cursor`, a foreign `.agents/skills/ocr/SKILL.md`, and an OCR-managed `.claude/skills/ocr/SKILL.md`
- **WHEN** user runs `ocr update --prune`
- **THEN** `.claude/skills/ocr/SKILL.md` is kept, because it is the only OCR pointer Cursor can read

#### Scenario: Prune on request

- **GIVEN** the same stale pointer
- **WHEN** user runs `ocr update --prune`
- **THEN** the pointer and its empty `ocr/` directory are removed
- **AND** a stale `SKILL.md` without the marker line is left in place

## MODIFIED Requirements

### Requirement: Supported AI Tools

The CLI SHALL support initialization for each AI coding environment in its tool registry, and SHALL accept `agents` as a target for unlisted agents that read `.agents/skills/`.

#### Scenario: List available tools

- **GIVEN** user runs `ocr init --help`
- **WHEN** help is displayed
- **THEN** all supported tool IDs are listed in the `--tools` option description

#### Scenario: Registry contents

- **GIVEN** the tool registry
- **WHEN** its IDs and config directories are read
- **THEN** it contains Amazon Q Developer (`.aws/amazonq`), Augment (`.augment`), Claude Code (`.claude`), Cline (`.cline`), Codex (`.codex`), Continue (`.continue`), Cursor (`.cursor`), Gemini CLI (`.gemini`), GitHub Copilot (`.github`), Kilo Code (`.kilocode`), OpenCode (`.opencode`), Qoder (`.qoder`), RooCode (`.roo`), Windsurf (`.windsurf`) and Other agents (`agents`, `.agents`)

#### Scenario: Agents target pre-selected by a skills root

- **GIVEN** the project's `.agents/skills/` holds a skill other than OCR's own pointer
- **WHEN** user runs `ocr init` interactively
- **THEN** the `agents` target is pre-selected
- **AND** a bare `.agents/` directory without `skills/` does not pre-select it

#### Scenario: Saved tools stay pre-selected on re-init

- **GIVEN** a previous `ocr init --tools agents`
- **WHEN** user runs `ocr init` interactively
- **THEN** the `agents` target is pre-selected

#### Scenario: Legacy update adopts agents only through an owned pointer

- **GIVEN** no tools are saved in the CLI config and `.agents/skills/` exists without an OCR-managed pointer, or with one that an adopted tool such as Codex accounts for
- **WHEN** user runs `ocr update`
- **THEN** the `agents` target is not adopted

### Requirement: Tool-Specific Command Installation

The CLI SHALL install commands using the appropriate naming convention for each AI tool that declares a commands directory. A target without one (`agents`) SHALL receive no command reference files; the full commands SHALL still be installed to `.ocr/commands/`.

#### Scenario: Subdirectory convention (Claude Code, Cursor, etc.)

- **GIVEN** user runs `ocr init --tools claude`
- **WHEN** installation completes
- **THEN** commands are installed to `.claude/commands/ocr/`
- **AND** command files are named without prefix (e.g., `doctor.md`)
- **AND** slash command format is `/ocr:doctor`

#### Scenario: Flat-prefixed convention (Windsurf)

- **GIVEN** user runs `ocr init --tools windsurf`
- **WHEN** installation completes
- **THEN** commands are installed directly to `.windsurf/workflows/`
- **AND** command files are prefixed (e.g., `ocr-doctor.md`)
- **AND** slash command format is `/ocr-doctor`

### Requirement: Update Command

The CLI SHALL provide an `update` command that refreshes OCR assets when the package is upgraded, without requiring full re-initialization. Its surface flags SHALL filter the install plan: `--commands` selects `.ocr/commands/` and command references, `--skills` selects `.ocr/skills/` and skill pointers, and `--inject` selects instruction-file blocks.

#### Scenario: Update all assets

- **GIVEN** user has OCR installed and upgrades `@open-code-review/cli`
- **WHEN** user runs `ocr update`
- **THEN** OCR commands/workflows are updated for all configured tools
- **AND** AGENTS.md/CLAUDE.md managed blocks are refreshed
- **AND** .ocr/skills/ is updated with latest skill files
- **AND** skill pointers are refreshed

#### Scenario: Update specific components

- **GIVEN** user runs `ocr update --commands`
- **WHEN** the command executes
- **THEN** only `.ocr/commands/` and tool command references are updated
- **AND** `.ocr/skills/` and skill pointers are not modified
- **AND** AGENTS.md injection is skipped

#### Scenario: Update only skills and assets

- **GIVEN** user runs `ocr update --skills`
- **WHEN** the command executes
- **THEN** .ocr/skills/ is updated including:
  - SKILL.md (main skill)
  - references/ (workflow, discourse)
  - assets/reviewer-template.md
  - assets/standards/README.md
- **AND** skill pointers are refreshed
- **AND** the following are preserved (not modified):
  - .ocr/config.yaml
  - .ocr/skills/references/reviewers/ (all reviewer personas)
- **AND** tool command references are not modified
- **AND** AGENTS.md injection is skipped

#### Scenario: Update only AGENTS.md injection

- **GIVEN** user runs `ocr update --inject`
- **WHEN** the command executes
- **THEN** only AGENTS.md and CLAUDE.md managed blocks are refreshed
- **AND** commands/skills are not modified

#### Scenario: Detect configured tools

- **GIVEN** user previously ran `ocr init` for Claude Code and Windsurf
- **WHEN** user runs `ocr update`
- **THEN** only Claude Code and Windsurf assets are updated
- **AND** unconfigured tools are not affected

#### Scenario: No OCR installation found

- **GIVEN** user runs `ocr update` in a project without `.ocr/` directory
- **WHEN** the command executes
- **THEN** error message instructs user to run `ocr init` first

#### Scenario: Show what would be updated

- **GIVEN** user runs `ocr update --dry-run`
- **WHEN** the command executes
- **THEN** list of files that would be updated is displayed
- **AND** list of preserved files is displayed
- **AND** no files are actually modified
