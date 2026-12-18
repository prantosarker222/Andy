import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AnddySettings,
  ChatSession,
  ChatSessionSummary,
  ModelProfile,
  NoteItem,
  Persona,
  TaskItem,
} from '../../shared/types';

export interface SafeStorageLike {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

const DEFAULT_PROFILES: ModelProfile[] = [
  {
    id: 'profile-nvidia-nim',
    name: 'NVIDIA NIM (Nemotron)',
    protocol: 'openai-compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: '',
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
    temperature: 1,
    topP: 0.95,
    maxTokens: 16384,
    extraBody: { chat_template_kwargs: { enable_thinking: true } },
  },
  {
    id: 'profile-gemini-default',
    name: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    model: 'gemini-2.5-flash',
    temperature: 0.4,
  },
  {
    id: 'profile-openai-default',
    name: 'OpenAI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4.1',
    temperature: 0.4,
  },
  {
    id: 'profile-ollama-local',
    name: 'Ollama (Local)',
    protocol: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    apiKey: '',
    model: 'llama3.2',
    temperature: 0.4,
  },
];

const DEFAULT_PERSONAS: Persona[] = [
  {
    id: 'persona-anddy',
    name: 'Anddy',
    description: 'Warm, sharp personal assistant for everyday tasks, notes, and answers.',
    icon: 'sparkles',
    builtIn: true,
    systemPrompt:
      'You are Anddy, a helpful, concise, and friendly Windows personal AI assistant. Help the user manage tasks, capture notes, brainstorm, draft messages, and solve problems clearly.',
  },
  {
    id: 'persona-researcher',
    name: 'Deep Researcher',
    description: 'Structured analysis, pros/cons, and thorough breakdowns.',
    icon: 'compass',
    builtIn: true,
    systemPrompt:
      'You are Anddy in Deep Researcher mode. Provide well-structured, thorough analysis with clear headings, trade-offs, and concrete takeaways.',
  },
  {
    id: 'persona-writer',
    name: 'Writing Coach',
    description: 'Crisp emails, docs, rewriting, and tone adjustment.',
    icon: 'pen',
    builtIn: true,
    systemPrompt:
      'You are Anddy in Writing Coach mode. Help craft clear, natural prose, emails, and summaries tailored to the user’s desired tone.',
  },
  {
    id: 'persona-tutor',
    name: 'Study Tutor',
    description: 'Patient step-by-step explanations and examples.',
    icon: 'graduation',
    builtIn: true,
    systemPrompt:
      'You are Anddy in Study Tutor mode. Explain concepts step by step with intuitive analogies, check understanding, and keep explanations approachable.',
  },
];

const DEFAULT_SETTINGS: AnddySettings = {
  profiles: DEFAULT_PROFILES,
  activeProfileId: DEFAULT_PROFILES[0].id,
  personas: DEFAULT_PERSONAS,
  activePersonaId: DEFAULT_PERSONAS[0].id,
  enableAssistantTools: true,
  alwaysOnTop: false,
};

export class AnddyStore {
  private baseDir: string;
  private settingsPath: string;
  private chatsDir: string;
  private tasksPath: string;
  private notesPath: string;
  private safeStorage?: SafeStorageLike;

  constructor(userDataDir: string, safeStorage?: SafeStorageLike) {
    this.baseDir = path.join(userDataDir, 'anddy');
    this.settingsPath = path.join(this.baseDir, 'settings.json');
    this.chatsDir = path.join(this.baseDir, 'chats');
    this.tasksPath = path.join(this.baseDir, 'tasks.json');
    this.notesPath = path.join(this.baseDir, 'notes.json');
    this.safeStorage = safeStorage;
  }

  private async ensureDirs() {
    await fs.mkdir(this.baseDir, { recursive: true });
    await fs.mkdir(this.chatsDir, { recursive: true });
  }

  private encryptSecret(plain: string): string {
    if (!plain) return '';
    try {
      if (this.safeStorage?.isEncryptionAvailable()) {
        return `enc:${this.safeStorage.encryptString(plain).toString('base64')}`;
      }
    } catch {
      // Fallback if OS encryption is unavailable
    }
    return plain;
  }

  private decryptSecret(stored: string): string {
    if (!stored) return '';
    if (stored.startsWith('enc:')) {
      try {
        if (this.safeStorage?.isEncryptionAvailable()) {
          return this.safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
        }
      } catch {
        return '';
      }
    }
    return stored;
  }

  async getSettings(): Promise<AnddySettings> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.settingsPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AnddySettings>;
      const profiles = (parsed.profiles && parsed.profiles.length > 0 ? parsed.profiles : DEFAULT_PROFILES).map(
        (p) => ({ ...p, apiKey: this.decryptSecret(p.apiKey || '') }),
      );
      const personas = parsed.personas && parsed.personas.length > 0 ? parsed.personas : DEFAULT_PERSONAS;
      return {
        profiles,
        activeProfileId:
          parsed.activeProfileId && profiles.some((p) => p.id === parsed.activeProfileId)
            ? parsed.activeProfileId
            : profiles[0].id,
        personas,
        activePersonaId:
          parsed.activePersonaId && personas.some((p) => p.id === parsed.activePersonaId)
            ? parsed.activePersonaId
            : personas[0].id,
        enableAssistantTools: parsed.enableAssistantTools ?? true,
        alwaysOnTop: Boolean(parsed.alwaysOnTop),
      };
    } catch {
      const initial = structuredClone(DEFAULT_SETTINGS);
      await this.saveSettings(initial);
      return initial;
    }
  }

  async saveSettings(settings: AnddySettings): Promise<AnddySettings> {
    await this.ensureDirs();
    const payload: AnddySettings = {
      ...settings,
      profiles: settings.profiles.map((p) => ({
        ...p,
        apiKey: this.encryptSecret(p.apiKey || ''),
      })),
    };
    await fs.writeFile(this.settingsPath, JSON.stringify(payload, null, 2), 'utf8');
    return settings;
  }

  private chatPath(id: string): string {
    return path.join(this.chatsDir, `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.json`);
  }

  async createChat(personaId?: string, modelProfileId?: string): Promise<ChatSession> {
    await this.ensureDirs();
    const settings = await this.getSettings();
    const now = Date.now();
    const chat: ChatSession = {
      id: `chat_${crypto.randomUUID().slice(0, 8)}`,
      title: 'New Chat',
      pinned: false,
      personaId: personaId || settings.activePersonaId,
      modelProfileId: modelProfileId || settings.activeProfileId,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.saveChat(chat);
    return chat;
  }

  async getChat(id: string): Promise<ChatSession | null> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.chatPath(id), 'utf8');
      return JSON.parse(raw) as ChatSession;
    } catch {
      return null;
    }
  }

  async saveChat(chat: ChatSession): Promise<ChatSession> {
    await this.ensureDirs();
    const next = { ...chat, updatedAt: Date.now() };
    await fs.writeFile(this.chatPath(next.id), JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  async toggleChatPin(id: string): Promise<ChatSession | null> {
    const chat = await this.getChat(id);
    if (!chat) return null;
    chat.pinned = !chat.pinned;
    return this.saveChat(chat);
  }

  async deleteChat(id: string): Promise<void> {
    await this.ensureDirs();
    await fs.rm(this.chatPath(id), { force: true });
  }

  async listChats(): Promise<ChatSessionSummary[]> {
    await this.ensureDirs();
    const entries = await fs.readdir(this.chatsDir, { withFileTypes: true });
    const list: ChatSessionSummary[] = [];
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.json')) continue;
      try {
        const raw = await fs.readFile(path.join(this.chatsDir, e.name), 'utf8');
        const c = JSON.parse(raw) as ChatSession;
        list.push({
          id: c.id,
          title: c.title,
          pinned: Boolean(c.pinned),
          personaId: c.personaId,
          messageCount: c.messages.length,
          updatedAt: c.updatedAt,
        });
      } catch {
        // Ignore malformed files
      }
    }
    return list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }

  async listTasks(): Promise<TaskItem[]> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.tasksPath, 'utf8');
      return JSON.parse(raw) as TaskItem[];
    } catch {
      return [];
    }
  }

  private async writeTasks(tasks: TaskItem[]): Promise<TaskItem[]> {
    await this.ensureDirs();
    await fs.writeFile(this.tasksPath, JSON.stringify(tasks, null, 2), 'utf8');
    return tasks;
  }

  async addTask(title: string, dueHint?: string): Promise<TaskItem[]> {
    const tasks = await this.listTasks();
    const item: TaskItem = {
      id: `task_${crypto.randomUUID().slice(0, 8)}`,
      title: title.trim(),
      completed: false,
      dueHint: dueHint?.trim() || undefined,
      createdAt: Date.now(),
    };
    return this.writeTasks([item, ...tasks]);
  }

  async toggleTask(id: string): Promise<TaskItem[]> {
    const tasks = await this.listTasks();
    const next = tasks.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t));
    return this.writeTasks(next);
  }

  async completeTaskByQuery(query: string): Promise<{ tasks: TaskItem[]; matchedTitle?: string }> {
    const tasks = await this.listTasks();
    const q = query.trim().toLowerCase();
    const target = tasks.find((t) => t.id === query || t.title.toLowerCase().includes(q));
    if (!target) return { tasks };
    const next = tasks.map((t) => (t.id === target.id ? { ...t, completed: true } : t));
    await this.writeTasks(next);
    return { tasks: next, matchedTitle: target.title };
  }

  async deleteTask(id: string): Promise<TaskItem[]> {
    const tasks = await this.listTasks();
    return this.writeTasks(tasks.filter((t) => t.id !== id));
  }

  async listNotes(): Promise<NoteItem[]> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.notesPath, 'utf8');
      return JSON.parse(raw) as NoteItem[];
    } catch {
      return [];
    }
  }

  private async writeNotes(notes: NoteItem[]): Promise<NoteItem[]> {
    await this.ensureDirs();
    await fs.writeFile(this.notesPath, JSON.stringify(notes, null, 2), 'utf8');
    return notes;
  }

  async saveNote(input: { id?: string; title: string; content: string; tags?: string[] }): Promise<NoteItem[]> {
    const notes = await this.listNotes();
    const now = Date.now();
    if (input.id) {
      const idx = notes.findIndex((n) => n.id === input.id);
      if (idx !== -1) {
        const next = [...notes];
        next[idx] = {
          ...next[idx],
          title: input.title.trim() || 'Untitled Note',
          content: input.content,
          tags: input.tags ?? next[idx].tags,
          updatedAt: now,
        };
        return this.writeNotes(next);
      }
    }
    const created: NoteItem = {
      id: `note_${crypto.randomUUID().slice(0, 8)}`,
      title: input.title.trim() || 'Untitled Note',
      content: input.content,
      tags: input.tags ?? [],
      updatedAt: now,
    };
    return this.writeNotes([created, ...notes]);
  }

  async searchNotes(query: string): Promise<NoteItem[]> {
    const notes = await this.listNotes();
    const q = query.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }

  async deleteNote(id: string): Promise<NoteItem[]> {
    const notes = await this.listNotes();
    return this.writeNotes(notes.filter((n) => n.id !== id));
  }
}
