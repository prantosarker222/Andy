import type {
  AgentMode,
  AgentStep,
  AnddyApi,
  AnddySettings,
  ArtifactItem,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  ChatSessionSummary,
  ChatStreamEvent,
  FileChangeRecord,
  MemoryCategory,
  MemoryFact,
  ModelProfile,
  NoteItem,
  Persona,
  ScheduledJob,
  SiteMonitor,
  SkillItem,
  TaskItem,
  ToolActivity,
  UndoTurnResult,
  WorkspaceEntry,
} from '../../shared/types';

const STORAGE_PREFIX = 'andy_mobile_v1_';

const DEFAULT_PROFILES: ModelProfile[] = [
  {
    id: 'profile-nvidia-nim',
    name: 'NVIDIA NIM (Nemotron Ultra)',
    protocol: 'openai-compatible',
    capability: 'text',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: '',
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
    temperature: 1,
    topP: 0.95,
    maxTokens: 16384,
    extraBody: { chat_template_kwargs: { enable_thinking: true } },
  },
  {
    id: 'profile-nvidia-research',
    name: 'NVIDIA Research (DeepSeek R1)',
    protocol: 'openai-compatible',
    capability: 'text',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: '',
    model: 'deepseek-ai/deepseek-r1',
    temperature: 0.6,
    maxTokens: 8192,
  },
  {
    id: 'profile-nvidia-coder',
    name: 'NVIDIA Fast Coder (Qwen 2.5)',
    protocol: 'openai-compatible',
    capability: 'text',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: '',
    model: 'qwen/qwen2.5-coder-32b-instruct',
    temperature: 0.2,
    maxTokens: 8192,
  },
  {
    id: 'profile-nvidia-vision',
    name: 'NVIDIA Vision (Nemotron VL)',
    protocol: 'openai-compatible',
    capability: 'vision',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: '',
    model: 'nvidia/nemotron-nano-12b-v2-vl',
  },
  {
    id: 'profile-nvidia-image',
    name: 'NVIDIA Image Gen (FLUX.1-dev)',
    protocol: 'openai-compatible',
    capability: 'image',
    baseUrl: 'https://ai.api.nvidia.com/v1/genai',
    apiKey: '',
    model: 'black-forest-labs/flux.1-dev',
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
    id: 'profile-anthropic-default',
    name: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    apiKey: '',
    model: 'claude-sonnet-4-20250514',
    temperature: 0.4,
  },
];

const DEFAULT_PERSONAS: Persona[] = [
  {
    id: 'persona-anddy',
    name: 'Andy',
    description: 'Autonomous AI agent for tasks, notes, research, vision & workspace files.',
    icon: 'sparkles',
    builtIn: true,
    systemPrompt:
      'You are Andy, an autonomous AI agent and personal assistant on Android. Follow the user’s instructions directly using your available tools (web search, URL fetch, vision analysis, tasks, notes, skills, memory, site monitors, and virtual workspace files).',
  },
  {
    id: 'persona-researcher',
    name: 'Deep Researcher',
    description: 'Structured analysis, pros/cons, and thorough breakdowns.',
    icon: 'compass',
    builtIn: true,
    systemPrompt:
      'You are Andy in Deep Researcher mode. Provide well-structured, thorough analysis with clear headings, trade-offs, and concrete takeaways.',
  },
];

const DEFAULT_SETTINGS: AnddySettings = {
  profiles: DEFAULT_PROFILES,
  activeProfileId: DEFAULT_PROFILES[0].id,
  personas: DEFAULT_PERSONAS,
  activePersonaId: DEFAULT_PERSONAS[0].id,
  enableAssistantTools: true,
  alwaysOnTop: false,
  workingDirectory: '/AndyWorkspace',
  autoApproveActions: true,
  thinkingEffort: 'high',
  autoLearnBrain: true,
  agentMode: 'agent',
};

function uid(prefix: string): string {
  const r =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${r}`;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): T {
  localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  return value;
}

function sanitizeKey(raw: string): string {
  let k = (raw || '').replace(/[\r\n]+/g, '').trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    k = k.slice(1, -1).trim();
  }
  return k.replace(/^bearer\s+/i, '').trim();
}

function isMultimodalModel(profile: ModelProfile): boolean {
  if (profile.protocol === 'gemini' || profile.protocol === 'anthropic') return true;
  const m = profile.model.toLowerCase();
  return (
    m.includes('-vl') ||
    m.includes('vision') ||
    m.includes('gpt-4o') ||
    m.includes('gpt-4.1') ||
    m.includes('gpt-5') ||
    m.includes('claude') ||
    m.includes('gemini')
  );
}

const listeners = new Set<(event: ChatStreamEvent) => void>();
const activeControllers = new Map<string, AbortController>();

function emit(event: ChatStreamEvent) {
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      // Ignore listener errors
    }
  }
}

interface MobileToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

interface MobileLlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: Array<{ mimeType: string; dataUrl: string }>;
  toolCalls?: MobileToolCall[];
  toolCallId?: string;
  toolName?: string;
}

async function callMobileLlm(
  profile: ModelProfile,
  messages: MobileLlmMessage[],
  tools?: Array<{ name: string; description: string; parameters: Record<string, unknown> }>,
  thinkingEffort?: string,
  signal?: AbortSignal,
): Promise<{ text: string; thinking: string; toolCalls: MobileToolCall[] }> {
  const apiKey = sanitizeKey(profile.apiKey);
  const baseUrl = profile.baseUrl.replace(/\/+$/, '');

  if (profile.protocol === 'gemini') {
    const modelName = profile.model.replace(/^models\//, '');
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).filter(Boolean);
    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
    for (const m of messages) {
      if (m.role === 'system') continue;
      if (m.role === 'user') {
        const parts: Array<Record<string, unknown>> = [{ text: m.content || 'Analyze this.' }];
        for (const img of m.images ?? []) {
          const idx = img.dataUrl.indexOf(',');
          parts.push({ inlineData: { mimeType: img.mimeType || 'image/png', data: idx !== -1 ? img.dataUrl.slice(idx + 1) : img.dataUrl } });
        }
        contents.push({ role: 'user', parts });
      } else if (m.role === 'assistant') {
        const parts: Array<Record<string, unknown>> = [];
        if (m.content) parts.push({ text: m.content });
        for (const tc of m.toolCalls ?? []) parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
        if (parts.length) contents.push({ role: 'model', parts });
      } else if (m.role === 'tool') {
        contents.push({
          role: 'user',
          parts: [{ functionResponse: { name: m.toolName || 'tool', response: { output: m.content } } }],
        });
      }
    }
    const payload: Record<string, unknown> = { contents };
    if (sys.length) payload.systemInstruction = { parts: [{ text: sys.join('\n\n') }] };
    if (tools?.length) {
      payload.tools = [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }];
    }
    const res = await fetch(`${baseUrl}/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(profile.customHeaders ?? {}) },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) throw new Error(`Gemini API error (${res.status}): ${await res.text().catch(() => res.statusText)}`);
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean; functionCall?: { name?: string; args?: Record<string, unknown> } }> } }>;
    };
    let text = '';
    let thinking = '';
    const toolCalls: MobileToolCall[] = [];
    for (const part of json.candidates?.[0]?.content?.parts ?? []) {
      if (part.thought && part.text) thinking += part.text;
      else if (part.text) text += part.text;
      if (part.functionCall?.name) {
        toolCalls.push({ id: uid('gem'), name: part.functionCall.name, arguments: part.functionCall.args ?? {} });
      }
    }
    return { text, thinking, toolCalls };
  }

  if (profile.protocol === 'anthropic') {
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).filter(Boolean).join('\n\n');
    const formatted: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];
    for (const m of messages) {
      if (m.role === 'system') continue;
      if (m.role === 'user') {
        if (m.images?.length) {
          const blocks: Array<Record<string, unknown>> = m.images.map((img) => {
            const idx = img.dataUrl.indexOf(',');
            return { type: 'image', source: { type: 'base64', media_type: img.mimeType || 'image/png', data: idx !== -1 ? img.dataUrl.slice(idx + 1) : img.dataUrl } };
          });
          blocks.push({ type: 'text', text: m.content || 'Analyze this.' });
          formatted.push({ role: 'user', content: blocks });
        } else {
          formatted.push({ role: 'user', content: m.content });
        }
      } else if (m.role === 'assistant') {
        const blocks: Array<Record<string, unknown>> = [];
        if (m.content) blocks.push({ type: 'text', text: m.content });
        for (const tc of m.toolCalls ?? []) blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments });
        formatted.push({ role: 'assistant', content: blocks.length ? blocks : '' });
      } else if (m.role === 'tool') {
        formatted.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: m.toolCallId || '', content: m.content }] });
      }
    }
    const body: Record<string, unknown> = {
      model: profile.model,
      max_tokens: profile.maxTokens || 4096,
      messages: formatted,
    };
    if (sys) body.system = sys;
    if (tools?.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    const res = await fetch(`${baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        ...(profile.customHeaders ?? {}),
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) throw new Error(`Anthropic API error (${res.status}): ${await res.text().catch(() => res.statusText)}`);
    const json = (await res.json()) as { content?: Array<{ type: string; text?: string; thinking?: string; id?: string; name?: string; input?: Record<string, unknown> }> };
    let text = '';
    let thinking = '';
    const toolCalls: MobileToolCall[] = [];
    for (const b of json.content ?? []) {
      if (b.type === 'text' && b.text) text += b.text;
      if (b.type === 'thinking' && b.thinking) thinking += b.thinking;
      if (b.type === 'tool_use' && b.name) toolCalls.push({ id: b.id || uid('tc'), name: b.name, arguments: b.input ?? {} });
    }
    return { text, thinking, toolCalls };
  }

  // OpenAI-compatible (NVIDIA NIM, OpenAI, OpenRouter, DeepSeek, Groq, Ollama)
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(profile.customHeaders ?? {}) };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const oaiMessages = messages.map((m) => {
    if (m.role === 'assistant' && m.toolCalls?.length) {
      return {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments ?? {}) },
        })),
      };
    }
    if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId || '', content: m.content };
    if (m.role === 'user' && m.images?.length) {
      return {
        role: 'user',
        content: [
          { type: 'text', text: m.content || 'Analyze the attached image.' },
          ...m.images.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
        ],
      };
    }
    return { role: m.role, content: m.content };
  });

  const body: Record<string, unknown> = {
    model: profile.model,
    messages: oaiMessages,
    stream: false,
  };
  if (tools?.length) {
    body.tools = tools.map((t) => ({ type: 'function', function: t }));
    body.tool_choice = 'auto';
  }
  if (typeof profile.temperature === 'number') body.temperature = profile.temperature;
  if (typeof profile.topP === 'number') body.top_p = profile.topP;
  if (typeof profile.maxTokens === 'number' && profile.maxTokens > 0) body.max_tokens = profile.maxTokens;
  if (profile.extraBody) Object.assign(body, profile.extraBody);

  if (thinkingEffort && (baseUrl.includes('nvidia.com') || profile.model.toLowerCase().includes('nemotron'))) {
    const kw = body.chat_template_kwargs && typeof body.chat_template_kwargs === 'object' ? { ...(body.chat_template_kwargs as Record<string, unknown>) } : {};
    delete kw.low_effort;
    delete kw.medium_effort;
    if (thinkingEffort === 'off') kw.enable_thinking = false;
    else if (thinkingEffort === 'low') { kw.enable_thinking = true; kw.low_effort = true; }
    else if (thinkingEffort === 'medium') { kw.enable_thinking = true; kw.medium_effort = true; }
    else { kw.enable_thinking = true; body.max_tokens = Math.max(Number(body.max_tokens || 0), 16384); }
    body.chat_template_kwargs = kw;
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    if (res.status === 401) {
      throw new Error(`OpenAI-compatible API error (401): ${errText || 'Unauthorized'} — Check your API key in Settings.`);
    }
    throw new Error(`OpenAI-compatible API error (${res.status}): ${errText}`);
  }
  const json = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string;
        reasoning_content?: string;
        tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
      };
    }>;
  };
  const msg = json.choices?.[0]?.message;
  const toolCalls: MobileToolCall[] = (msg?.tool_calls ?? []).map((tc, i) => {
    let parsed: Record<string, unknown> = {};
    try { parsed = JSON.parse(tc.function?.arguments || '{}') as Record<string, unknown>; } catch { parsed = {}; }
    return { id: tc.id || `tc_${i}_${Date.now()}`, name: tc.function?.name || '', arguments: parsed };
  }).filter((t) => Boolean(t.name));

  return {
    text: msg?.content ?? '',
    thinking: msg?.reasoning_content ?? '',
    toolCalls,
  };
}

async function analyzeImageMobile(
  att: ChatAttachment,
  prompt: string,
  activeProfile: ModelProfile,
  allProfiles: ModelProfile[],
): Promise<string> {
  if (!att.dataUrl) return `[Attached Image: ${att.name}]`;
  const nimProf = activeProfile.baseUrl.includes('nvidia.com')
    ? activeProfile
    : allProfiles.find((p) => p.baseUrl.includes('nvidia.com') && Boolean(sanitizeKey(p.apiKey)));
  const nimKey = nimProf ? sanitizeKey(nimProf.apiKey) : '';

  const graphicPromise = nimKey
    ? fetch('https://ai.api.nvidia.com/v1/cv/nvidia/nemotron-graphic-elements-v1', {
        method: 'POST',
        headers: { Authorization: `Bearer ${nimKey}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: [att.dataUrl] }),
      })
        .then(async (r) => (r.ok ? r.json() : null))
        .catch(() => null)
    : Promise.resolve(null);

  const vlmProfile: ModelProfile | null = isMultimodalModel(activeProfile)
    ? activeProfile
    : nimProf
      ? { ...nimProf, model: 'nvidia/nemotron-nano-12b-v2-vl', temperature: 0.2, maxTokens: 2048, extraBody: undefined }
      : null;

  const vlmPromise = vlmProfile
    ? callMobileLlm(
        vlmProfile,
        [
          {
            role: 'user',
            content: `Describe this image in detail (objects, UI, text/OCR verbatim, charts/values). Context: ${prompt || 'Analyze image.'}`,
            images: [{ mimeType: att.mimeType || 'image/png', dataUrl: att.dataUrl }],
          },
        ],
        undefined,
        'off',
      ).catch((e) => ({ text: `Vision note: ${e instanceof Error ? e.message : String(e)}`, thinking: '', toolCalls: [] }))
    : Promise.resolve({ text: 'No vision-capable model configured.', thinking: '', toolCalls: [] });

  const [graphicJson, vlmRes] = await Promise.all([graphicPromise, vlmPromise]);
  const parts = [`### Visual Analysis Report for "${att.name}"`];
  if (vlmRes.text) parts.push(`**Vision Model:**\n${vlmRes.text}`);

  const boxes = (graphicJson as { data?: Array<{ bounding_boxes?: Record<string, Array<{ confidence?: number }>> }> } | null)?.data?.[0]?.bounding_boxes;
  if (boxes) {
    const items = Object.entries(boxes).flatMap(([label, arr]) =>
      Array.isArray(arr) ? arr.map((b) => `- \`${label}\` (conf: ${(b.confidence ?? 1).toFixed(2)})`) : [],
    );
    if (items.length > 0) {
      parts.push(`**NVIDIA Nemotron Graphic Elements v1 (${items.length} detected):**\n${items.slice(0, 20).join('\n')}`);
    }
  }
  return parts.join('\n\n');
}

const MOBILE_TOOLS = [
  {
    name: 'update_focus',
    description: 'Update the live status summary pill (3-8 words).',
    parameters: { type: 'object', properties: { focusText: { type: 'string' } }, required: ['focusText'] },
  },
  {
    name: 'update_steps',
    description: 'Update the multi-step checklist.',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: { title: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'failed'] } },
            required: ['title', 'status'],
          },
        },
      },
      required: ['steps'],
    },
  },
  {
    name: 'create_artifact',
    description: 'Create a Markdown, HTML, or Plan artifact.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        kind: { type: 'string', enum: ['plan', 'markdown', 'html', 'walkthrough'] },
        content: { type: 'string' },
      },
      required: ['title', 'kind', 'content'],
    },
  },
  {
    name: 'web_search',
    description: 'Search the web using DuckDuckGo.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'fetch_url',
    description: 'Fetch readable text from any website URL.',
    parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'write_file',
    description: 'Create or overwrite a file in Andy Workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
  },
  {
    name: 'read_file',
    description: 'Read a file from Andy Workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
  {
    name: 'list_files',
    description: 'List files in Andy Workspace.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'add_task',
    description: 'Add a task to the user task list.',
    parameters: { type: 'object', properties: { title: { type: 'string' }, dueHint: { type: 'string' } }, required: ['title'] },
  },
  {
    name: 'save_note',
    description: 'Save a note.',
    parameters: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' } }, required: ['title', 'content'] },
  },
  {
    name: 'remember_fact',
    description: 'Save a persistent memory in Andy Brain.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['preference', 'environment', 'workflow', 'lesson', 'fact'] },
        content: { type: 'string' },
      },
      required: ['category', 'content'],
    },
  },
  {
    name: 'get_current_time',
    description: 'Get current local date and time.',
    parameters: { type: 'object', properties: {} },
  },
];

function getVirtualFiles(): Record<string, string> {
  return readJson<Record<string, string>>('vfs', {});
}

function saveVirtualFiles(files: Record<string, string>) {
  writeJson('vfs', files);
}

function getAllChats(): Record<string, ChatSession> {
  return readJson<Record<string, ChatSession>>('chats', {});
}

function saveChatToStore(chat: ChatSession): ChatSession {
  const chats = getAllChats();
  const next = { ...chat, updatedAt: Date.now() };
  chats[next.id] = next;
  writeJson('chats', chats);
  return next;
}

async function runMobileTurn(chat: ChatSession) {
  activeControllers.get(chat.id)?.abort();
  const controller = new AbortController();
  activeControllers.set(chat.id, controller);

  const settings = readJson<AnddySettings>('settings', DEFAULT_SETTINGS);
  const profile = settings.profiles.find((p) => p.id === chat.modelProfileId) ?? settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];
  const persona = settings.personas.find((p) => p.id === chat.personaId) ?? settings.personas[0];
  const mode: AgentMode = chat.mode ?? settings.agentMode ?? 'agent';

  try {
    const lastUser = [...chat.messages].reverse().find((m) => m.role === 'user');
    if (lastUser?.attachments?.some((a) => a.kind === 'image' && a.dataUrl && !a.content.startsWith('### Visual Analysis Report'))) {
      const focus = 'Analyzing image (Nemotron Graphic Elements v1 + Vision)...';
      chat.focusText = focus;
      emit({ type: 'focus_update', chatId: chat.id, focusText: focus });
      for (const att of lastUser.attachments) {
        if (att.kind === 'image' && att.dataUrl && !att.content.startsWith('### Visual Analysis Report')) {
          att.content = await analyzeImageMobile(att, lastUser.content, profile, settings.profiles);
        }
      }
      saveChatToStore(chat);
    }

    const memories = readJson<MemoryFact[]>('memories', []);
    const memStr = memories.slice(0, 10).map((m) => `- [${m.category}] ${m.content}`).join('\n');
    const sysPrompt = `${persona.systemPrompt}\nMode: ${mode.toUpperCase()}.\n${memStr ? `Memories:\n${memStr}` : ''}`;

    const maxSteps = mode === 'goal' ? 30 : 18;
    const passNativeImages = isMultimodalModel(profile);

    for (let step = 0; step < maxSteps; step++) {
      if (controller.signal.aborted) break;
      const assistantMsg: ChatMessage = { id: uid('msg'), role: 'assistant', content: '', thinking: '', toolActivities: [], timestamp: Date.now() };
      chat.messages.push(assistantMsg);

      const llmMsgs: MobileLlmMessage[] = [{ role: 'system', content: sysPrompt }];
      for (const m of chat.messages.slice(0, -1)) {
        if (m.role === 'user') {
          let txt = m.content;
          const imgs: Array<{ mimeType: string; dataUrl: string }> = [];
          for (const a of m.attachments ?? []) {
            if (a.kind === 'image') {
              txt += `\n\n${a.content}`;
              if (passNativeImages && a.dataUrl) imgs.push({ mimeType: a.mimeType || 'image/png', dataUrl: a.dataUrl });
            } else {
              txt += `\n\n--- File: ${a.name} ---\n${a.content}`;
            }
          }
          llmMsgs.push({ role: 'user', content: txt, images: imgs.length ? imgs : undefined });
        } else {
          llmMsgs.push({
            role: 'assistant',
            content: m.content,
            toolCalls: m.toolActivities?.map((t) => ({ id: t.id, name: t.name, arguments: t.args })),
          });
          for (const t of m.toolActivities ?? []) {
            llmMsgs.push({ role: 'tool', toolCallId: t.id, toolName: t.name, content: t.result ?? '' });
          }
        }
      }

      const res = await callMobileLlm(
        profile,
        llmMsgs,
        settings.enableAssistantTools ? MOBILE_TOOLS : undefined,
        settings.thinkingEffort,
        controller.signal,
      );

      if (res.thinking) {
        assistantMsg.thinking = res.thinking;
        emit({ type: 'thinking_delta', chatId: chat.id, messageId: assistantMsg.id, delta: res.thinking });
      }
      if (res.text) {
        assistantMsg.content = res.text;
        emit({ type: 'text_delta', chatId: chat.id, messageId: assistantMsg.id, delta: res.text });
      }

      if (!res.toolCalls.length) break;

      for (const tc of res.toolCalls) {
        const act: ToolActivity = { id: tc.id, name: tc.name, args: tc.arguments, status: 'running' };
        assistantMsg.toolActivities = [...(assistantMsg.toolActivities ?? []), act];
        emit({ type: 'tool_start', chatId: chat.id, messageId: assistantMsg.id, tool: act });

        try {
          if (tc.name === 'update_focus') {
            chat.focusText = String(tc.arguments.focusText || '');
            emit({ type: 'focus_update', chatId: chat.id, focusText: chat.focusText });
            act.result = chat.focusText;
          } else if (tc.name === 'update_steps') {
            chat.steps = (tc.arguments.steps as AgentStep[]) ?? [];
            emit({ type: 'steps_updated', chatId: chat.id, steps: chat.steps });
            act.result = 'Steps updated';
          } else if (tc.name === 'create_artifact') {
            const art: ArtifactItem = {
              id: uid('art'),
              title: String(tc.arguments.title || 'Artifact'),
              kind: (tc.arguments.kind as ArtifactItem['kind']) || 'markdown',
              content: String(tc.arguments.content || ''),
              createdAt: Date.now(),
            };
            chat.artifacts = [...(chat.artifacts ?? []), art];
            act.artifactId = art.id;
            emit({ type: 'artifact_created', chatId: chat.id, artifact: art });
            act.result = `Created artifact "${art.title}"`;
          } else if (tc.name === 'write_file') {
            const fPath = String(tc.arguments.path || 'untitled.txt').replace(/^\/+/, '');
            const content = String(tc.arguments.content || '');
            const vfs = getVirtualFiles();
            const isNew = !(fPath in vfs);
            const before = vfs[fPath] ?? '';
            vfs[fPath] = content;
            saveVirtualFiles(vfs);
            const chg: FileChangeRecord = {
              id: uid('chg'),
              filePath: fPath,
              beforeContent: before,
              afterContent: content,
              isNewFile: isNew,
              additions: content.split('\n').length,
              deletions: before ? before.split('\n').length : 0,
              timestamp: Date.now(),
            };
            chat.fileChanges = [...(chat.fileChanges ?? []), chg];
            act.diffId = chg.id;
            emit({ type: 'file_changed', chatId: chat.id, change: chg });
            act.result = `Saved ${fPath}`;
          } else if (tc.name === 'read_file') {
            const fPath = String(tc.arguments.path || '').replace(/^\/+/, '');
            const vfs = getVirtualFiles();
            act.result = fPath in vfs ? vfs[fPath] : `File not found: ${fPath}`;
          } else if (tc.name === 'list_files') {
            act.result = Object.keys(getVirtualFiles()).join('\n') || '(workspace empty)';
          } else if (tc.name === 'add_task') {
            const tasks = readJson<TaskItem[]>('tasks', []);
            const next = [{ id: uid('task'), title: String(tc.arguments.title || ''), completed: false, dueHint: tc.arguments.dueHint ? String(tc.arguments.dueHint) : undefined, createdAt: Date.now() }, ...tasks];
            writeJson('tasks', next);
            emit({ type: 'tasks_updated', tasks: next });
            act.result = 'Task added.';
          } else if (tc.name === 'save_note') {
            const notes = readJson<NoteItem[]>('notes', []);
            const next = [{ id: uid('note'), title: String(tc.arguments.title || 'Note'), content: String(tc.arguments.content || ''), tags: [], updatedAt: Date.now() }, ...notes];
            writeJson('notes', next);
            emit({ type: 'notes_updated', notes: next });
            act.result = 'Note saved.';
          } else if (tc.name === 'remember_fact') {
            const mems = readJson<MemoryFact[]>('memories', []);
            const next: MemoryFact[] = [{ id: uid('mem'), category: (tc.arguments.category as MemoryCategory) || 'fact', content: String(tc.arguments.content || ''), tags: [], createdAt: Date.now(), updatedAt: Date.now() }, ...mems];
            writeJson('memories', next);
            emit({ type: 'memories_updated', memories: next });
            act.result = 'Remembered.';
          } else if (tc.name === 'web_search') {
            const q = String(tc.arguments.query || '');
            const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`);
            const html = await r.text();
            act.result = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 4000);
          } else if (tc.name === 'fetch_url') {
            const r = await fetch(String(tc.arguments.url || ''));
            const html = await r.text();
            act.result = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 6000);
          } else if (tc.name === 'get_current_time') {
            act.result = new Date().toLocaleString();
          } else {
            act.result = 'Tool completed.';
          }
          act.status = 'completed';
        } catch (err) {
          act.status = 'error';
          act.result = err instanceof Error ? err.message : String(err);
        }
        emit({ type: 'tool_result', chatId: chat.id, messageId: assistantMsg.id, tool: act });
      }
      saveChatToStore(chat);
    }

    const saved = saveChatToStore(chat);
    emit({ type: 'done', chatId: chat.id, chat: saved });
  } catch (err) {
    saveChatToStore(chat);
    emit({ type: 'error', chatId: chat.id, error: err instanceof Error ? err.message : String(err) });
  } finally {
    activeControllers.delete(chat.id);
  }
}

export function isMobileRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean((window as unknown as { __ANDY_MOBILE__?: boolean }).__ANDY_MOBILE__);
}

export function initAndroidBridge() {
  if (typeof window === 'undefined' || (window as unknown as { anddy?: AnddyApi }).anddy) {
    return;
  }
  (window as unknown as { __ANDY_MOBILE__?: boolean }).__ANDY_MOBILE__ = true;

  const api: AnddyApi = {
    window: {
      minimize: async () => {},
      maximize: async () => {},
      close: async () => {},
      isMaximized: async () => false,
      setAlwaysOnTop: async (flag) => flag,
      onMaximizedChange: () => () => {},
    },
    dialog: {
      pickTextFile: () =>
        new Promise((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = 'image/*,.txt,.md,.json,.csv,.log,.ts,.tsx,.js,.py';
          input.onchange = () => {
            const file = input.files?.[0];
            if (!file) {
              resolve(null);
              return;
            }
            const reader = new FileReader();
            if (file.type.startsWith('image/')) {
              reader.onload = () =>
                resolve({
                  name: file.name,
                  content: '[Image attached]',
                  kind: 'image',
                  mimeType: file.type || 'image/png',
                  dataUrl: String(reader.result || ''),
                });
              reader.readAsDataURL(file);
            } else {
              reader.onload = () =>
                resolve({
                  name: file.name,
                  content: String(reader.result || '').slice(0, 24000),
                  kind: 'text',
                });
              reader.readAsText(file);
            }
          };
          input.click();
        }),
      readFileAttachment: async () => null,
      getPathForFile: () => '',
      pickFolder: async () => '/AndyWorkspace',
      createSubfolder: async (parentDir: string, folderName: string) => {
        const safe = (folderName ?? '')
          .trim()
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
          .replace(/^\.+|\.+$/g, '')
          .slice(0, 64);
        if (!safe) return { ok: false, error: 'Invalid subfolder name.' };
        return { ok: true, path: `${parentDir.replace(/\/+$/, '')}/${safe}` };
      },
      exportMarkdown: async (title, markdown) => {
        const blob = new Blob([markdown], { type: 'text/markdown' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 32) || 'andy-chat'}.md`;
        a.click();
        URL.revokeObjectURL(url);
        return true;
      },
      exportJson: async (title, jsonText) => {
        const blob = new Blob([jsonText], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 32) || 'settings-backup'}.json`;
        a.click();
        URL.revokeObjectURL(url);
        return true;
      },
      exportPdf: async () => ({
        ok: false,
        error: 'PDF export is available on Windows desktop.',
      }),
    },
    screen: {
      capture: async () => null,
      captureForSnip: async () => null,
      onCaptured: () => () => {},
      onSnipCaptured: () => () => {},
    },
    voice: {
      getOfflineStatus: async () => ({
        installed: false,
        exePath: '',
        modelPath: '',
        exeExists: false,
        modelExists: false,
      }),
      installOffline: async (_modelQuality) => ({
        installed: false,
        exePath: '',
        modelPath: '',
        exeExists: false,
        modelExists: false,
      }),
      synthesize: async () => ({ ok: false, error: 'Use browser speechSynthesis on Android.' }),
    },
    mcp: {
      listTools: async () => ({ ok: false, tools: [], error: 'MCP servers are supported on Windows desktop.' }),
    },
    git: {
      getStatus: async () => ({
        workingDirectory: '/AndyWorkspace',
        isGitRepo: false,
        hasGitCli: false,
        branch: 'main',
        repoSlug: 'prantosarker222/Andy',
        hasPat: false,
        files: Object.keys(getVirtualFiles()).map((p) => ({ path: p, status: 'workspace' as const })),
      }),
      syncRepo: async () => ({
        ok: false,
        committedFiles: 0,
        message: 'GitHub repo sync is available on Windows desktop.',
      }),
      sandboxStatus: async () => ({ active: false, isGitRepo: false, hasGitCli: false, currentBranch: '', changedFilesCount: 0 }),
      sandboxStart: async () => ({ ok: false, status: { active: false, isGitRepo: false, hasGitCli: false, currentBranch: '', changedFilesCount: 0 }, message: 'Desktop only.' }),
      sandboxMerge: async () => ({ ok: false, status: { active: false, isGitRepo: false, hasGitCli: false, currentBranch: '', changedFilesCount: 0 }, message: 'Desktop only.' }),
      sandboxDiscard: async () => ({ ok: false, status: { active: false, isGitRepo: false, hasGitCli: false, currentBranch: '', changedFilesCount: 0 }, message: 'Desktop only.' }),
    },
    clipboard: {
      readText: async () => navigator.clipboard?.readText().catch(() => '') ?? '',
      writeText: async (text) => {
        await navigator.clipboard?.writeText(text ?? '').catch(() => {});
      },
    },
    settings: {
      get: async () => {
        const s = readJson<AnddySettings>('settings', DEFAULT_SETTINGS);
        const profiles = [...(s.profiles ?? DEFAULT_PROFILES)];
        for (const def of DEFAULT_PROFILES) {
          if (def.id.startsWith('profile-nvidia-') && !profiles.some((p) => p.id === def.id)) {
            profiles.push({ ...def });
          }
        }
        const nimKey =
          profiles.find((p) => p.id === 'profile-nvidia-nim' && p.apiKey.trim())?.apiKey.trim() ||
          profiles.find((p) => p.baseUrl.includes('nvidia.com') && p.apiKey.trim())?.apiKey.trim() ||
          '';
        return {
          ...s,
          profiles: profiles.map((p) =>
            p.baseUrl.includes('nvidia.com') && !p.apiKey.trim() && nimKey ? { ...p, apiKey: nimKey } : p,
          ),
        };
      },
      save: async (next) => writeJson('settings', next),
    },
    llm: {
      testConnection: async (profile) => {
        const t0 = Date.now();
        try {
          const res = await callMobileLlm(profile, [{ role: 'user', content: 'Reply with OK.' }], undefined, 'off', AbortSignal.timeout(20000));
          return { ok: true, latencyMs: Date.now() - t0, message: `Connected to ${profile.model}: ${res.text.slice(0, 40) || 'OK'}` };
        } catch (err) {
          return { ok: false, latencyMs: Date.now() - t0, message: err instanceof Error ? err.message : String(err) };
        }
      },
      listModels: async (profile) => {
        try {
          const apiKey = sanitizeKey(profile.apiKey);
          const base = profile.baseUrl.replace(/\/+$/, '');
          const headers: Record<string, string> = {};
          if (profile.protocol === 'anthropic') {
            headers['x-api-key'] = apiKey;
            headers['anthropic-version'] = '2023-06-01';
          } else if (apiKey && profile.protocol !== 'gemini') {
            headers['Authorization'] = `Bearer ${apiKey}`;
          }
          const url = profile.protocol === 'gemini' ? `${base}/models?key=${encodeURIComponent(apiKey)}` : `${base}/models`;
          const res = await fetch(url, { headers });
          if (!res.ok) return { ok: false, models: [], error: `HTTP ${res.status}` };
          const json = (await res.json()) as { data?: Array<{ id?: string }>; models?: Array<{ id?: string; name?: string }> };
          const list = [
            ...(json.data ?? []).map((x) => x.id || ''),
            ...(json.models ?? []).map((x) => (x.name || x.id || '').replace(/^models\//, '')),
          ].filter(Boolean);
          return { ok: true, models: Array.from(new Set(list)).sort() };
        } catch (err) {
          return { ok: false, models: [], error: err instanceof Error ? err.message : String(err) };
        }
      },
      discoverLocal: async () => [],
      syncModelPool: async () => ({ ok: false, entries: [], counts: {}, error: 'Desktop only.' }),
      syncAllModelPools: async () => ({ ok: false, entries: [], counts: {}, error: 'Desktop only.' }),
      testModelPool: async (_limit?: number, _onlyUnknown?: boolean, _providerOrigin?: string) => ({ ok: false, entries: [], liveCount: 0, checkedCount: 0, error: 'Desktop only.' }),
      transcribeAudio: async () => ({
        ok: false,
        text: '',
        error: 'Use device keyboard voice input on mobile.',
      }),
    },
    chats: {
      list: async () => {
        const chats = Object.values(getAllChats());
        const summaries: ChatSessionSummary[] = chats.map((c) => ({
          id: c.id,
          title: c.title,
          pinned: c.pinned,
          personaId: c.personaId,
          messageCount: c.messages.length,
          updatedAt: c.updatedAt,
        }));
        return summaries.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.updatedAt - a.updatedAt));
      },
      get: async (id) => getAllChats()[id] ?? null,
      create: async (personaId, modelProfileId, title, projectFolder) => {
        const s = readJson<AnddySettings>('settings', DEFAULT_SETTINGS);
        const now = Date.now();
        const cleanTitle = (title ?? '').trim().slice(0, 80);
        const hasCustomTitle =
          cleanTitle.length > 0 && cleanTitle.toLowerCase() !== 'new chat';
        const c: ChatSession = {
          id: uid('chat'),
          title: hasCustomTitle ? cleanTitle : 'New Chat',
          pinned: false,
          personaId: personaId || s.activePersonaId,
          modelProfileId: modelProfileId || s.activeProfileId,
          ...(projectFolder?.trim() ? { projectFolder: projectFolder.trim() } : {}),
          ...(hasCustomTitle ? { setupCompleted: true } : {}),
          messages: [],
          createdAt: now,
          updatedAt: now,
        };
        return saveChatToStore(c);
      },
      save: async (chat) => saveChatToStore(chat),
      rename: async (id, title) => {
        const c = getAllChats()[id];
        if (!c) return null;
        c.title = title.trim() || c.title;
        return saveChatToStore(c);
      },
      togglePin: async (id) => {
        const c = getAllChats()[id];
        if (!c) return null;
        c.pinned = !c.pinned;
        if (c.pinned) c.archived = false;
        return saveChatToStore(c);
      },
      toggleArchive: async (id) => {
        const c = getAllChats()[id];
        if (!c) return null;
        c.archived = !c.archived;
        if (c.archived) c.pinned = false;
        return saveChatToStore(c);
      },
      delete: async (id) => {
        const all = getAllChats();
        const existing = all[id];
        if (existing) {
          const trash = readJson<import('../../shared/types').TrashItem[]>('trash', []);
          trash.unshift({
            id: uid('trash'),
            kind: 'chat',
            originalId: existing.id,
            title: existing.title || 'Untitled Chat',
            preview: `${existing.messages.length} message(s)`,
            deletedAt: Date.now(),
            payload: existing,
          });
          writeJson('trash', trash.slice(0, 200));
        }
        delete all[id];
        writeJson('chats', all);
      },
      fork: async (chatId, upToMessageId) => {
        const all = getAllChats();
        const orig = all[chatId];
        if (!orig) return null;
        const idx = orig.messages.findIndex((m) => m.id === upToMessageId);
        const sliced = idx >= 0 ? orig.messages.slice(0, idx + 1) : [...orig.messages];
        const now = Date.now();
        const forked: ChatSession = {
          ...orig,
          id: uid('chat'),
          title: `${orig.title} (Branch)`.slice(0, 80),
          pinned: false,
          messages: structuredClone(sliced),
          createdAt: now,
          updatedAt: now,
        };
        return saveChatToStore(forked);
      },
      search: async (query, limit = 12) => {
        const q = query.trim().toLowerCase();
        if (q.length < 2) return [];
        const hits: Array<{ chatId: string; title: string; role: string; updatedAt: number; snippet: string }> = [];
        for (const c of Object.values(getAllChats())) {
          for (const m of c.messages) {
            const idx = (m.content || '').toLowerCase().indexOf(q);
            if (idx !== -1) {
              const start = Math.max(0, idx - 60);
              hits.push({
                chatId: c.id,
                title: c.title,
                role: m.role,
                updatedAt: m.timestamp || c.updatedAt,
                snippet: (m.content || '').slice(start, start + 220).replace(/\s+/g, ' '),
              });
            }
          }
        }
        return hits.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
      },
      backup: async () => ({
        ok: false,
        error: 'Full zip backup is available on the Windows desktop app.',
      }),
      restore: async () => ({
        ok: false,
        error: 'Full zip restore is available on the Windows desktop app.',
      }),
    },
    tasks: {
      list: async () => readJson<TaskItem[]>('tasks', []),
      add: async (title, dueHint) => writeJson('tasks', [{ id: uid('task'), title, completed: false, dueHint, createdAt: Date.now() }, ...readJson<TaskItem[]>('tasks', [])]),
      toggle: async (id) => writeJson('tasks', readJson<TaskItem[]>('tasks', []).map((t) => (t.id === id ? { ...t, completed: !t.completed } : t))),
      delete: async (id) => writeJson('tasks', readJson<TaskItem[]>('tasks', []).filter((t) => t.id !== id)),
    },
    notes: {
      list: async () => readJson<NoteItem[]>('notes', []),
      save: async (note) => {
        const notes = readJson<NoteItem[]>('notes', []);
        const idx = note.id ? notes.findIndex((n) => n.id === note.id) : -1;
        if (idx !== -1) {
          notes[idx] = { ...notes[idx], title: note.title, content: note.content, tags: note.tags ?? [], updatedAt: Date.now() };
          return writeJson('notes', notes);
        }
        return writeJson('notes', [{ id: uid('note'), title: note.title, content: note.content, tags: note.tags ?? [], updatedAt: Date.now() }, ...notes]);
      },
      delete: async (id) => writeJson('notes', readJson<NoteItem[]>('notes', []).filter((n) => n.id !== id)),
    },
    skills: {
      list: async () => readJson<SkillItem[]>('skills', []),
      save: async (skill) => {
        const list = readJson<SkillItem[]>('skills', []);
        const slug = (skill.slug || skill.name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
        const created: SkillItem = { id: skill.id || uid('skill'), slug, name: skill.name, description: skill.description, content: skill.content, sourceUrl: skill.sourceUrl, enabled: skill.enabled ?? true, autoLearned: skill.autoLearned, updatedAt: Date.now() };
        return writeJson('skills', [created, ...list.filter((s) => s.slug !== slug)]);
      },
      toggle: async (id) => writeJson('skills', readJson<SkillItem[]>('skills', []).map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s))),
      delete: async (id) => writeJson('skills', readJson<SkillItem[]>('skills', []).filter((s) => s.id !== id)),
      importFromGitHub: async (repoOrUrl) => {
        const m = repoOrUrl.match(/github\.com\/([^/]+)\/([^/#?]+)/i) || repoOrUrl.match(/^([^/]+)\/([^/]+)$/);
        if (!m) return { imported: 0, skills: readJson<SkillItem[]>('skills', []), message: 'Invalid GitHub repo.' };
        const r = await fetch(`https://raw.githubusercontent.com/${m[1]}/${m[2].replace(/\.git$/, '')}/main/SKILL.md`);
        const list = readJson<SkillItem[]>('skills', []);
        if (!r.ok) return { imported: 0, skills: list, message: `Could not fetch SKILL.md (${r.status})` };
        const txt = await r.text();
        const item: SkillItem = { id: uid('skill'), slug: m[2].toLowerCase(), name: m[2], description: `Imported from ${m[1]}/${m[2]}`, content: txt, sourceUrl: repoOrUrl, enabled: true, updatedAt: Date.now() };
        const next = writeJson('skills', [item, ...list]);
        return { imported: 1, skills: next, message: `Imported skill "${item.name}".` };
      },
      backupToGitHub: async () => ({
        ok: false,
        committedFiles: 0,
        message: 'GitHub skills backup is available on the Windows desktop app.',
      }),
      restoreFromGitHub: async () => ({
        ok: false,
        restoredCount: 0,
        skills: readJson<SkillItem[]>('skills', []),
        message: 'GitHub skills restore is available on the Windows desktop app.',
      }),
      syncCatalog: async () => ({
        repoSlug: '',
        branch: 'main',
        syncedAt: 0,
        totalCount: 0,
        entries: [],
        error: 'Skill catalog sync is available on the Windows desktop app.',
      }),
      searchCatalog: async () => [],
      installFromCatalog: async () => ({
        ok: false,
        skills: readJson<SkillItem[]>('skills', []),
        message: 'Catalog skill install is available on the Windows desktop app.',
      }),
      browseBuiltIn: async () => ({
        total: 0,
        filteredTotal: 0,
        categories: [],
        items: [],
      }),
      readBuiltIn: async () => ({
        ok: false,
        error: 'Built-in skill pack is available on the Windows desktop app.',
      }),
    },
    brain: {
      listMemories: async () => readJson<MemoryFact[]>('memories', []),
      addMemory: async (category, content, tags = []) => writeJson('memories', [{ id: uid('mem'), category, content, tags, createdAt: Date.now(), updatedAt: Date.now() }, ...readJson<MemoryFact[]>('memories', [])]),
      deleteMemory: async (id) => writeJson('memories', readJson<MemoryFact[]>('memories', []).filter((m) => m.id !== id)),
      reflectOnChat: async () => ({ addedMemories: 0, addedSkills: 0 }),
    },
    monitors: {
      list: async () => readJson<SiteMonitor[]>('monitors', []),
      add: async (input) => writeJson('monitors', [{ id: uid('mon'), ...input, enabled: true, state: 'idle', history: [] }, ...readJson<SiteMonitor[]>('monitors', [])]),
      toggle: async (id) => writeJson('monitors', readJson<SiteMonitor[]>('monitors', []).map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m))),
      checkNow: async (id) => {
        const list = readJson<SiteMonitor[]>('monitors', []);
        const target = list.find((m) => m.id === id);
        if (target) {
          const t0 = Date.now();
          try {
            const r = await fetch(target.url);
            target.lastStatus = r.status;
            target.lastLatencyMs = Date.now() - t0;
            target.lastCheckedAt = Date.now();
            target.state = r.ok ? 'ok' : 'down';
          } catch {
            target.state = 'down';
            target.lastCheckedAt = Date.now();
          }
        }
        return writeJson('monitors', list);
      },
      delete: async (id) => writeJson('monitors', readJson<SiteMonitor[]>('monitors', []).filter((m) => m.id !== id)),
    },
    automations: {
      list: async () => readJson<ScheduledJob[]>('automations', []),
      add: async (input) => writeJson('automations', [{ id: uid('auto'), ...input, enabled: true, createdAt: Date.now() }, ...readJson<ScheduledJob[]>('automations', [])]),
      toggle: async (id) => writeJson('automations', readJson<ScheduledJob[]>('automations', []).map((j) => (j.id === id ? { ...j, enabled: !j.enabled } : j))),
      runNow: async () => readJson<ScheduledJob[]>('automations', []),
      delete: async (id) => writeJson('automations', readJson<ScheduledJob[]>('automations', []).filter((j) => j.id !== id)),
    },
    workspace: {
      listDir: async (): Promise<WorkspaceEntry[]> =>
        Object.keys(getVirtualFiles()).map((name) => ({ name, fullPath: name, relativePath: name, type: 'file' })),
      readFile: async (filePath) => ({ content: getVirtualFiles()[filePath.replace(/^\/+/, '')] ?? '', isBinary: false }),
      writeFile: async (filePath, content) => {
        const vfs = getVirtualFiles();
        vfs[filePath.replace(/^\/+/, '')] = content;
        saveVirtualFiles(vfs);
      },
      searchFiles: async (query) => {
        const q = query.trim().toLowerCase();
        if (!q) return [];
        const vfs = getVirtualFiles();
        const results = [];
        for (const [name, txt] of Object.entries(vfs)) {
          const lines = txt.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(q)) {
              results.push({ filePath: name, relativePath: name, line: i + 1, preview: lines[i].trim().slice(0, 140) });
            }
          }
        }
        return results;
      },
      runTerminal: async () => ({ exitCode: 1, output: 'Terminal is available on Windows desktop.', cwd: '/AndyWorkspace' }),
      killTerminal: async () => {},
      readProjectRules: async () => ({ exists: false, filePath: 'ANDY.md', content: localStorage.getItem('andy_mobile_rules_md') || '' }),
      saveProjectRules: async (content) => {
        localStorage.setItem('andy_mobile_rules_md', content);
        return { ok: true, filePath: 'ANDY.md' };
      },
      getTerminalCwd: async () => '/AndyWorkspace',
      onTerminalOutput: () => () => {},
      startShell: async () => ({ ok: false, cwd: '/AndyWorkspace' }),
      writeShellInput: async () => {},
      interruptShell: async () => {},
      onShellData: () => () => {},
    },
    rag: {
      getStats: async () => ({ totalDocuments: 0, totalChunks: 0, hasVectors: false }),
      rebuild: async () => ({ totalDocuments: 0, totalChunks: 0, hasVectors: false }),
      query: async () => [],
    },
    triggers: {
      list: async () => [],
      add: async () => [],
      toggle: async () => [],
      delete: async () => [],
    },
    telemetry: {
      getSummary: async () => [],
      clear: async () => {},
    },
    checkpoints: {
      list: async () => [],
      create: async () => [],
      restore: async () => ({ ok: false, restoredFiles: 0, message: 'Checkpoints are available on desktop.' }),
      delete: async () => [],
    },
    companion: {
      getStatus: async () => ({ running: false, port: 47910, urls: [], token: '', pairingPayload: '' }),
      start: async () => ({ running: false, port: 47910, urls: [], token: '', pairingPayload: '' }),
      stop: async () => ({ running: false, port: 47910, urls: [], token: '', pairingPayload: '' }),
    },
    hud: {
      toggle: async () => {},
      hide: async () => {},
      openMain: async () => {},
    },
    recorder: {
      recordSession: async () => ({ ok: false, steps: [], summaryMarkdown: '', error: 'Browser recorder runs on Windows desktop.' }),
    },
    bgTasks: {
      list: async () => [],
      start: async () => ({
        id: 'bg_mobile',
        label: 'Desktop only',
        command: '',
        cwd: '',
        status: 'failed',
        exitCode: 1,
        startedAt: Date.now(),
        finishedAt: Date.now(),
        outputTail: 'Background tasks run on Windows desktop.',
      }),
      getOutput: async () => ({ ok: false, output: '', error: 'Background tasks run on Windows desktop.' }),
      sendInput: async () => ({ ok: false, error: 'Background tasks run on Windows desktop.' }),
      kill: async () => ({ ok: false, error: 'Background tasks run on Windows desktop.' }),
      clearFinished: async () => [],
      onUpdated: () => () => {},
    },
    swarm: {
      getState: async () => ({ workers: [], messages: [] }),
      postMessage: async () => ({ workers: [], messages: [] }),
      mergeWorker: async () => ({ ok: false, message: 'Swarm runs on Windows desktop.', state: { workers: [], messages: [] } }),
      discardWorker: async () => ({ ok: false, message: 'Swarm runs on Windows desktop.', state: { workers: [], messages: [] } }),
      clear: async () => ({ workers: [], messages: [] }),
      onUpdated: () => () => {},
    },
    telegram: {
      getStatus: async () => ({ running: false, enabled: false }),
      start: async () => ({ running: false, enabled: false, lastError: 'Desktop only.' }),
      stop: async () => ({ running: false, enabled: false }),
      testSend: async () => ({ ok: false, error: 'Desktop only.' }),
    },
    doctor: {
      check: async () => [],
      install: async () => ({ ok: false, message: 'Desktop only.', items: [] }),
    },
    workflows: {
      list: async () => [],
      save: async () => [],
      toggle: async () => [],
      runNow: async () => [],
      delete: async () => [],
    },
    clipper: {
      clipUrl: async (url) => ({ ok: false, sourceType: 'webpage', url, title: '', content: '', error: 'Desktop only.' }),
    },
    templates: {
      list: async () => [],
      save: async () => [],
      delete: async () => [],
    },
    trash: {
      list: async () => readJson<import('../../shared/types').TrashItem[]>('trash', []),
      restore: async (trashId) => {
        const list = readJson<import('../../shared/types').TrashItem[]>('trash', []);
        const item = list.find((t) => t.id === trashId);
        if (!item) return { ok: false, items: list, error: 'Trash item not found.' };
        if (item.kind === 'chat') {
          const c = item.payload as ChatSession;
          saveChatToStore({ ...c, archived: false });
        }
        const next = list.filter((t) => t.id !== trashId);
        writeJson('trash', next);
        return { ok: true, kind: item.kind, restoredId: item.originalId, items: next };
      },
      deletePermanent: async (trashId) => {
        const next = readJson<import('../../shared/types').TrashItem[]>('trash', []).filter((t) => t.id !== trashId);
        writeJson('trash', next);
        return next;
      },
      empty: async () => {
        writeJson('trash', []);
        return [];
      },
    },
    app: {
      getVersion: async () => '1.6.10',
      checkForUpdate: async () => ({
        hasUpdate: false,
        currentVersion: '1.6.10',
        latestVersion: '1.6.10',
        releaseUrl: 'https://github.com/prantosarker222/Andy/releases',
      }),
      getUpdateStatus: async () => ({ phase: 'idle', currentVersion: '1.6.10' }),
      downloadAndInstallUpdate: async () => ({ ok: false, error: 'Use GitHub release APK on Android.' }),
      installDownloadedUpdate: async () => ({ ok: false, error: 'Use GitHub release APK on Android.' }),
      onUpdateProgress: () => () => {},
      onUpdateStatus: () => () => {},
      onOpenBrowserUrl: () => () => {},
      onVoiceToggle: () => () => {},
      onContextOpen: () => () => {},
      setContextMenuEnabled: async () => ({ ok: false, enabled: false, error: 'Windows only.' }),
      getContextMenuEnabled: async () => false,
      openExternal: async (url) => {
        window.open(url, '_blank');
      },
    },
    assistant: {
      send: async (params) => {
        const chat = getAllChats()[params.chatId];
        if (!chat) throw new Error('Chat not found.');
        chat.personaId = params.personaId;
        chat.modelProfileId = params.modelProfileId;
        if (params.mode) chat.mode = params.mode;
        if (chat.messages.length === 0) chat.title = params.prompt.slice(0, 42) || 'New Chat';
        chat.messages.push({ id: uid('msg'), role: 'user', content: params.prompt, attachments: params.attachments, timestamp: Date.now() });
        saveChatToStore(chat);
        await runMobileTurn(chat);
      },
      regenerate: async (chatId, personaId, modelProfileId) => {
        const chat = getAllChats()[chatId];
        if (!chat) return;
        chat.personaId = personaId;
        chat.modelProfileId = modelProfileId;
        while (chat.messages.length && chat.messages[chat.messages.length - 1].role === 'assistant') chat.messages.pop();
        saveChatToStore(chat);
        await runMobileTurn(chat);
      },
      stop: async (chatId) => {
        activeControllers.get(chatId)?.abort();
        activeControllers.delete(chatId);
      },
      approveAction: async () => {},
      approvePlan: async (chatId) => {
        const chat = getAllChats()[chatId];
        if (chat) await runMobileTurn(chat);
      },
      resume: async (chatId) => {
        const chat = getAllChats()[chatId];
        if (chat) await runMobileTurn(chat);
      },
      revertFileChange: async (chatId, changeId) => {
        const chat = getAllChats()[chatId];
        if (!chat) throw new Error('Chat not found.');
        const chg = (chat.fileChanges ?? []).find((c) => c.id === changeId);
        if (chg) {
          const vfs = getVirtualFiles();
          if (chg.isNewFile) delete vfs[chg.filePath];
          else vfs[chg.filePath] = chg.beforeContent;
          saveVirtualFiles(vfs);
          chg.reverted = true;
        }
        return saveChatToStore(chat);
      },
      undoTurn: async (chatId, userMessageId): Promise<UndoTurnResult> => {
        const chat = getAllChats()[chatId];
        if (!chat) throw new Error('Chat not found.');
        let idx = -1;
        if (userMessageId) idx = chat.messages.findIndex((m) => m.id === userMessageId && m.role === 'user');
        else {
          for (let i = chat.messages.length - 1; i >= 0; i--) {
            if (chat.messages[i].role === 'user') { idx = i; break; }
          }
        }
        if (idx === -1) throw new Error('No user message found.');
        const targetMsg = chat.messages[idx];
        const vfs = getVirtualFiles();
        let revertedFilesCount = 0;
        const keptChanges: FileChangeRecord[] = [];
        for (const chg of [...(chat.fileChanges ?? [])].reverse()) {
          if (chg.timestamp >= targetMsg.timestamp) {
            if (!chg.reverted) {
              if (chg.isNewFile) delete vfs[chg.filePath];
              else vfs[chg.filePath] = chg.beforeContent;
              revertedFilesCount += 1;
            }
          } else {
            keptChanges.unshift(chg);
          }
        }
        saveVirtualFiles(vfs);
        chat.messages = chat.messages.slice(0, idx);
        chat.fileChanges = keptChanges;
        chat.focusText = undefined;
        chat.steps = undefined;
        if (chat.messages.length === 0) chat.title = 'New Chat';
        const saved = saveChatToStore(chat);
        return {
          chat: saved,
          restoredPrompt: targetMsg.content,
          restoredAttachments: targetMsg.attachments ?? [],
          revertedFilesCount,
        };
      },
      compactChat: async (chatId) => {
        const chat = getAllChats()[chatId];
        if (!chat) throw new Error('Chat not found.');
        return chat;
      },
      continueInNewChat: async (chatId) => {
        const chat = getAllChats()[chatId];
        if (!chat) throw new Error('Chat not found.');
        return chat;
      },
      onEvent: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
  };

  (window as unknown as { anddy: AnddyApi }).anddy = api;
}
