import { describe, expect, test } from 'vitest';
import type { SessionMetadata } from '../../src/sessionStore.js';
import {
  buildThreadUrlFromBase,
  extractProjectToken,
  normalizeProjectToken,
  readCliOptionValue,
  resolveFollowupThreadUrl,
} from '../../src/cli/followup.js';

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
  test('buildThreadUrlFromBase derives thread URL from project URL', () => {
    const url = buildThreadUrlFromBase(
      'https://chatgpt.com/g/g-p-6990d032aefc819190d696f849ad7e53-sclp/project',
      '69911260-768c-8397-8163-a32cff69f7f2',
    );
    expect(url).toBe(
      'https://chatgpt.com/g/g-p-6990d032aefc819190d696f849ad7e53-sclp/c/69911260-768c-8397-8163-a32cff69f7f2',
    );
  });

  test('buildThreadUrlFromBase replaces existing thread ID', () => {
    const url = buildThreadUrlFromBase(
      'https://chatgpt.com/g/g-p-6990d032aefc819190d696f849ad7e53-sclp/c/11111111-1111-1111-1111-111111111111',
      '22222222-2222-2222-2222-222222222222',
    );
    expect(url).toBe(
      'https://chatgpt.com/g/g-p-6990d032aefc819190d696f849ad7e53-sclp/c/22222222-2222-2222-2222-222222222222',
    );
  });

  test('extractProjectToken and normalizeProjectToken keep stable project IDs', () => {
    expect(extractProjectToken('https://chatgpt.com/g/g-p-6990d032aefc819190d696f849ad7e53-sclp/project')).toBe(
      'g-p-6990d032aefc819190d696f849ad7e53-sclp',
    );
    expect(normalizeProjectToken('g-p-6990d032aefc819190d696f849ad7e53-sclp')).toBe(
      'g-p-6990d032aefc819190d696f849ad7e53',
    );
  });

  test('readCliOptionValue reads both split and equals forms', () => {
    const argv = ['followup', 'slug', '--slug', 'my-slug', '--model=gpt-5.2-pro'];
    expect(readCliOptionValue(argv, '--slug', '-s')).toBe('my-slug');
    expect(readCliOptionValue(argv, '--model', '-m')).toBe('gpt-5.2-pro');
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
        runtime: {
          chromePort: 9224,
        },
      },
    });
    const resolved = await resolveFollowupThreadUrl(metadata, {
      listTargets: async () => [{ url: 'https://chatgpt.com/g/g-p-other/c/other' }],
    });
    expect(resolved).toBe('https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2');
  });

  test('resolveFollowupThreadUrl can match CDP target ID', async () => {
    const metadata = makeMeta({
      browser: {
        config: {
          url: 'https://chatgpt.com/g/g-p-abc/project',
        },
        runtime: {
          chromePort: 9224,
          chromeHost: '127.0.0.1',
          chromeTargetId: 'target-2',
        },
      },
    });
    const resolved = await resolveFollowupThreadUrl(metadata, {
      listTargets: async () => [
        { targetId: 'target-1', url: 'https://chatgpt.com/g/g-p-abc/c/11111111-1111-1111-1111-111111111111' },
        { targetId: 'target-2', url: 'https://chatgpt.com/g/g-p-abc/c/22222222-2222-2222-2222-222222222222' },
      ],
    });
    expect(resolved).toBe('https://chatgpt.com/g/g-p-abc/c/22222222-2222-2222-2222-222222222222');
  });

  test('resolveFollowupThreadUrl falls back to conversationId-derived URL', async () => {
    const metadata = makeMeta({
      browser: {
        config: {
          url: 'https://chatgpt.com/g/g-p-abc/project',
        },
        runtime: {
          conversationId: '69911260-768c-8397-8163-a32cff69f7f2',
        },
      },
    });
    const resolved = await resolveFollowupThreadUrl(metadata);
    expect(resolved).toBe('https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2');
  });
});
