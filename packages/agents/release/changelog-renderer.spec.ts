import { describe, it, expect } from 'vitest';
import type { ChangelogChange } from 'nx/release/changelog-renderer';
import OcrChangelogRenderer from './changelog-renderer';

function change(authors: { name: string; email: string }[]): ChangelogChange {
  return {
    type: 'feat',
    scope: 'cli',
    description: 'a change',
    body: '',
    isBreaking: false,
    githubReferences: [],
    authors,
    shortHash: 'abc1234',
    revertedHashes: [],
    affectedProjects: '*',
  } as ChangelogChange;
}

async function render(changes: ChangelogChange[]): Promise<string> {
  const renderer = new OcrChangelogRenderer({
    changes,
    changelogEntryVersion: '9.9.9',
    project: null,
    entryWhenNoChanges: false,
    isVersionPlans: false,
    changelogRenderOptions: {
      authors: true,
      applyUsernameToAuthors: false,
      versionTitleDate: false,
    },
    conventionalCommitsConfig: {
      types: {
        feat: { semverBump: 'minor', changelog: { title: 'Features' } },
      },
    },
    // No remote repo data: the renderer skips GitHub username lookup.
    remoteReleaseClient: { getRemoteRepoData: () => null },
  } as unknown as ConstructorParameters<typeof OcrChangelogRenderer>[0]);
  return renderer.render();
}

describe('OcrChangelogRenderer', () => {
  it('leaves the claude-flow tool out of the Thank You section', async () => {
    const out = await render([
      change([
        { name: 'Spencer Marx', email: 'spencer@example.com' },
        { name: 'claude-flow', email: 'ruv@ruv.net' },
      ]),
    ]);

    expect(out).toContain('### ❤️ Thank You');
    expect(out).toContain('- Spencer Marx');
    expect(out).not.toContain('claude-flow');
  });

  it('matches the tool by email regardless of case', async () => {
    const out = await render([
      change([
        { name: 'Spencer Marx', email: 'spencer@example.com' },
        { name: 'claude-flow', email: 'RUV@ruv.net' },
      ]),
    ]);

    expect(out).not.toContain('claude-flow');
  });

  it('keeps every real contributor', async () => {
    const out = await render([
      change([{ name: 'Spencer Marx', email: 'spencer@example.com' }]),
      change([{ name: 'i-falomkin', email: 'i-falomkin@example.com' }]),
    ]);

    expect(out).toContain('- Spencer Marx');
    expect(out).toContain('- i-falomkin');
  });

  it('still renders the change itself when its only co-author is dropped', async () => {
    const out = await render([
      change([{ name: 'claude-flow', email: 'ruv@ruv.net' }]),
    ]);

    expect(out).toContain('a change');
    expect(out).not.toContain('Thank You');
  });
});
