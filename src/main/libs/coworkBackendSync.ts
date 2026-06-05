import type { CoworkMessage, CoworkSession } from '../coworkStore';
import {
  ChatSyncMessageKind,
  ChatSyncMessageStatus,
} from './coworkChatSyncConstants';
import { SelfHostedApiPath } from './selfHostedApiPaths';

const SYNC_USAGE_SETTLE_MS = 2500;
const SYNC_USAGE_RETRY_MS = 1500;
const SYNC_USAGE_MAX_ATTEMPTS = 3;

export type CoworkChatSyncMessage = {
  role: 'user' | 'assistant' | 'system';
  content: string;
  messageKind: ChatSyncMessageKind;
  modelId?: string;
  toolName?: string;
  status?: ChatSyncMessageStatus;
  clientTimestamp?: number;
  tokens?: number;
  inputTokens?: number;
  outputTokens?: number;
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

type TurnUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
};

let deps: CoworkBackendSyncDeps | null = null;

export const initCoworkBackendSync = (nextDeps: CoworkBackendSyncDeps): void => {
  deps = nextDeps;
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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

const extractMessageUsage = (message: CoworkMessage): TurnUsage | null => {
  const usage = message.metadata?.usage;
  if (!usage) {
    return null;
  }
  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  const totalTokens =
    inputTokens +
    outputTokens +
    (usage.cacheReadTokens ?? 0) +
    (usage.cacheWriteTokens ?? 0);
  if (totalTokens <= 0) {
    return null;
  }
  return { inputTokens, outputTokens, totalTokens };
};

const isThinkingMessage = (message: CoworkMessage): boolean =>
  message.type === 'assistant' && message.metadata?.isThinking === true;

const resolveMessageKind = (message: CoworkMessage): ChatSyncMessageKind | null => {
  if (message.type === 'user') {
    return ChatSyncMessageKind.User;
  }
  if (message.type === 'assistant') {
    return isThinkingMessage(message)
      ? ChatSyncMessageKind.Thinking
      : ChatSyncMessageKind.Assistant;
  }
  if (message.type === 'tool_use') {
    return ChatSyncMessageKind.ToolUse;
  }
  if (message.type === 'tool_result') {
    return ChatSyncMessageKind.ToolResult;
  }
  if (message.type === 'system') {
    return message.metadata?.error || message.metadata?.isError
      ? ChatSyncMessageKind.Error
      : ChatSyncMessageKind.System;
  }
  return null;
};

const resolveMessageStatus = (message: CoworkMessage): ChatSyncMessageStatus | undefined => {
  if (message.metadata?.error || message.metadata?.isError) {
    return ChatSyncMessageStatus.Error;
  }
  if (message.metadata?.isStreaming) {
    return ChatSyncMessageStatus.Streaming;
  }
  if (message.metadata?.isFinal) {
    return ChatSyncMessageStatus.Final;
  }
  return undefined;
};

const resolveSyncRole = (
  kind: ChatSyncMessageKind,
): 'user' | 'assistant' | 'system' => {
  if (kind === ChatSyncMessageKind.User) {
    return 'user';
  }
  if (kind === ChatSyncMessageKind.System || kind === ChatSyncMessageKind.Error) {
    return 'system';
  }
  return 'assistant';
};

const formatToolContent = (message: CoworkMessage, kind: ChatSyncMessageKind): string => {
  if (kind === ChatSyncMessageKind.ToolUse) {
    const toolName = message.metadata?.toolName || 'tool';
    const input = message.metadata?.toolInput;
    const inputText =
      input && Object.keys(input).length > 0 ? JSON.stringify(input, null, 2) : '';
    return inputText ? `[${toolName}]\n${inputText}` : `[${toolName}]`;
  }
  if (kind === ChatSyncMessageKind.ToolResult) {
    const toolName = message.metadata?.toolName || 'tool';
    const result = message.metadata?.toolResult || message.content;
    return `[${toolName}]\n${result}`;
  }
  return message.content;
};

/** Split session messages into turns; each turn starts at a user message. */
export const groupMessagesIntoTurns = (messages: CoworkMessage[]): CoworkMessage[][] => {
  const turns: CoworkMessage[][] = [];
  let current: CoworkMessage[] = [];

  for (const message of messages) {
    if (message.type === 'user' && current.length > 0) {
      turns.push(current);
      current = [];
    }
    current.push(message);
  }
  if (current.length > 0) {
    turns.push(current);
  }
  return turns;
};

/**
 * OpenClaw attaches one turn's usage to a single assistant row, often the wrong one
 * (previous turn reply). Re-attribute to the last non-thinking assistant in the latest turn.
 */
export const resolveTurnUsageAssignments = (
  turns: CoworkMessage[][],
): Map<string, TurnUsage> => {
  const assignments = new Map<string, TurnUsage>();
  if (turns.length === 0) {
    return assignments;
  }

  const assistantsWithUsage: Array<{ message: CoworkMessage; turnIndex: number }> = [];
  for (let turnIndex = 0; turnIndex < turns.length; turnIndex++) {
    for (const message of turns[turnIndex]) {
      if (message.type === 'assistant' && extractMessageUsage(message)) {
        assistantsWithUsage.push({ message, turnIndex });
      }
    }
  }

  if (assistantsWithUsage.length === 0) {
    return assignments;
  }

  const findLastReplyInTurn = (turn: CoworkMessage[]): CoworkMessage | undefined => {
    for (let i = turn.length - 1; i >= 0; i--) {
      const message = turn[i];
      if (message.type === 'assistant' && !isThinkingMessage(message)) {
        return message;
      }
    }
    return undefined;
  };

  if (assistantsWithUsage.length === 1) {
    const usage = extractMessageUsage(assistantsWithUsage[0].message);
    const lastTurn = turns[turns.length - 1];
    const target = findLastReplyInTurn(lastTurn);
    if (usage && target) {
      assignments.set(target.id, usage);
    }
    return assignments;
  }

  for (let turnIndex = 0; turnIndex < turns.length; turnIndex++) {
    const turn = turns[turnIndex];
    let turnUsage: TurnUsage | null = null;
    for (let i = turn.length - 1; i >= 0; i--) {
      const usage = extractMessageUsage(turn[i]);
      if (usage) {
        turnUsage = usage;
        break;
      }
    }
    const target = findLastReplyInTurn(turn);
    if (turnUsage && target) {
      assignments.set(target.id, turnUsage);
    }
  }

  return assignments;
};

export const buildCoworkChatSyncPayload = (session: CoworkSession): CoworkChatSyncPayload => {
  const syncableMessages = session.messages.filter((message) => {
    const kind = resolveMessageKind(message);
    if (!kind) {
      return false;
    }
    const content = formatToolContent(message, kind).trim();
    return content.length > 0 || kind === ChatSyncMessageKind.ToolUse;
  });

  const turns = groupMessagesIntoTurns(session.messages);
  const usageAssignments = resolveTurnUsageAssignments(turns);

  let sequence = 0;
  const messages: CoworkChatSyncMessage[] = [];

  for (const message of syncableMessages) {
    const kind = resolveMessageKind(message)!;
    const assigned = usageAssignments.get(message.id);
    const modelId =
      typeof message.metadata?.model === 'string' ? message.metadata.model : undefined;

    messages.push({
      role: resolveSyncRole(kind),
      content: formatToolContent(message, kind),
      messageKind: kind,
      modelId,
      toolName:
        kind === ChatSyncMessageKind.ToolUse || kind === ChatSyncMessageKind.ToolResult
          ? (message.metadata?.toolName || undefined)
          : undefined,
      status: resolveMessageStatus(message),
      clientTimestamp: message.timestamp,
      tokens: assigned?.totalTokens,
      inputTokens: assigned?.inputTokens,
      outputTokens: assigned?.outputTokens,
      sequence: sequence++,
    });
  }

  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  for (const usage of usageAssignments.values()) {
    inputTokens += usage.inputTokens;
    outputTokens += usage.outputTokens;
    totalTokens += usage.totalTokens;
  }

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

const lastTurnHasUsage = (session: CoworkSession): boolean => {
  const turns = groupMessagesIntoTurns(session.messages);
  if (turns.length === 0) {
    return false;
  }
  const lastTurn = turns[turns.length - 1];
  return lastTurn.some(
    (message) => message.type === 'assistant' && extractMessageUsage(message) != null,
  );
};

const postSyncPayload = async (payload: CoworkChatSyncPayload): Promise<boolean> => {
  if (!deps) {
    return false;
  }
  const url = `${deps.getServerApiBaseUrl()}${SelfHostedApiPath.ChatSync}`;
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
  return true;
};

export const syncCoworkSessionToBackend = async (sessionId: string): Promise<boolean> => {
  if (!deps) {
    return false;
  }
  if (!deps.getAuthTokens()) {
    return false;
  }

  await sleep(SYNC_USAGE_SETTLE_MS);

  for (let attempt = 0; attempt < SYNC_USAGE_MAX_ATTEMPTS; attempt++) {
    const session = deps.getSessionForSync(sessionId);
    if (!session) {
      return false;
    }

    const payload = buildCoworkChatSyncPayload(session);
    if (payload.messages.length === 0) {
      return false;
    }

    const shouldWaitForUsage =
      session.status === 'completed' &&
      session.messages.some((m) => m.type === 'assistant') &&
      !lastTurnHasUsage(session);

    if (!shouldWaitForUsage || attempt === SYNC_USAGE_MAX_ATTEMPTS - 1) {
      try {
        const ok = await postSyncPayload(payload);
        if (ok) {
          console.log('[CoworkBackendSync] synced session to backend:', sessionId);
        }
        return ok;
      } catch (error) {
        console.error('[CoworkBackendSync] sync failed:', error);
        return false;
      }
    }

    await sleep(SYNC_USAGE_RETRY_MS);
  }

  return false;
};
