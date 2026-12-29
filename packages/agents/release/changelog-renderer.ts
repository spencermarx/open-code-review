import DefaultChangelogRenderer, {
  type ChangelogChange,
} from 'nx/release/changelog-renderer';

/**
 * Co-author identities that are tools, not people. Nx's default renderer
 * credits every `Co-Authored-By` trailer in the "Thank You" section, so a tool
 * that signs commits would be listed as a contributor in every release:
 *
 * - `claude-flow <ruv@ruv.net>`: an agent orchestration tool on older commits.
 * - `Claude <noreply@anthropic.com>`: AI coding assistants. The name carries
 *   the model ("Claude Opus 5.5", ...) and changes; the email does not.
 *
 * Matched on email, which is the stable part of the trailer, ignoring case.
 */
export const NON_PERSON_AUTHOR_EMAILS: ReadonlySet<string> = new Set(
  ['ruv@ruv.net', 'noreply@anthropic.com'].map((email) => email.toLowerCase()),
);

/**
 * The default Nx changelog renderer, minus non-person co-authors in the
 * "Thank You" section. It renders the workspace changelog (and so the GitHub
 * release) as well as every project changelog, not just this package's: it
 * is wired in `nx.json` under
 * `release.changelog.{workspaceChangelog,projectChangelogs}.renderer`, and
 * lives here beside `version-actions.ts`, the other release hook.
 *
 * `filterChanges` is the first thing the base class constructor does, so no
 * `this` property is set when it runs: not this class's fields, and not the
 * base class's own `project`, `changelogRenderOptions` or
 * `conventionalCommitsConfig`. Use only its arguments and module-scope values,
 * like `NON_PERSON_AUTHOR_EMAILS`. Reading a `this` property there gets
 * `undefined`, which can crash the release or quietly change the changelog.
 */
export default class OcrChangelogRenderer extends DefaultChangelogRenderer {
  protected override filterChanges(
    changes: ChangelogChange[],
    project: string | null,
  ): ChangelogChange[] {
    return super.filterChanges(changes, project).map((change) =>
      change.authors
        ? {
            ...change,
            authors: change.authors.filter(
              (author) =>
                !NON_PERSON_AUTHOR_EMAILS.has(author.email.toLowerCase()),
            ),
          }
        : change,
    );
  }
}
