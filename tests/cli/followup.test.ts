import { describe, expect, test } from 'vitest';
import type { SessionMetadata } from '../../src/sessionStore.js';
import { readCliOptionValue, resolveFollowupThreadUrl } from '../../src/cli/followup.js';

function makeMeta(overrides: Partial<SessionMetadata>): SessionMetadata {
  return {
    id: 'test-session',
    createdAt: '2026-02-15T00:00:00.000Z',
    status: 'running',
    options: {},
    ...overrides,
  };
}

describe('followup helpers', () => {
  test('readCliOptionValue reads both split and equals forms', () => {
    const argv = ['followup', 'slug', '--slug', 'my-slug', '--model=gpt-5.2-pro'];
    expect(readCliOptionValue(argv, '--slug', '-s')).toBe('my-slug');
    expect(readCliOptionValue(argv, '--model', '-m')).toBe('gpt-5.2-pro');
  });

  test('readCliOptionValue ignores missing values in split/equals forms', () => {
    const splitMissing = ['followup', 'slug', '--model', '--wait'];
    const equalsMissing = ['followup', 'slug', '--model='];
    expect(readCliOptionValue(splitMissing, '--model', '-m')).toBeUndefined();
    expect(readCliOptionValue(equalsMissing, '--model', '-m')).toBeUndefined();
  });

  test('resolveFollowupThreadUrl prefers runtime thread URL', async () => {
    const metadata = makeMeta({
      browser: {
        runtime: {
          tabUrl: 'https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2',
        },
      },
    });
    const resolved = await resolveFollowupThreadUrl(metadata);
    expect(resolved).toBe('https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2');
  });

  test('resolveFollowupThreadUrl prefers configured thread URL before CDP', async () => {
    const metadata = makeMeta({
      browser: {
        config: {
          url: 'https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2',
        },
        runtime: { tabUrl: 'https://chatgpt.com/g/g-p-abc/project' },
      },
    });
    const resolved = await resolveFollowupThreadUrl(metadata);
    expect(resolved).toBe('https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2');
  });

  test('resolveFollowupThreadUrl normalizes query/hash away', async () => {
    const metadata = makeMeta({
      browser: {
        config: {
          url: 'https://chatgpt.com/g/g-p-abc/c/22222222-2222-2222-2222-222222222222?model=gpt-5.2-pro#composer',
        },
        runtime: {},
      },
    });
    const resolved = await resolveFollowupThreadUrl(metadata);
    expect(resolved).toBe('https://chatgpt.com/g/g-p-abc/c/22222222-2222-2222-2222-222222222222');
  });

  test('resolveFollowupThreadUrl rejects project-only metadata', async () => {
    const metadata = makeMeta({
      browser: {
        config: {
          url: 'https://chatgpt.com/g/g-p-abc/project',
        },
        runtime: {
          tabUrl: 'https://chatgpt.com/g/g-p-abc/project',
        },
      },
    });
    const resolved = await resolveFollowupThreadUrl(metadata);
    expect(resolved).toBeNull();
  });

  test('resolveFollowupThreadUrl does not infer from conversationId alone', async () => {
    const metadata = makeMeta({
      browser: {
        config: {
          url: 'https://chatgpt.com/g/g-p-abc/project',
        },
        runtime: {
          tabUrl: 'https://chatgpt.com/g/g-p-abc/project',
          conversationId: '69911260-768c-8397-8163-a32cff69f7f2',
        },
      },
    });
    const resolved = await resolveFollowupThreadUrl(metadata);
    expect(resolved).toBeNull();
  });

  test('resolveFollowupThreadUrl rejects non-chatgpt hosts', async () => {
    const metadata = makeMeta({
      browser: {
        config: {
          url: 'https://example.com/c/69911260-768c-8397-8163-a32cff69f7f2',
        },
        runtime: {
          tabUrl: 'https://example.com/c/69911260-768c-8397-8163-a32cff69f7f2',
        },
      },
    });
    const resolved = await resolveFollowupThreadUrl(metadata);
    expect(resolved).toBeNull();
  });
});
