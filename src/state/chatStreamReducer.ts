import type { ChatSession, ChatStreamEvent } from '../../shared/types';

/**
 * Pure reducer applying a chat-scoped ChatStreamEvent onto a ChatSession.
 * Shared between the active displayed chat and background streaming chats cached in memory.
 */
export function applyStreamEventToChat(chat: ChatSession, event: ChatStreamEvent): ChatSession {
  if (!('chatId' in event) || event.chatId !== chat.id) {
    return chat;
  }

  switch (event.type) {
    case 'steps_updated':
      return { ...chat, steps: event.steps };
    case 'focus_update':
      return { ...chat, focusText: event.focusText };
    case 'artifact_created':
      return { ...chat, artifacts: [...(chat.artifacts ?? []), event.artifact] };
    case 'file_changed':
      return { ...chat, fileChanges: [...(chat.fileChanges ?? []), event.change] };
    case 'plan_approval_required':
      return {
        ...chat,
        messages: chat.messages.map((m) =>
          m.id === event.messageId ? { ...m, awaitingPlanApproval: true } : m,
        ),
      };
    case 'clarification_required':
      return {
        ...chat,
        messages: chat.messages.map((m) =>
          m.id === event.messageId
            ? {
                ...m,
                awaitingClarification: true,
                clarificationQuestion: event.question,
                clarificationOptions: event.options,
              }
            : m,
        ),
      };
    case 'text_delta': {
      const msgs = [...chat.messages];
      const idx = msgs.findIndex((m) => m.id === event.messageId);
      if (idx === -1) {
        msgs.push({
          id: event.messageId,
          role: 'assistant',
          content: event.delta,
          toolActivities: [],
          timestamp: Date.now(),
        });
      } else {
        msgs[idx] = { ...msgs[idx], content: msgs[idx].content + event.delta };
      }
      return { ...chat, messages: msgs };
    }
    case 'thinking_delta': {
      const msgs = [...chat.messages];
      const idx = msgs.findIndex((m) => m.id === event.messageId);
      if (idx === -1) {
        msgs.push({
          id: event.messageId,
          role: 'assistant',
          content: '',
          thinking: event.delta,
          toolActivities: [],
          timestamp: Date.now(),
        });
      } else {
        msgs[idx] = { ...msgs[idx], thinking: (msgs[idx].thinking || '') + event.delta };
      }
      return { ...chat, messages: msgs };
    }
    case 'message_reset': {
      const msgs = [...chat.messages];
      const idx = msgs.findIndex((m) => m.id === event.messageId);
      if (idx !== -1) {
        msgs[idx] = { ...msgs[idx], content: '', thinking: '' };
      }
      return { ...chat, messages: msgs };
    }
    case 'tool_start':
    case 'tool_result': {
      const msgs = [...chat.messages];
      const idx = msgs.findIndex((m) => m.id === event.messageId);
      if (idx === -1) {
        msgs.push({
          id: event.messageId,
          role: 'assistant',
          content: '',
          toolActivities: [event.tool],
          timestamp: Date.now(),
        });
        return { ...chat, messages: msgs };
      }
      const cur = msgs[idx];
      const list = [...(cur.toolActivities ?? [])];
      const tIdx = list.findIndex((t) => t.id === event.tool.id);
      if (tIdx === -1) list.push(event.tool);
      else list[tIdx] = event.tool;
      msgs[idx] = { ...cur, toolActivities: list };
      return { ...chat, messages: msgs };
    }
    case 'tool_output_delta': {
      const msgs = [...chat.messages];
      const idx = msgs.findIndex((m) => m.id === event.messageId);
      if (idx === -1) return chat;
      const cur = msgs[idx];
      const list = (cur.toolActivities ?? []).map((t) =>
        t.id === event.toolId ? { ...t, result: (t.result || '') + event.delta } : t,
      );
      msgs[idx] = { ...cur, toolActivities: list };
      return { ...chat, messages: msgs };
    }
    case 'skills_activated': {
      const msgs = [...chat.messages];
      const idx = msgs.findIndex((m) => m.id === event.messageId);
      if (idx === -1) {
        msgs.push({
          id: event.messageId,
          role: 'assistant',
          content: '',
          toolActivities: [],
          activeSkills: event.skills,
          timestamp: Date.now(),
        });
      } else {
        msgs[idx] = { ...msgs[idx], activeSkills: event.skills };
      }
      return { ...chat, messages: msgs };
    }
    case 'done':
      return event.chat;
    case 'error': {
      const msgs = [...chat.messages];
      const last = msgs[msgs.length - 1];
      if (last && last.role === 'assistant') {
        msgs[msgs.length - 1] = {
          ...last,
          interrupted: true,
          lastError: event.error,
          content: last.content ? `${last.content}\n\n**Error:** ${event.error}` : `**Error:** ${event.error}`,
        };
        return { ...chat, messages: msgs };
      }
      return {
        ...chat,
        messages: [
          ...msgs,
          {
            id: `err_${Date.now()}`,
            role: 'assistant',
            content: `**Error:** ${event.error}`,
            interrupted: true,
            lastError: event.error,
            timestamp: Date.now(),
          },
        ],
      };
    }
    default:
      return chat;
  }
}
