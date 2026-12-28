# Tasks: add-tool-skill-discovery

## 1. Registry (done in the first iteration of PR #81)

- [x] 1.1 `config.ts`: optional `commands: { dir, strategy }`; `agents` entry; `SKILL_POINTER_MARKER`, `skillPointerPath()`.
- [x] 1.2 `config.test.ts`: `agents` parses and is in `all`; `agents` has no commands.

## 2. First iteration (shipped on the branch, to be reshaped)

- [x] 2.1 Command references only for tools with `commands`; `.ocr/commands/` always populated.
- [x] 2.2 Pointer generation, foreign-file protection, once-per-directory install, warnings instead of failures.
- [x] 2.3 `agents` pre-selection, saved-tool pre-selection, legacy update resolution, stale-pointer warnings.
- [x] 2.4 `init` / `update` wiring, dry-run listing, README tables, unit + e2e tests.

## 3. Refactor onto a plan (no behaviour change)

- [x] 3.1 Pure planner `planInstall(registry, selection, disk) → Artifact[]` with `{ path, surface, content, providedFor }`.
- [x] 3.2 One writer per surface kind (command reference, skill pointer); replace the repeated `strategy` switches.
- [x] 3.3 Executor: write, skip foreign files, report; `init`, `update` and dry-run all consume one plan.
- [x] 3.4 Existing unit and e2e tests pass unchanged.

## 4. New rules (test-first)

- [x] 4.1 `skillsDir` → `skillsDirs` (every vendor-documented dir); minimum cover of selected tools; tests for Claude+Cursor, Codex+Cursor, Claude+Codex.
- [x] 4.2 Pointer frontmatter carries only `name` and `description`.
- [x] 4.3 Executor writes only when content changed; re-run is a no-op.
- [x] 4.4 Plugin detection (`ocr@aclarify` in three settings files) → `toolOverrides` in `cli-config.json`; `init` message; `update` honours saved override.
- [x] 4.5 `update --commands|--skills|--inject` filter the plan by surface.
- [x] 4.6 Stale pointers from the plan; `update --prune` removes OCR-managed ones only.
- [x] 4.7 E2E coverage for 4.1, 4.4, 4.5, 4.6.

## 5. Per-harness package delivery (operator decision 2026-12-28)

- [x] 5.1 Refactor (no behaviour change): move the Claude plugin logic behind a `package.strategy` on the registry entry; no `"claude"` checks outside the adapter.
- [x] 5.2 Saved `harnesses.<id>.delivery` replaces `toolOverrides`; the planner drops `provides` surfaces for `package`.
- [x] 5.3 Registration artifact: JSON merge into the harness's project settings (missing keys only, foreign file left alone, write-if-changed).
- [x] 5.4 `init` asks per harness with a package (pre-selected by saved choice, then detection); `--packages <tools|none>` for non-interactive runs; `update` follows the saved choice.
- [x] 5.5 Per-run warning with the strategy's install command when the package is missing on this machine.
- [x] 5.6 Unit and e2e tests (HOME isolated); README.

## 6. Docs and validation

- [x] 6.1 README tool tables (`skillsDirs`, plugin note, `--prune`).
- [x] 6.2 `nx run-many -t typecheck lint test` and `cli-e2e`.
- [ ] 6.3 One `ocr-review-loop` on PR #81 to APPROVE.
