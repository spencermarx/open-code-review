import { describe, it, expect } from 'vitest';
import type { ChangelogChange } from 'nx/release/changelog-renderer';
import OcrChangelogRenderer, {
  NON_PERSON_AUTHOR_EMAILS,
} from './changelog-renderer';

const SPENCER = { name: 'Spencer Marx', email: 'spencer@example.com' };
const TOOL = { name: 'some-tool', email: 'ruv@ruv.net' };

function change(
  authors: { name: string; email: string }[],
  overrides: Partial<ChangelogChange> = {},
): ChangelogChange {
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
    ...overrides,
  } as ChangelogChange;
}

async function render(
  changes: ChangelogChange[],
  project: string | null = null,
): Promise<string> {
  const renderer = new OcrChangelogRenderer({
    changes,
    changelogEntryVersion: '9.9.9',
    project,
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
  // The it.each below follows the set, so it cannot see an entry removed.
  // This case is the guard on which tools the set must hold.
  it('lists the known tool identities', () => {
    expect([...NON_PERSON_AUTHOR_EMAILS]).toEqual(
      expect.arrayContaining(['ruv@ruv.net', 'noreply@anthropic.com']),
    );
  });

  it.each([...NON_PERSON_AUTHOR_EMAILS])(
    'leaves the tool with email %s out of the Thank You section',
    async (email) => {
      const out = await render([
        change([SPENCER, { name: 'some-tool', email }]),
      ]);

      expect(out).toContain('### ❤️ Thank You');
      expect(out).toContain('- Spencer Marx');
      expect(out).not.toContain('some-tool');
    },
  );

  it('drops Claude co-authors whatever model name they carry', async () => {
    const names = ['Claude', 'Claude Opus 5.5', 'Claude Sonnet 4.5'];
    const out = await render(
      names.map((name) =>
        change([SPENCER, { name, email: 'noreply@anthropic.com' }]),
      ),
    );

    expect(out).toContain('- Spencer Marx');
    expect(out).not.toContain('Claude');
  });

  it('matches the tool by email regardless of case', async () => {
    const out = await render([
      change([SPENCER, { name: 'some-tool', email: 'RUV@ruv.net' }]),
    ]);

    expect(out).not.toContain('some-tool');
  });

  it('keeps every real contributor', async () => {
    const out = await render([
      change([SPENCER]),
      change([{ name: 'i-falomkin', email: 'i-falomkin@example.com' }]),
    ]);

    expect(out).toContain('- Spencer Marx');
    expect(out).toContain('- i-falomkin');
  });

  it('still renders the change when all of its authors are filtered out', async () => {
    const out = await render([change([TOOL])]);

    expect(out).toContain('a change');
    expect(out).not.toContain('Thank You');
  });

  it('keeps the per-project filter in a project changelog', async () => {
    const out = await render(
      [
        change([SPENCER, TOOL], {
          description: 'agents change',
          affectedProjects: ['agents'],
        }),
        change([{ name: 'Other Person', email: 'other@example.com' }], {
          description: 'cli-only change',
          affectedProjects: ['cli'],
        }),
      ],
      'agents',
    );

    expect(out).toContain('agents change');
    expect(out).not.toContain('cli-only change');
    expect(out).not.toContain('Other Person');
    expect(out).toContain('- Spencer Marx');
    expect(out).not.toContain('some-tool');
  });
});
