import type { CoworkMessage, CoworkSession } from '../coworkStore';
import { SelfHostedApiPath } from './selfHostedApiPaths';

const SYNCABLE_MESSAGE_TYPES = new Set(['user', 'assistant', 'system']);

export type CoworkChatSyncMessage = {
  role: 'user' | 'assistant' | 'system';
  content: string;
  modelId?: string;
  tokens?: number;
  sequence: number;
};

export type CoworkChatSyncPayload = {
  clientSessionId: string;
  title?: string;
  modelId?: string;
  modelName?: string;
  provider?: string;
  status?: 'active' | 'completed' | 'error';
  messages: CoworkChatSyncMessage[];
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
};

type FetchWithAuth = (url: string, options?: RequestInit) => Promise<Response>;

type CoworkBackendSyncDeps = {
  getAuthTokens: () => { accessToken: string; refreshToken: string } | null;
  fetchWithAuth: FetchWithAuth;
  getServerApiBaseUrl: () => string;
  getSessionForSync: (sessionId: string) => CoworkSession | null;
};

let deps: CoworkBackendSyncDeps | null = null;

export const initCoworkBackendSync = (nextDeps: CoworkBackendSyncDeps): void => {
  deps = nextDeps;
};

const parseModelRef = (
  modelRef: string,
): { modelId: string; modelName: string; provider?: string } => {
  const trimmed = modelRef.trim();
  if (!trimmed) {
    return { modelId: '', modelName: '' };
  }
  const slash = trimmed.indexOf('/');
  if (slash > 0) {
    const provider = trimmed.slice(0, slash);
    const modelName = trimmed.slice(slash + 1);
    return { modelId: trimmed, modelName, provider };
  }
  return { modelId: trimmed, modelName: trimmed };
};

export const buildCoworkChatSyncPayload = (session: CoworkSession): CoworkChatSyncPayload => {
  let sequence = 0;
  const messages: CoworkChatSyncMessage[] = [];

  for (const message of session.messages) {
    if (!SYNCABLE_MESSAGE_TYPES.has(message.type)) {
      continue;
    }
    const content = message.content.trim();
    if (!content) {
      continue;
    }
    const usage = message.metadata?.usage;
    const tokens =
      (usage?.inputTokens ?? 0) +
      (usage?.outputTokens ?? 0) +
      (usage?.cacheReadTokens ?? 0) +
      (usage?.cacheWriteTokens ?? 0);
    messages.push({
      role: message.type as CoworkChatSyncMessage['role'],
      content: message.content,
      modelId: typeof message.metadata?.model === 'string' ? message.metadata.model : undefined,
      tokens: tokens > 0 ? tokens : undefined,
      sequence: sequence++,
    });
  }

  let inputTokens = 0;
  let outputTokens = 0;
  for (const message of session.messages) {
    if (message.type !== 'assistant' || !message.metadata?.usage) {
      continue;
    }
    inputTokens += message.metadata.usage.inputTokens ?? 0;
    outputTokens += message.metadata.usage.outputTokens ?? 0;
  }
  const totalTokens = inputTokens + outputTokens;

  const modelRef =
    session.modelOverride.trim() ||
    session.messages.find((m) => typeof m.metadata?.model === 'string')?.metadata?.model ||
    '';
  const { modelId, modelName, provider } = parseModelRef(
    typeof modelRef === 'string' ? modelRef : '',
  );

  const status =
    session.status === 'running'
      ? 'active'
      : session.status === 'error'
        ? 'error'
        : 'completed';

  return {
    clientSessionId: session.id,
    title: session.title,
    modelId: modelId || undefined,
    modelName: modelName || undefined,
    provider,
    status,
    messages,
    usage:
      totalTokens > 0
        ? { inputTokens, outputTokens, totalTokens }
        : undefined,
  };
};

export const syncCoworkSessionToBackend = async (sessionId: string): Promise<boolean> => {
  if (!deps) {
    return false;
  }
  if (!deps.getAuthTokens()) {
    return false;
  }

  const session = deps.getSessionForSync(sessionId);
  if (!session) {
    return false;
  }

  const payload = buildCoworkChatSyncPayload(session);
  if (payload.messages.length === 0) {
    return false;
  }

  const url = `${deps.getServerApiBaseUrl()}${SelfHostedApiPath.ChatSync}`;
  try {
    const resp = await deps.fetchWithAuth(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      console.warn('[CoworkBackendSync] sync request failed with status', resp.status);
      return false;
    }
    const body = (await resp.json()) as { code?: number };
    if (body.code !== undefined && body.code !== 0) {
      console.warn('[CoworkBackendSync] sync rejected with code', body.code);
      return false;
    }
    console.log('[CoworkBackendSync] synced session to backend:', sessionId);
    return true;
  } catch (error) {
    console.error('[CoworkBackendSync] sync failed:', error);
    return false;
  }
};
