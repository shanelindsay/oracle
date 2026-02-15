import type { SessionMetadata } from '../sessionStore.js';

type FollowupTarget = { targetId?: string; url?: string };

export interface ResolveFollowupThreadDeps {
  listTargets?: (args: { host: string; port: number }) => Promise<FollowupTarget[]>;
}

export function buildThreadUrlFromBase(baseUrl: string | null | undefined, conversationId: string): string | null {
  if (!baseUrl || !conversationId) {
    return null;
  }
  try {
    const parsed = new URL(baseUrl);
    if (parsed.hostname !== 'chatgpt.com') {
      return null;
    }
    const pathname = parsed.pathname.replace(/\/+$/u, '');
    if (/\/c\/[0-9a-fA-F-]+$/u.test(pathname)) {
      return `${parsed.origin}${pathname.replace(/\/c\/[0-9a-fA-F-]+$/u, `/c/${conversationId}`)}`;
    }
    if (pathname.endsWith('/project')) {
      return `${parsed.origin}${pathname.slice(0, -'/project'.length)}/c/${conversationId}`;
    }
    if (/^\/g\/[^/]+$/u.test(pathname)) {
      return `${parsed.origin}${pathname}/c/${conversationId}`;
    }
    return `${parsed.origin}/c/${conversationId}`;
  } catch {
    return null;
  }
}

export function extractProjectToken(url: string | null | undefined): string {
  if (typeof url !== 'string') {
    return '';
  }
  const match = url.match(/\/g\/([^/]+)/u);
  return match?.[1] ?? '';
}

export function normalizeProjectToken(token: string): string {
  if (typeof token !== 'string') {
    return '';
  }
  const trimmed = token.trim();
  const stable = trimmed.match(/^(g-p-[a-f0-9]{32})/iu);
  return stable?.[1] ?? trimmed;
}

async function defaultListTargets({
  host,
  port,
}: {
  host: string;
  port: number;
}): Promise<FollowupTarget[]> {
  const CDPModule = await import('chrome-remote-interface');
  const CDP = CDPModule.default;
  return (await CDP.List({ host, port })) as FollowupTarget[];
}

export async function resolveFollowupThreadUrl(
  metadata: SessionMetadata,
  deps: ResolveFollowupThreadDeps = {},
): Promise<string | null> {
  const runtime = metadata.browser?.runtime;
  const browserConfig = metadata.browser?.config ?? metadata.options?.browserConfig;
  const isThreadUrl = (url: unknown): url is string => typeof url === 'string' && /\/c\/[0-9a-fA-F-]+/u.test(url);
  const explicitTabUrl = runtime?.tabUrl;
  if (isThreadUrl(explicitTabUrl)) {
    return explicitTabUrl;
  }
  const configuredThreadUrlCandidates = [
    browserConfig?.url,
    browserConfig?.chatgptUrl,
    metadata.options?.browserConfig?.url,
    metadata.options?.browserConfig?.chatgptUrl,
  ];
  for (const candidate of configuredThreadUrlCandidates) {
    if (isThreadUrl(candidate)) {
      return candidate;
    }
  }
  const conversationId = typeof runtime?.conversationId === 'string' ? runtime.conversationId.trim() : '';
  const candidates = [runtime?.tabUrl, browserConfig?.url, browserConfig?.chatgptUrl, metadata.options?.browserConfig?.url];
  if (conversationId) {
    for (const candidate of candidates) {
      const built = buildThreadUrlFromBase(candidate, conversationId);
      if (built) {
        return built;
      }
    }
  }
  if (runtime?.chromePort) {
    try {
      const listTargets = deps.listTargets ?? defaultListTargets;
      const host = runtime.chromeHost ?? '127.0.0.1';
      const targets = await listTargets({ host, port: runtime.chromePort });
      const chatTargets = targets.filter(
        (target): target is { targetId?: string; url: string } =>
          typeof target?.url === 'string' && target.url.startsWith('https://chatgpt.com/'),
      );
      if (runtime.chromeTargetId) {
        const byId = chatTargets.find(
          (target) => target.targetId === runtime.chromeTargetId && isThreadUrl(target.url),
        );
        if (byId) {
          return byId.url;
        }
      }
      const projectToken = extractProjectToken(browserConfig?.url) || extractProjectToken(runtime?.tabUrl);
      if (projectToken) {
        const normalizedProject = normalizeProjectToken(projectToken);
        const byProject = chatTargets.find((target) => {
          if (!isThreadUrl(target.url)) {
            return false;
          }
          const targetToken = extractProjectToken(target.url);
          if (!targetToken) {
            return false;
          }
          return normalizeProjectToken(targetToken) === normalizedProject;
        });
        if (byProject) {
          return byProject.url;
        }
      }
      if (chatTargets.length === 1 && isThreadUrl(chatTargets[0]?.url)) {
        return chatTargets[0].url;
      }
    } catch {
      // ignore CDP lookup failures; fall back to conversationId-derived URL
    }
  }
  return conversationId ? `https://chatgpt.com/c/${conversationId}` : null;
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
