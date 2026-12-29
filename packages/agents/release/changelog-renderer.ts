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
 * `filterChanges` is called from the base class constructor, before this
 * class's own fields are initialized. Anything it reads must live at module
 * scope, like `NON_PERSON_AUTHOR_EMAILS`, never in an instance field: a field
 * would still be `undefined` there, and the release would crash while
 * rendering the changelog.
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
