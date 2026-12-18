export type ApiProtocol = 'openai-compatible' | 'gemini' | 'anthropic';

export interface ModelProfile {
  id: string;
  name: string;
  protocol: ApiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  customHeaders?: Record<string, string>;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  extraBody?: Record<string, unknown>;
}

export interface ModelPreset {
  id: string;
  name: string;
  description: string;
  protocol: ApiProtocol;
  baseUrl: string;
  defaultModel: string;
  requiresApiKey: boolean;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  extraBody?: Record<string, unknown>;
}

export const MODEL_PRESETS: ModelPreset[] = [
  {
    id: 'preset-nvidia-nim',
    name: 'NVIDIA NIM',
    description: 'NVIDIA NIM API (Nemotron-3-Ultra 550B with thinking)',
    protocol: 'openai-compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'nvidia/nemotron-3-ultra-550b-a55b',
    requiresApiKey: true,
    temperature: 1,
    topP: 0.95,
    maxTokens: 16384,
    extraBody: { chat_template_kwargs: { enable_thinking: true } },
  },
  {
    id: 'preset-gemini',
    name: 'Google Gemini',
    description: 'Gemini API (gemini-2.5-flash, gemini-2.5-pro)',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    requiresApiKey: true,
  },
  {
    id: 'preset-openai',
    name: 'OpenAI',
    description: 'OpenAI Chat Completions (gpt-4.1, o4-mini)',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    requiresApiKey: true,
  },
  {
    id: 'preset-anthropic',
    name: 'Anthropic Claude',
    description: 'Anthropic Messages API (claude-sonnet-4-20250514)',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    requiresApiKey: true,
  },
  {
    id: 'preset-openrouter',
    name: 'OpenRouter',
    description: 'Unified API for 100+ cloud models',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4',
    requiresApiKey: true,
  },
  {
    id: 'preset-ollama',
    name: 'Ollama (Local)',
    description: 'Local models served by Ollama',
    protocol: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.2',
    requiresApiKey: false,
  },
  {
    id: 'preset-lmstudio',
    name: 'LM Studio (Local)',
    description: 'Local models served by LM Studio',
    protocol: 'openai-compatible',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    requiresApiKey: false,
  },
  {
    id: 'preset-deepseek',
    name: 'DeepSeek',
    description: 'DeepSeek Chat & Reasoner API',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresApiKey: true,
  },
  {
    id: 'preset-groq',
    name: 'Groq',
    description: 'Ultra-fast inference via GroqCloud',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresApiKey: true,
  },
  {
    id: 'preset-custom',
    name: 'Custom OpenAI-Compatible',
    description: 'Any vLLM, LiteLLM, Together, or custom endpoint',
    protocol: 'openai-compatible',
    baseUrl: 'http://localhost:8000/v1',
    defaultModel: 'custom-model',
    requiresApiKey: false,
  },
];

export interface Persona {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  icon: string;
  builtIn?: boolean;
}

export interface TaskItem {
  id: string;
  title: string;
  completed: boolean;
  dueHint?: string;
  createdAt: number;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  tags: string[];
  updatedAt: number;
}

export interface ChatAttachment {
  name: string;
  content: string;
}

export interface ToolActivity {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result?: string;
  status: 'running' | 'completed' | 'error';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  attachments?: ChatAttachment[];
  toolActivities?: ToolActivity[];
  timestamp: number;
}

export interface ChatSession {
  id: string;
  title: string;
  pinned: boolean;
  personaId: string;
  modelProfileId: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  pinned: boolean;
  personaId: string;
  messageCount: number;
  updatedAt: number;
}

export interface AnddySettings {
  profiles: ModelProfile[];
  activeProfileId: string;
  personas: Persona[];
  activePersonaId: string;
  enableAssistantTools: boolean;
  alwaysOnTop: boolean;
}

export type ChatStreamEvent =
  | {
      type: 'text_delta';
      chatId: string;
      messageId: string;
      delta: string;
    }
  | {
      type: 'thinking_delta';
      chatId: string;
      messageId: string;
      delta: string;
    }
  | {
      type: 'tool_start';
      chatId: string;
      messageId: string;
      tool: ToolActivity;
    }
  | {
      type: 'tool_result';
      chatId: string;
      messageId: string;
      tool: ToolActivity;
    }
  | {
      type: 'tasks_updated';
      tasks: TaskItem[];
    }
  | {
      type: 'notes_updated';
      notes: NoteItem[];
    }
  | {
      type: 'done';
      chatId: string;
      chat: ChatSession;
    }
  | {
      type: 'error';
      chatId: string;
      error: string;
    };

export interface AnddyApi {
  window: {
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    setAlwaysOnTop: (flag: boolean) => Promise<boolean>;
    onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
  };
  dialog: {
    pickTextFile: () => Promise<ChatAttachment | null>;
    exportMarkdown: (title: string, markdown: string) => Promise<boolean>;
  };
  clipboard: {
    readText: () => Promise<string>;
    writeText: (text: string) => Promise<void>;
  };
  settings: {
    get: () => Promise<AnddySettings>;
    save: (settings: AnddySettings) => Promise<AnddySettings>;
  };
  llm: {
    testConnection: (profile: ModelProfile) => Promise<{ ok: boolean; latencyMs: number; message: string }>;
    listModels: (profile: ModelProfile) => Promise<{ ok: boolean; models: string[]; error?: string }>;
  };
  chats: {
    list: () => Promise<ChatSessionSummary[]>;
    get: (id: string) => Promise<ChatSession | null>;
    create: (personaId?: string, modelProfileId?: string) => Promise<ChatSession>;
    save: (chat: ChatSession) => Promise<ChatSession>;
    togglePin: (id: string) => Promise<ChatSession | null>;
    delete: (id: string) => Promise<void>;
  };
  tasks: {
    list: () => Promise<TaskItem[]>;
    add: (title: string, dueHint?: string) => Promise<TaskItem[]>;
    toggle: (id: string) => Promise<TaskItem[]>;
    delete: (id: string) => Promise<TaskItem[]>;
  };
  notes: {
    list: () => Promise<NoteItem[]>;
    save: (note: { id?: string; title: string; content: string; tags?: string[] }) => Promise<NoteItem[]>;
    delete: (id: string) => Promise<NoteItem[]>;
  };
  assistant: {
    send: (params: {
      chatId: string;
      prompt: string;
      personaId: string;
      modelProfileId: string;
      attachments?: ChatAttachment[];
    }) => Promise<void>;
    regenerate: (chatId: string, personaId: string, modelProfileId: string) => Promise<void>;
    stop: (chatId: string) => Promise<void>;
    onEvent: (cb: (event: ChatStreamEvent) => void) => () => void;
  };
}
