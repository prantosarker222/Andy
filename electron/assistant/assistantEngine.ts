import crypto from 'node:crypto';
import type {
  ChatAttachment,
  ChatMessage,
  ChatSession,
  ChatStreamEvent,
  ModelProfile,
  ToolActivity,
} from '../../shared/types';
import { streamCompletion } from '../llm/client';
import type { LlmMessage, LlmToolDefinition } from '../llm/types';
import { AnddyStore } from '../storage/store';

export const ASSISTANT_TOOLS: LlmToolDefinition[] = [
  {
    name: 'add_task',
    description: 'Add a personal task or to-do reminder for the user.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short task title.' },
        dueHint: { type: 'string', description: 'Optional time/date hint like "today 5pm" or "Friday".' },
      },
      required: ['title'],
    },
  },
  {
    name: 'list_tasks',
    description: 'List the user’s current tasks and completion status.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'complete_task',
    description: 'Mark a task as completed by its id or title substring.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Task id or substring of task title.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'save_note',
    description: 'Save a personal note to the user’s Notes drawer.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Note title.' },
        content: { type: 'string', description: 'Note body in Markdown or plain text.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags.' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'search_notes',
    description: 'Search the user’s saved notes by keyword or tag.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keyword (empty string lists recent notes).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_current_time',
    description: 'Get the current local date, time, and timezone on the user’s Windows machine.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

export interface AssistantEngineDeps {
  store: AnddyStore;
  emit: (event: ChatStreamEvent) => void;
  llmStreamFn?: typeof streamCompletion;
}

function buildLlmMessages(chat: ChatSession, systemPrompt: string): LlmMessage[] {
  const out: LlmMessage[] = [{ role: 'system', content: systemPrompt }];

  for (const m of chat.messages) {
    if (m.role === 'user') {
      let text = m.content;
      if (m.attachments && m.attachments.length > 0) {
        text += m.attachments
          .map((a) => `\n\n--- Attached File: ${a.name} ---\n${a.content}`)
          .join('');
      }
      out.push({ role: 'user', content: text });
    } else {
      const toolCalls = (m.toolActivities ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        arguments: t.args,
      }));
      out.push({
        role: 'assistant',
        content: m.content,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      });
      for (const t of m.toolActivities ?? []) {
        if (t.status !== 'running') {
          out.push({
            role: 'tool',
            toolCallId: t.id,
            toolName: t.name,
            content: t.result ?? '',
          });
        }
      }
    }
  }
  return out;
}

export class AssistantEngine {
  private deps: AssistantEngineDeps;
  private activeControllers = new Map<string, AbortController>();

  constructor(deps: AssistantEngineDeps) {
    this.deps = deps;
  }

  stop(chatId: string) {
    const c = this.activeControllers.get(chatId);
    if (c) {
      c.abort();
      this.activeControllers.delete(chatId);
    }
  }

  stopAll() {
    for (const id of Array.from(this.activeControllers.keys())) {
      this.stop(id);
    }
  }

  async send(params: {
    chatId: string;
    prompt: string;
    personaId: string;
    modelProfileId: string;
    attachments?: ChatAttachment[];
  }): Promise<void> {
    const chat = await this.deps.store.getChat(params.chatId);
    if (!chat) throw new Error('Chat not found.');

    chat.personaId = params.personaId;
    chat.modelProfileId = params.modelProfileId;
    if (chat.messages.length === 0 && params.prompt.trim()) {
      chat.title = params.prompt.trim().slice(0, 44);
    }

    chat.messages.push({
      id: `msg_${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      content: params.prompt,
      attachments: params.attachments,
      timestamp: Date.now(),
    });
    await this.deps.store.saveChat(chat);
    await this.runTurn(chat);
  }

  async regenerate(chatId: string, personaId: string, modelProfileId: string): Promise<void> {
    const chat = await this.deps.store.getChat(chatId);
    if (!chat) throw new Error('Chat not found.');
    chat.personaId = personaId;
    chat.modelProfileId = modelProfileId;

    while (chat.messages.length > 0 && chat.messages[chat.messages.length - 1].role === 'assistant') {
      chat.messages.pop();
    }
    if (chat.messages.length === 0) return;

    await this.deps.store.saveChat(chat);
    await this.runTurn(chat);
  }

  private async runTurn(chat: ChatSession): Promise<void> {
    this.stop(chat.id);
    const controller = new AbortController();
    this.activeControllers.set(chat.id, controller);

    const settings = await this.deps.store.getSettings();
    const profile: ModelProfile =
      settings.profiles.find((p) => p.id === chat.modelProfileId) ??
      settings.profiles.find((p) => p.id === settings.activeProfileId) ??
      settings.profiles[0];
    const persona =
      settings.personas.find((p) => p.id === chat.personaId) ??
      settings.personas.find((p) => p.id === settings.activePersonaId) ??
      settings.personas[0];

    const streamFn = this.deps.llmStreamFn ?? streamCompletion;
    const tools = settings.enableAssistantTools ? ASSISTANT_TOOLS : undefined;

    try {
      for (let step = 0; step < 8; step++) {
        if (controller.signal.aborted) break;

        const assistantMsg: ChatMessage = {
          id: `msg_${crypto.randomUUID().slice(0, 8)}`,
          role: 'assistant',
          content: '',
          thinking: '',
          toolActivities: [],
          timestamp: Date.now(),
        };
        chat.messages.push(assistantMsg);

        const llmMsgs = buildLlmMessages(chat, persona.systemPrompt);
        llmMsgs.pop();

        const res = await streamFn(
          profile,
          { messages: llmMsgs, tools },
          {
            onTextDelta: (delta) => {
              assistantMsg.content += delta;
              this.deps.emit({ type: 'text_delta', chatId: chat.id, messageId: assistantMsg.id, delta });
            },
            onThinkingDelta: (delta) => {
              assistantMsg.thinking = (assistantMsg.thinking || '') + delta;
              this.deps.emit({ type: 'thinking_delta', chatId: chat.id, messageId: assistantMsg.id, delta });
            },
          },
          controller.signal,
        );

        if (!res.toolCalls || res.toolCalls.length === 0) {
          break;
        }

        for (const tc of res.toolCalls) {
          if (controller.signal.aborted) break;

          const activity: ToolActivity = {
            id: tc.id,
            name: tc.name,
            args: tc.arguments,
            status: 'running',
          };
          assistantMsg.toolActivities!.push(activity);
          this.deps.emit({ type: 'tool_start', chatId: chat.id, messageId: assistantMsg.id, tool: activity });

          try {
            activity.result = await this.executeTool(tc.name, tc.arguments);
            activity.status = 'completed';
          } catch (err) {
            activity.status = 'error';
            activity.result = err instanceof Error ? err.message : String(err);
          }

          this.deps.emit({ type: 'tool_result', chatId: chat.id, messageId: assistantMsg.id, tool: activity });
        }

        await this.deps.store.saveChat(chat);
      }

      const saved = await this.deps.store.saveChat(chat);
      this.deps.emit({ type: 'done', chatId: chat.id, chat: saved });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        const saved = await this.deps.store.saveChat(chat);
        this.deps.emit({ type: 'done', chatId: chat.id, chat: saved });
      } else {
        await this.deps.store.saveChat(chat);
        this.deps.emit({
          type: 'error',
          chatId: chat.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      this.activeControllers.delete(chat.id);
    }
  }

  private async executeTool(name: string, args: Record<string, unknown>): Promise<string> {
    switch (name) {
      case 'add_task': {
        const title = String(args.title ?? '').trim();
        if (!title) throw new Error('Task title is required.');
        const tasks = await this.deps.store.addTask(
          title,
          typeof args.dueHint === 'string' ? args.dueHint : undefined,
        );
        this.deps.emit({ type: 'tasks_updated', tasks });
        return `Added task "${title}".`;
      }
      case 'list_tasks': {
        const tasks = await this.deps.store.listTasks();
        return tasks.length === 0 ? 'No tasks yet.' : JSON.stringify(tasks, null, 2);
      }
      case 'complete_task': {
        const query = String(args.query ?? '').trim();
        const { tasks, matchedTitle } = await this.deps.store.completeTaskByQuery(query);
        this.deps.emit({ type: 'tasks_updated', tasks });
        return matchedTitle ? `Marked "${matchedTitle}" as completed.` : `No matching task found for "${query}".`;
      }
      case 'save_note': {
        const title = String(args.title ?? 'Untitled Note');
        const content = String(args.content ?? '');
        const tags = Array.isArray(args.tags) ? args.tags.map(String) : [];
        const notes = await this.deps.store.saveNote({ title, content, tags });
        this.deps.emit({ type: 'notes_updated', notes });
        return `Saved note "${title}".`;
      }
      case 'search_notes': {
        const matches = await this.deps.store.searchNotes(String(args.query ?? ''));
        return matches.length === 0 ? 'No matching notes found.' : JSON.stringify(matches, null, 2);
      }
      case 'get_current_time': {
        const now = new Date();
        return JSON.stringify({
          iso: now.toISOString(),
          local: now.toLocaleString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }
}
