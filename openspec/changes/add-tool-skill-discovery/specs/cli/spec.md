## ADDED Requirements

### Requirement: Tool Skill Discovery

The CLI SHALL write one thin OCR skill pointer, `<skillsDir>/ocr/SKILL.md`, per distinct skills directory of the selected tools. It SHALL carry the packaged `SKILL.md` frontmatter verbatim and the line `This skill is managed by Open Code Review.`, and SHALL defer to `.ocr/skills/SKILL.md` in the project root. A `SKILL.md` without that line SHALL NOT be overwritten. A pointer problem SHALL be a warning, never a tool failure.

#### Scenario: Host tool gets its skill pointer

- **GIVEN** user runs `ocr init --tools codex`
- **WHEN** installation completes
- **THEN** `.agents/skills/ocr/SKILL.md` exists
- **AND** its frontmatter is identical to the packaged OCR `SKILL.md` frontmatter
- **AND** its body carries the marker line and references `.ocr/skills/SKILL.md` in the project root (the directory `ocr init` ran in)
- **AND** Codex command reference files are installed as before

#### Scenario: Skills directory per tool

- **GIVEN** the vendor-documented skills directories as of 2026-12-27
- **WHEN** the tool registry is read
- **THEN** Claude Code declares `.claude/skills`
- **AND** Codex, Cursor, Gemini CLI, GitHub Copilot, OpenCode and `agents` declare `.agents/skills`
- **AND** every other tool declares no skills directory

#### Scenario: Claude Code uses its own skills directory

- **GIVEN** user runs `ocr init --tools claude`
- **WHEN** installation completes
- **THEN** `.claude/skills/ocr/SKILL.md` exists
- **AND** no `.agents/skills/ocr/SKILL.md` is created

#### Scenario: Tools sharing a directory share one pointer

- **GIVEN** user runs `ocr init --tools codex,cursor,gemini`
- **WHEN** installation completes
- **THEN** exactly one pointer exists, at `.agents/skills/ocr/SKILL.md`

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

#### Scenario: Skills root pre-selects the agents target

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

#### Scenario: Unwritable skills directory

- **GIVEN** `.agents/skills` exists as a file
- **WHEN** user runs `ocr init --tools codex`
- **THEN** Codex is installed and saved as a configured tool
- **AND** the CLI prints a warning naming `.agents/skills/ocr/SKILL.md`

#### Scenario: Pointer left in an unused directory

- **GIVEN** `.claude/skills/ocr/SKILL.md` is an OCR-managed pointer and no selected tool declares `.claude/skills`
- **WHEN** user runs `ocr init` or `ocr update`
- **THEN** the pointer is not deleted
- **AND** the CLI prints a warning naming it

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
