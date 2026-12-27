# Tasks: add-tool-skill-discovery

## 1. Registry

- [x] 1.1 `config.ts`: replace `commandsDir` + `commandStrategy` with optional `commands: { dir, strategy }`; make `skillsDir` optional and set it only for vendor-confirmed tools; add the `agents` entry; add `SKILL_POINTER_MARKER` and `skillPointerPath()`.
- [x] 1.2 `config.test.ts`: `agents` parses and is in `all`; every declared `skillsDir` is one of the confirmed directories; `agents` has no commands.

## 2. Installer

- [x] 2.1 Write command reference files only for tools with `commands`; always populate `.ocr/commands/`.
- [x] 2.2 `generateSkillPointer()`: frontmatter verbatim, source line endings, marker line, root-anchored pointer.
- [x] 2.3 Write the pointer for tools with `skillsDir`; leave a foreign `SKILL.md` untouched with a warning.
- [x] 2.4 Pre-select `agents` by `.agents/skills/`, not a bare `.agents/`.
- [x] 2.5 `detectConfiguredTools`, `resolveToolsToUpdate`, `findStaleSkillPointers` (by directory, not by tool).
- [x] 2.6 Unit tests for all of the above.

## 3. Commands

- [x] 3.1 `update.ts`: use `resolveToolsToUpdate`; dry-run lists pointers; warn on stale pointers; de-duplicate warnings.
- [x] 3.2 `init.ts`: list tool ids in `--tools` help; next steps for command-less installs; warn on stale pointers.
- [x] 3.3 E2E coverage in `cli-e2e`.

## 4. Docs and validation

- [x] 4.1 README tool tables.
- [x] 4.2 `nx run-many -t typecheck lint test` and `cli-e2e`.
