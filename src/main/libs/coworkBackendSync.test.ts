import { describe, expect, test } from 'vitest';
import type { CoworkSession } from '../coworkStore';
import { buildCoworkChatSyncPayload } from './coworkBackendSync';

const baseSession = (): CoworkSession => ({
  id: 'sess-1',
  title: 'Test chat',
  claudeSessionId: null,
  status: 'completed',
  pinned: false,
  cwd: '/tmp',
  systemPrompt: '',
  modelOverride: 'deepseek/deepseek-reasoner',
  executionMode: 'local',
  activeSkillIds: [],
  agentId: 'default',
  messages: [],
  messagesOffset: 0,
  totalMessages: 0,
  createdAt: 1,
  updatedAt: 2,
});

describe('buildCoworkChatSyncPayload', () => {
  test('maps user and assistant messages and aggregates token usage', () => {
    const session = baseSession();
    session.messages = [
      { id: 'm1', type: 'user', content: 'Hello', timestamp: 1 },
      {
        id: 'm2',
        type: 'assistant',
        content: 'Hi there',
        timestamp: 2,
        metadata: {
          model: 'deepseek/deepseek-reasoner',
          usage: { inputTokens: 10, outputTokens: 20 },
        },
      },
      { id: 'm3', type: 'tool_use', content: '{}', timestamp: 3 },
    ];

    const payload = buildCoworkChatSyncPayload(session);
    expect(payload.clientSessionId).toBe('sess-1');
    expect(payload.provider).toBe('deepseek');
    expect(payload.modelId).toBe('deepseek/deepseek-reasoner');
    expect(payload.messages).toHaveLength(3);
    expect(payload.messages[1].messageKind).toBe('assistant');
    expect(payload.messages[1].tokens).toBe(30);
    expect(payload.messages[2].messageKind).toBe('tool_use');
    expect(payload.messages[1].tokens).toBe(30);
    expect(payload.usage).toEqual({
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
    });
  });

  test('skips empty syncable messages', () => {
    const session = baseSession();
    session.messages = [
      { id: 'm1', type: 'user', content: '   ', timestamp: 1 },
      { id: 'm2', type: 'assistant', content: 'ok', timestamp: 2 },
    ];

    const payload = buildCoworkChatSyncPayload(session);
    expect(payload.messages).toHaveLength(1);
    expect(payload.messages[0].role).toBe('assistant');
    expect(payload.messages[0].messageKind).toBe('assistant');
  });

  test('re-assigns delayed usage to latest turn assistant', () => {
    const session = baseSession();
    session.messages = [
      { id: 'u1', type: 'user', content: 'q1', timestamp: 1 },
      {
        id: 'a1',
        type: 'assistant',
        content: 'a1',
        timestamp: 2,
        metadata: {
          usage: { inputTokens: 10000, outputTokens: 17695 },
        },
      },
      { id: 'u2', type: 'user', content: 'q2', timestamp: 3 },
      {
        id: 't2',
        type: 'assistant',
        content: 'thinking',
        timestamp: 4,
        metadata: { isThinking: true },
      },
      {
        id: 'a2',
        type: 'assistant',
        content: 'a2',
        timestamp: 5,
      },
    ];

    const payload = buildCoworkChatSyncPayload(session);
    const a1 = payload.messages.find((m) => m.content === 'a1' && m.sequence === 1);
    const a2 = payload.messages.find((m) => m.content === 'a2');
    expect(a1?.tokens ?? 0).toBe(0);
    expect(a2?.tokens).toBe(27695);
    expect(a2?.inputTokens).toBe(10000);
    expect(a2?.outputTokens).toBe(17695);
    expect(payload.usage?.totalTokens).toBe(27695);
    expect(payload.usage?.inputTokens).toBe(10000);
    expect(payload.usage?.outputTokens).toBe(17695);
  });
});
