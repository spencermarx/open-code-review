import DefaultChangelogRenderer, {
  type ChangelogChange,
} from 'nx/release/changelog-renderer';

/**
 * Co-author identities that are tools, not people. Older commits carry a
 * `Co-Authored-By: claude-flow <ruv@ruv.net>` trailer added by an agent
 * orchestration tool; Nx's default renderer credits every co-author in the
 * "Thank You" section, so it listed that tool as a contributor in every
 * release. Matched on email, which is the stable part of the trailer.
 */
export const NON_PERSON_AUTHOR_EMAILS: ReadonlySet<string> = new Set([
  'ruv@ruv.net',
]);

/**
 * The default Nx changelog renderer, minus non-person co-authors in the
 * "Thank You" section. Wired in `nx.json` under
 * `release.changelog.{workspaceChangelog,projectChangelogs}.renderer`.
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
