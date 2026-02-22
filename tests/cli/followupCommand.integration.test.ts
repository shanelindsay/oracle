import { describe, expect, test } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sessionStore } from '../../src/sessionStore.js';
import { setOracleHomeDirOverrideForTest } from '../../src/oracleHome.js';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.join(process.cwd(), 'bin', 'oracle-cli.ts');
const INTEGRATION_TIMEOUT = process.platform === 'win32' ? 60000 : 30000;

function toStderr(error: unknown): string {
  if (error && typeof error === 'object' && 'stderr' in error) {
    return String((error as { stderr?: unknown }).stderr ?? '');
  }
  return String(error);
}

async function runCliExpectFailure(args: string[], oracleHome: string): Promise<string> {
  try {
    await execFileAsync(
      process.execPath,
      ['--import', 'tsx', CLI_ENTRY, ...args],
      {
        env: {
          ...process.env,
          // biome-ignore lint/style/useNamingConvention: env var name
          ORACLE_HOME_DIR: oracleHome,
          // biome-ignore lint/style/useNamingConvention: env var name
          ORACLE_DISABLE_KEYTAR: '1',
          // biome-ignore lint/style/useNamingConvention: env var name
          ORACLE_NO_DETACH: '1',
        },
      },
    );
    throw new Error('Expected oracle CLI to fail but it succeeded.');
  } catch (error) {
    return toStderr(error);
  }
}

describe('followup command integration', () => {
  test('requires a follow-up prompt', async () => {
    const oracleHome = await mkdtemp(path.join(os.tmpdir(), 'oracle-followup-prompt-'));
    setOracleHomeDirOverrideForTest(oracleHome);
    try {
      await sessionStore.ensureStorage();
      const meta = await sessionStore.createSession(
        {
          prompt: 'Seed browser session',
          model: 'gpt-5.2-pro',
          mode: 'browser',
          browserConfig: {
            url: 'https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2',
          },
        },
        process.cwd(),
      );

      const stderr = await runCliExpectFailure(['followup', meta.id], oracleHome);
      expect(stderr).toMatch(/Follow-up prompt is required/i);
    } finally {
      setOracleHomeDirOverrideForTest(null);
      await rm(oracleHome, { recursive: true, force: true });
    }
  }, INTEGRATION_TIMEOUT);

  test('rejects follow-up against non-browser sessions', async () => {
    const oracleHome = await mkdtemp(path.join(os.tmpdir(), 'oracle-followup-mode-'));
    setOracleHomeDirOverrideForTest(oracleHome);
    try {
      await sessionStore.ensureStorage();
      const meta = await sessionStore.createSession(
        {
          prompt: 'Seed api session',
          model: 'gpt-5.1',
          mode: 'api',
        },
        process.cwd(),
      );

      const stderr = await runCliExpectFailure(['followup', meta.id, '--prompt', 'Continue this thread'], oracleHome);
      expect(stderr).toMatch(/is not a browser session/i);
    } finally {
      setOracleHomeDirOverrideForTest(null);
      await rm(oracleHome, { recursive: true, force: true });
    }
  }, INTEGRATION_TIMEOUT);

  test('errors when no thread URL can be recovered', async () => {
    const oracleHome = await mkdtemp(path.join(os.tmpdir(), 'oracle-followup-thread-'));
    setOracleHomeDirOverrideForTest(oracleHome);
    try {
      await sessionStore.ensureStorage();
      const meta = await sessionStore.createSession(
        {
          prompt: 'Seed browser session without runtime',
          model: 'gpt-5.2-pro',
          mode: 'browser',
          browserConfig: {
            url: 'https://chatgpt.com/g/g-p-abc/project',
          },
        },
        process.cwd(),
      );

      const stderr = await runCliExpectFailure(['followup', meta.id, '--prompt', 'Continue this thread'], oracleHome);
      expect(stderr).toMatch(/does not have a recoverable thread URL/i);
    } finally {
      setOracleHomeDirOverrideForTest(null);
      await rm(oracleHome, { recursive: true, force: true });
    }
  }, INTEGRATION_TIMEOUT);

  test('does not infer thread URL from conversationId alone', async () => {
    const oracleHome = await mkdtemp(path.join(os.tmpdir(), 'oracle-followup-conversation-id-'));
    setOracleHomeDirOverrideForTest(oracleHome);
    try {
      await sessionStore.ensureStorage();
      const meta = await sessionStore.createSession(
        {
          prompt: 'Seed browser session with conversation id only',
          model: 'gpt-5.2-pro',
          mode: 'browser',
          browserConfig: {
            url: 'https://chatgpt.com/g/g-p-abc/project',
          },
        },
        process.cwd(),
      );
      await sessionStore.updateSession(meta.id, {
        browser: {
          config: { url: 'https://chatgpt.com/g/g-p-abc/project' },
          runtime: {
            tabUrl: 'https://chatgpt.com/g/g-p-abc/project',
            conversationId: '69911260-768c-8397-8163-a32cff69f7f2',
          },
        },
      });

      const stderr = await runCliExpectFailure(['followup', meta.id, '--prompt', 'Continue this thread'], oracleHome);
      expect(stderr).toMatch(/does not have a recoverable thread URL/i);
    } finally {
      setOracleHomeDirOverrideForTest(null);
      await rm(oracleHome, { recursive: true, force: true });
    }
  }, INTEGRATION_TIMEOUT);

  test('creates a follow-up session when thread URL is recoverable', async () => {
    const oracleHome = await mkdtemp(path.join(os.tmpdir(), 'oracle-followup-success-'));
    setOracleHomeDirOverrideForTest(oracleHome);
    try {
      await sessionStore.ensureStorage();
      const source = await sessionStore.createSession(
        {
          prompt: 'Seed browser session',
          model: 'gpt-5.2-pro',
          mode: 'browser',
          browserConfig: {
            url: 'https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2',
          },
        },
        process.cwd(),
      );

      const followupPrompt = 'Apply patchable edits only.';
      const stderr = await runCliExpectFailure(
        [
          'followup',
          source.id,
          '--prompt',
          followupPrompt,
          '--slug',
          'follow-up-edit-pass',
          '--no-wait',
        ],
        oracleHome,
      );
      expect(stderr).not.toMatch(/Follow-up prompt is required/i);
      expect(stderr).not.toMatch(/is not a browser session/i);
      expect(stderr).not.toMatch(/recoverable thread URL/i);

      const sessions = await sessionStore.listSessions();
      const created = sessions.find((entry) => entry.id === 'follow-up-edit-pass');
      expect(created).toBeDefined();
      expect(created?.options.prompt).toBe(followupPrompt);
      expect(created?.mode).toBe('browser');
      expect(created?.browser?.config?.url).toBe(
        'https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2',
      );
    } finally {
      setOracleHomeDirOverrideForTest(null);
      await rm(oracleHome, { recursive: true, force: true });
    }
  }, INTEGRATION_TIMEOUT);

  test('applies model override to follow-up session metadata and browser target', async () => {
    const oracleHome = await mkdtemp(path.join(os.tmpdir(), 'oracle-followup-model-override-'));
    setOracleHomeDirOverrideForTest(oracleHome);
    try {
      await sessionStore.ensureStorage();
      const source = await sessionStore.createSession(
        {
          prompt: 'Seed browser session',
          model: 'gpt-5.2-instant',
          mode: 'browser',
          browserConfig: {
            url: 'https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2',
            desiredModel: 'GPT-5.2 Instant',
          },
        },
        process.cwd(),
      );

      const stderr = await runCliExpectFailure(
        [
          'followup',
          source.id,
          '--prompt',
          'Continue with model override',
          '--model',
          'gpt-5.2-pro',
          '--slug',
          'follow-up-model-override',
          '--no-wait',
        ],
        oracleHome,
      );
      expect(stderr).not.toMatch(/recoverable thread URL/i);

      const sessions = await sessionStore.listSessions();
      const created = sessions.find((entry) => entry.id === 'follow-up-model-override');
      expect(created).toBeDefined();
      expect(created?.model).toBe('gpt-5.2-pro');
      expect(created?.options.model).toBe('gpt-5.2-pro');
      expect(created?.options.models).toEqual(['gpt-5.2-pro']);
      expect(created?.browser?.config?.desiredModel).toBe('GPT-5.2 Pro');
      expect(created?.options.browserConfig?.desiredModel).toBe('GPT-5.2 Pro');
    } finally {
      setOracleHomeDirOverrideForTest(null);
      await rm(oracleHome, { recursive: true, force: true });
    }
  }, INTEGRATION_TIMEOUT);

  test('normalizes follow-up custom slugs with more than five words', async () => {
    const oracleHome = await mkdtemp(path.join(os.tmpdir(), 'oracle-followup-long-slug-'));
    setOracleHomeDirOverrideForTest(oracleHome);
    try {
      await sessionStore.ensureStorage();
      const source = await sessionStore.createSession(
        {
          prompt: 'Seed browser session',
          model: 'gpt-5.2-pro',
          mode: 'browser',
          browserConfig: {
            url: 'https://chatgpt.com/g/g-p-abc/c/69911260-768c-8397-8163-a32cff69f7f2',
          },
        },
        process.cwd(),
      );

      const stderr = await runCliExpectFailure(
        [
          'followup',
          source.id,
          '--prompt',
          'Continue with edits',
          '--slug',
          'one-two-three-four-five-six',
          '--no-wait',
        ],
        oracleHome,
      );
      expect(stderr).not.toMatch(/Custom slug/i);

      const sessions = await sessionStore.listSessions();
      const created = sessions.find((entry) => entry.id === 'one-two-three-four-five');
      expect(created).toBeDefined();
    } finally {
      setOracleHomeDirOverrideForTest(null);
      await rm(oracleHome, { recursive: true, force: true });
    }
  }, INTEGRATION_TIMEOUT);
});
