export const ChatSyncMessageKind = {
  User: 'user',
  Assistant: 'assistant',
  Thinking: 'thinking',
  ToolUse: 'tool_use',
  ToolResult: 'tool_result',
  System: 'system',
  Error: 'error',
} as const;
export type ChatSyncMessageKind = typeof ChatSyncMessageKind[keyof typeof ChatSyncMessageKind];

export const ChatSyncMessageStatus = {
  Streaming: 'streaming',
  Final: 'final',
  Error: 'error',
} as const;
export type ChatSyncMessageStatus = typeof ChatSyncMessageStatus[keyof typeof ChatSyncMessageStatus];
