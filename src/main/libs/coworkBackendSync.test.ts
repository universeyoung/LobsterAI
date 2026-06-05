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
    expect(payload.messages).toHaveLength(2);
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
  });
});
