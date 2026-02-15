import type { SessionMetadata } from '../sessionStore.js';

function canonicalThreadUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return null;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.hostname !== 'chatgpt.com') {
      return null;
    }
    if (!/\/c\/[0-9a-fA-F-]+/u.test(parsed.pathname)) {
      return null;
    }
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

export async function resolveFollowupThreadUrl(
  metadata: SessionMetadata,
): Promise<string | null> {
  const runtime = metadata.browser?.runtime;
  const browserConfig = metadata.browser?.config ?? metadata.options?.browserConfig;
  const candidates = [
    runtime?.tabUrl,
    browserConfig?.url,
    browserConfig?.chatgptUrl,
    metadata.options?.browserConfig?.url,
    metadata.options?.browserConfig?.chatgptUrl,
  ];

  for (const candidate of candidates) {
    const threadUrl = canonicalThreadUrl(candidate);
    if (threadUrl) {
      return threadUrl;
    }
  }
  return null;
}

export function readCliOptionValue(argv: string[], ...flags: string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    for (const flag of flags) {
      if (token === flag) {
        const next = argv[i + 1];
        return typeof next === 'string' ? next : undefined;
      }
      if (token.startsWith(`${flag}=`)) {
        return token.slice(flag.length + 1);
      }
    }
  }
  return undefined;
}
