import { describe, expect, test } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { getCookies } from '@steipete/sweet-cookie';
import { acquireLiveTestLock, releaseLiveTestLock } from './liveLock.js';

const LIVE = process.env.ORACLE_LIVE_TEST === '1';
const CHATGPT_PROJECT_URL = process.env.ORACLE_CHATGPT_PROJECT_URL;
const execFileAsync = promisify(execFile);
const TSX_BIN = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
const CLI_ENTRY = path.join(process.cwd(), 'bin', 'oracle-cli.ts');

type StoredSessionMetadata = {
  id: string;
  createdAt?: string;
  browser?: {
    config?: { url?: string; chatgptUrl?: string; desiredModel?: string };
    runtime?: { tabUrl?: string };
  };
  options?: {
    model?: string;
    models?: string[];
  };
};

async function hasChatGptCookies(): Promise<boolean> {
  try {
    const { cookies } = await getCookies({
      url: 'https://chatgpt.com',
      origins: ['https://chatgpt.com', 'https://chat.openai.com', 'https://atlas.openai.com'],
      browsers: ['chrome'],
      mode: 'merge',
      chromeProfile: 'Default',
      timeoutMs: 5_000,
    });
    const hasSession = cookies.some((cookie) => cookie.name.startsWith('__Secure-next-auth.session-token'));
    if (!hasSession) {
      console.warn(
        'Skipping ChatGPT browser live follow-up test (missing __Secure-next-auth.session-token). Open chatgpt.com in Chrome and retry.',
      );
      return false;
    }
    return true;
  } catch {
    console.warn('Skipping ChatGPT browser live follow-up test (cookie probe failed).');
    return false;
  }
}

function toCliError(error: unknown): string {
  if (error && typeof error === 'object') {
    const maybe = error as { stderr?: unknown; stdout?: unknown; message?: unknown };
    const stderr = typeof maybe.stderr === 'string' ? maybe.stderr.trim() : '';
    const stdout = typeof maybe.stdout === 'string' ? maybe.stdout.trim() : '';
    if (stderr) return stderr;
    if (stdout) return stdout;
    return String(maybe.message ?? error);
  }
  return String(error);
}

function isTransientBrowserError(message: string): boolean {
  return /Prompt did not appear in conversation before timeout|Chrome window closed before oracle finished|Reattach target did not respond|connection-lost|assistant-timeout|connect ECONNREFUSED/i.test(
    message,
  );
}

function isSkippableLiveError(message: string): boolean {
  return /Unable to find model option|session-token|login|Unable to locate prior ChatGPT conversation in sidebar|project URL missing|connect ECONNREFUSED/i.test(
    message,
  );
}

async function runCli(args: string[], env: NodeJS.ProcessEnv): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(process.execPath, [TSX_BIN, CLI_ENTRY, ...args], {
    env,
    maxBuffer: 10 * 1024 * 1024,
  });
}

async function runCliWithRetries(
  args: string[],
  env: NodeJS.ProcessEnv,
  {
    attempts = 2,
    retryLabel,
  }: { attempts?: number; retryLabel: string },
): Promise<{ stdout: string; stderr: string }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await runCli(args, env);
    } catch (error) {
      lastError = error;
      const message = toCliError(error);
      if (!isTransientBrowserError(message) || attempt >= attempts) {
        throw error;
      }
      console.warn(`Retrying ${retryLabel} (attempt ${attempt + 1}/${attempts}): ${message}`);
      await new Promise((resolve) => setTimeout(resolve, 1_000 * attempt));
    }
  }
  throw lastError;
}

async function listSessionMetadata(oracleHome: string): Promise<StoredSessionMetadata[]> {
  const sessionsDir = path.join(oracleHome, 'sessions');
  const ids = await readdir(sessionsDir).catch(() => []);
  const out: StoredSessionMetadata[] = [];
  for (const id of ids) {
    try {
      const raw = await readFile(path.join(sessionsDir, id, 'meta.json'), 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredSessionMetadata>;
      out.push({
        ...parsed,
        id: typeof parsed.id === 'string' ? parsed.id : id,
      });
    } catch {
      // Ignore malformed/incomplete sessions.
    }
  }
  return out;
}

function pickLatestSession(entries: StoredSessionMetadata[]): StoredSessionMetadata | undefined {
  return entries
    .slice()
    .sort((a, b) => {
      const aTime = Date.parse(a.createdAt ?? '');
      const bTime = Date.parse(b.createdAt ?? '');
      return Number.isFinite(aTime) && Number.isFinite(bTime) ? bTime - aTime : b.id.localeCompare(a.id);
    })
    .at(0);
}

(LIVE ? describe : describe.skip)('ChatGPT browser live followup (gpt-5.2)', () => {
  test(
    'runs a follow-up in the same thread with non-pro model',
    async () => {
      if (!(await hasChatGptCookies())) return;
      await acquireLiveTestLock('chatgpt-browser');
      const oracleHome = await mkdtemp(path.join(os.tmpdir(), 'oracle-live-followup-'));
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        // biome-ignore lint/style/useNamingConvention: env var name
        ORACLE_HOME_DIR: oracleHome,
        // biome-ignore lint/style/useNamingConvention: env var name
        ORACLE_NO_DETACH: '1',
      };

      const sharedArgs = ['--engine', 'browser', '--model', 'gpt-5.2', '--wait', '--browser-timeout', '8m'];
      if (CHATGPT_PROJECT_URL) {
        sharedArgs.push('--chatgpt-url', CHATGPT_PROJECT_URL);
      }

      try {
        const baseToken = `BASE_OK_${Date.now()}`;
        try {
          await runCliWithRetries(
            [...sharedArgs, '--prompt', `Reply with "${baseToken}" only.`],
            env,
            { retryLabel: 'base browser run' },
          );
        } catch (error) {
          const message = toCliError(error);
          if (isSkippableLiveError(message)) {
            console.warn(`Skipping browser follow-up live test: ${message}`);
            return;
          }
          throw error;
        }

        const sessionsAfterBase = await listSessionMetadata(oracleHome);
        expect(sessionsAfterBase.length).toBeGreaterThanOrEqual(1);
        const baseSession = pickLatestSession(sessionsAfterBase);
        expect(baseSession).toBeDefined();
        if (!baseSession) {
          return;
        }
        const baseThreadUrl = baseSession.browser?.runtime?.tabUrl ?? baseSession.browser?.config?.url;
        expect(baseThreadUrl).toMatch(/\/c\/[0-9a-fA-F-]+/i);

        const followupToken = `FOLLOWUP_OK_${Date.now()}`;
        try {
          await runCliWithRetries(
            ['followup', baseSession.id, '--model', 'gpt-5.2', '--wait', '--prompt', `Reply with "${followupToken}" only.`],
            env,
            { retryLabel: 'followup browser run' },
          );
        } catch (error) {
          const message = toCliError(error);
          if (isSkippableLiveError(message)) {
            console.warn(`Skipping browser follow-up live test: ${message}`);
            return;
          }
          throw error;
        }

        const sessionsAfterFollowup = await listSessionMetadata(oracleHome);
        const followupSession = pickLatestSession(sessionsAfterFollowup.filter((entry) => entry.id !== baseSession.id));
        expect(followupSession).toBeDefined();
        if (!followupSession) {
          return;
        }
        expect(followupSession?.options?.model).toBe('gpt-5.2');
        expect(followupSession?.options?.models).toEqual(['gpt-5.2']);
        expect(followupSession?.browser?.config?.desiredModel).toBe('GPT-5.2');
        const followupThreadUrl = followupSession?.browser?.runtime?.tabUrl ?? followupSession?.browser?.config?.url;
        expect(followupThreadUrl).toMatch(/\/c\/[0-9a-fA-F-]+/i);

        const rendered = await runCli(['session', followupSession.id, '--render', '--hide-prompt'], env);
        expect(rendered.stdout.toLowerCase()).toContain(followupToken.toLowerCase());
      } finally {
        await releaseLiveTestLock('chatgpt-browser');
        await rm(oracleHome, { recursive: true, force: true });
      }
    },
    25 * 60 * 1000,
  );
});
