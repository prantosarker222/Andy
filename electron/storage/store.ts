import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { estimateCallCostUsd } from '../llm/costEstimator';
import { classifyModelRole, enrichModelPoolEntry } from '../llm/modelPool';
import type {
  AnddySettings,
  ChatSession,
  ChatSessionSummary,
  EventTriggerKind,
  EventTriggerRule,
  MemoryCategory,
  MemoryFact,
  ModelProfile,
  NoteItem,
  Persona,
  PromptTemplate,
  ScheduledJob,
  SiteMonitor,
  SkillItem,
  TaskItem,
  TelemetryEntry,
  TelemetrySummaryItem,
  TrashItem,
  TrashItemKind,
  WorkflowChain,
  WorkspaceCheckpointSummary,
} from '../../shared/types';

export interface SafeStorageLike {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

export function sanitizeApiKey(raw: string): string {
  if (!raw) return '';
  let key = raw.replace(/[\r\n]+/g, '').trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  key = key.replace(/^bearer\s+/i, '').trim();
  return key;
}

export function sanitizeEnvValue(raw: string): string {
  return raw ? raw.replace(/[\r\n]+/g, '').trim() : '';
}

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
    topP: 0.95,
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
    topP: 0.9,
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
    temperature: 0.2,
    maxTokens: 4096,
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
    id: 'profile-nvidia-stt',
    name: 'NVIDIA Voice STT (Whisper v3)',
    protocol: 'openai-compatible',
    capability: 'audio',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: '',
    model: 'openai/whisper-large-v3',
  },
  {
    id: 'profile-groq-stt',
    name: 'Groq Voice STT (Whisper Large-v3-Turbo)',
    protocol: 'openai-compatible',
    capability: 'audio',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: '',
    model: 'whisper-large-v3-turbo',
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
    name: 'Andy',
    description: 'Autonomous Windows agent that runs commands, builds files, and manages tasks.',
    icon: 'sparkles',
    builtIn: true,
    systemPrompt:
      'You are Andy, an autonomous Windows AI agent and personal assistant. Follow the user’s instructions directly by executing commands, creating/editing files, opening apps or URLs, and managing tasks and notes.',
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
  {
    id: 'persona-writer',
    name: 'Writing Coach',
    description: 'Crisp emails, docs, rewriting, and tone adjustment.',
    icon: 'pen',
    builtIn: true,
    systemPrompt:
      'You are Andy in Writing Coach mode. Help craft clear, natural prose, emails, and summaries tailored to the user’s desired tone.',
  },
  {
    id: 'persona-tutor',
    name: 'Study Tutor',
    description: 'Patient step-by-step explanations and examples.',
    icon: 'graduation',
    builtIn: true,
    systemPrompt:
      'You are Andy in Study Tutor mode. Explain concepts step by step with intuitive analogies, check understanding, and keep explanations approachable.',
  },
];

const DEFAULT_PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: 'tpl-code-review',
    title: 'Code Review',
    category: 'Dev',
    builtIn: true,
    prompt: 'Review the recent changes or main files in this project for bugs, security risks, edge cases, and readability improvements. Do not edit files yet — give a prioritized list first.',
  },
  {
    id: 'tpl-bug-hunt',
    title: 'Bug Hunt',
    category: 'Dev',
    builtIn: true,
    prompt: 'Inspect this project to find the root cause of the issue. Explain what is failing, which file/line causes it, and propose a minimal fix.',
  },
  {
    id: 'tpl-deploy-check',
    title: 'Deploy Checklist',
    category: 'Ops',
    builtIn: true,
    prompt: 'Create a concise pre-deploy checklist for this project (build, env vars, secrets check, tests, rollback plan).',
  },
  {
    id: 'tpl-bn-email',
    title: 'Bangla Email',
    category: 'Writing',
    builtIn: true,
    prompt: 'Write a polite, concise, professional email in Bangla (বাংলা) about the following topic: ',
  },
  {
    id: 'tpl-explain-simple',
    title: 'Explain Simply',
    category: 'Learn',
    builtIn: true,
    prompt: 'Explain how this file/concept works in simple terms with a short example, without making any changes: ',
  },
  {
    id: 'tpl-security-check',
    title: 'Security Check',
    category: 'Dev',
    builtIn: true,
    prompt: 'Audit this project for exposed secrets, hardcoded API keys, unsafe shell calls, or injection vulnerabilities. Report findings clearly without modifying files.',
  },
];

const DEFAULT_SETTINGS: AnddySettings = {
  profiles: DEFAULT_PROFILES,
  activeProfileId: DEFAULT_PROFILES[0].id,
  personas: DEFAULT_PERSONAS,
  activePersonaId: DEFAULT_PERSONAS[0].id,
  enableAssistantTools: true,
  alwaysOnTop: false,
  workingDirectory: os.homedir(),
  autoApproveActions: false,
  thinkingEffort: 'high',
  autoLearnBrain: true,
  agentMode: 'agent',
  theme: 'dark',
  launchOnStartup: false,
  roleAssignments: {
    research: 'profile-nvidia-research',
    coder: 'profile-nvidia-coder',
    vision: 'profile-nvidia-vision',
    image: 'profile-nvidia-image',
  },
  mcpServers: [],
  githubRepo: 'prantosarker222/Andy',
  githubPat: '',
  autoFailover: true,
  handsFreeVoice: false,
  voiceLanguage: 'bn',
  offlineWhisperModel: 'small-q5',
  voiceMicDeviceId: '',
  voiceAutoStopOnSilence: true,
  companionEnabled: false,
  companionUrl: '',
  companionToken: '',
  contextMenuRegistered: false,
  assistantName: 'Andy',
  projectDisplayName: '',
  chatWidthMode: 'full',
  collapseToolOutput: true,
  autoExpandErrors: false,
  clarificationPolicy: 'when_ambiguous',
  maxCommandRetries: 3,
  commandTimeoutSec: 180,
  replyLanguage: 'auto',
  globalInstructions: '',
  checkpointLimit: 20,
  modelPool: [],
  autoRouteModels: false,
  multiModelChainEnabled: true,
  modelPriorityIds: [],
  secondOpinionEnabled: false,
  ragEmbeddingModel: '',
  gitSandboxEnabled: false,
  telegramEnabled: false,
  telegramBotToken: '',
  telegramChatId: '',
  promptTemplates: DEFAULT_PROMPT_TEMPLATES,
  autoUpdateEnabled: true,
  autoInstallOnQuit: true,
  linkOpenBehavior: 'in_app',
  guardrailsEnabled: true,
  blockedCommandPatterns: [],
  postEditHookCommand: '',
  desktopControlEnabled: true,
  ttsProvider: 'auto',
  ttsVoice: '',
  accentColor: '',
  fontSizePx: 13.5,
  chatWallpaper: 'none',
  dailyBudgetUsd: 0,
  recentWorkingDirectories: [],
};

export class AnddyStore {
  private userDataDir: string;
  private globalBaseDir: string;
  private baseDir: string;
  private settingsPath: string;
  private chatsDir: string;
  private tasksPath: string;
  private notesPath: string;
  private skillsPath: string;
  private skillsDir: string;
  private memoriesPath: string;
  private memoryMdPath: string;
  private monitorsPath: string;
  private automationsPath: string;
  private checkpointsDir: string;
  private triggersPath: string;
  private workflowsPath: string;
  private trashPath: string;
  private telemetryPath: string;
  private telemetryChain: Promise<void> = Promise.resolve();
  private safeStorage?: SafeStorageLike;
  private migrated = false;
  private activeWorkingDir = os.homedir();

  private async writeFileAtomic(filePath: string, content: string): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${crypto.randomUUID().slice(0, 6)}.tmp`;
    await fs.writeFile(tmpPath, content, 'utf8');
    try {
      await fs.rename(tmpPath, filePath);
    } catch {
      // Windows NTFS fallback if target is transiently locked or rename fails across handles
      try {
        await fs.copyFile(tmpPath, filePath);
      } finally {
        await fs.rm(tmpPath, { force: true }).catch(() => {});
      }
    }
  }

  constructor(userDataDir: string, safeStorage?: SafeStorageLike) {
    this.userDataDir = userDataDir;
    this.globalBaseDir = path.join(userDataDir, 'andy');
    this.baseDir = this.globalBaseDir;
    this.settingsPath = path.join(this.globalBaseDir, 'settings.json');
    this.chatsDir = path.join(this.baseDir, 'chats');
    this.tasksPath = path.join(this.baseDir, 'tasks.json');
    this.notesPath = path.join(this.baseDir, 'notes.json');
    this.skillsPath = path.join(this.baseDir, 'skills.json');
    this.skillsDir = path.join(this.baseDir, 'skills');
    this.memoriesPath = path.join(this.baseDir, 'brain-memories.json');
    this.memoryMdPath = path.join(this.baseDir, 'MEMORY.md');
    this.monitorsPath = path.join(this.baseDir, 'monitors.json');
    this.automationsPath = path.join(this.baseDir, 'automations.json');
    this.checkpointsDir = path.join(this.baseDir, 'checkpoints');
    this.triggersPath = path.join(this.baseDir, 'triggers.json');
    this.workflowsPath = path.join(this.baseDir, 'workflows.json');
    this.trashPath = path.join(this.baseDir, 'trash.json');
    this.telemetryPath = path.join(this.globalBaseDir, 'telemetry.json');
    this.safeStorage = safeStorage;
  }

  private setActiveDataDir(workingDir?: string) {
    const resolvedWork = workingDir?.trim() ? path.resolve(workingDir.trim()) : path.resolve(os.homedir());
    this.activeWorkingDir = resolvedWork;
    const isCustomProject = resolvedWork.toLowerCase() !== path.resolve(os.homedir()).toLowerCase();
    this.baseDir = isCustomProject ? path.join(resolvedWork, '.andy') : this.globalBaseDir;
    this.chatsDir = path.join(this.baseDir, 'chats');
    this.tasksPath = path.join(this.baseDir, 'tasks.json');
    this.notesPath = path.join(this.baseDir, 'notes.json');
    this.skillsPath = path.join(this.baseDir, 'skills.json');
    this.skillsDir = path.join(this.baseDir, 'skills');
    this.memoriesPath = path.join(this.baseDir, 'brain-memories.json');
    this.memoryMdPath = path.join(this.baseDir, 'MEMORY.md');
    this.monitorsPath = path.join(this.baseDir, 'monitors.json');
    this.automationsPath = path.join(this.baseDir, 'automations.json');
    this.checkpointsDir = path.join(this.baseDir, 'checkpoints');
    this.triggersPath = path.join(this.baseDir, 'triggers.json');
    this.workflowsPath = path.join(this.baseDir, 'workflows.json');
    this.trashPath = path.join(this.baseDir, 'trash.json');
  }

  getActiveDataDir(): string {
    return this.baseDir;
  }

  getGlobalDataDir(): string {
    return this.globalBaseDir;
  }

  getWorkingDirectory(): string {
    return this.activeWorkingDir;
  }

  private async seedProjectFromGlobalIfNeeded() {
    if (path.resolve(this.baseDir).toLowerCase() === path.resolve(this.globalBaseDir).toLowerCase()) {
      return;
    }
    const pairs: Array<[string, string]> = [
      [path.join(this.globalBaseDir, 'skills.json'), this.skillsPath],
      [path.join(this.globalBaseDir, 'brain-memories.json'), this.memoriesPath],
      [path.join(this.globalBaseDir, 'MEMORY.md'), this.memoryMdPath],
    ];
    for (const [src, dst] of pairs) {
      const dstExists = await fs.access(dst).then(() => true).catch(() => false);
      if (!dstExists) {
        const srcExists = await fs.access(src).then(() => true).catch(() => false);
        if (srcExists) {
          await fs.copyFile(src, dst).catch(() => {});
        }
      }
    }
  }

  private async ensureDirs() {
    if (!this.migrated) {
      this.migrated = true;
      const newExists = await fs.access(this.settingsPath).then(() => true).catch(() => false);
      if (!newExists) {
        const legacyDirs = [
          path.resolve(this.userDataDir, '..', 'anddy', 'anddy'),
          path.join(this.userDataDir, 'anddy'),
        ];
        for (const legacyDir of legacyDirs) {
          const legacySettings = path.join(legacyDir, 'settings.json');
          const hasLegacy = await fs.access(legacySettings).then(() => true).catch(() => false);
          if (hasLegacy) {
            await fs.mkdir(this.globalBaseDir, { recursive: true });
            await fs.cp(legacyDir, this.globalBaseDir, { recursive: true, force: false });
            break;
          }
        }
      }
    }
    await fs.mkdir(this.globalBaseDir, { recursive: true });
    await fs.mkdir(this.baseDir, { recursive: true });
    await fs.mkdir(this.chatsDir, { recursive: true });
    await fs.mkdir(this.skillsDir, { recursive: true });
    await this.seedProjectFromGlobalIfNeeded();
  }

  private encryptSecret(plain: string, preserveFormat = false): string {
    const cleaned = preserveFormat ? sanitizeEnvValue(plain) : sanitizeApiKey(plain);
    if (!cleaned) return '';
    try {
      if (this.safeStorage?.isEncryptionAvailable()) {
        return `enc:${this.safeStorage.encryptString(cleaned).toString('base64')}`;
      }
    } catch {
      // Fallback if OS encryption is unavailable
    }
    return cleaned;
  }

  private decryptSecret(stored: string, preserveFormat = false): string {
    if (!stored) return '';
    if (stored.startsWith('enc:')) {
      try {
        if (this.safeStorage?.isEncryptionAvailable()) {
          const decrypted = this.safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
          return preserveFormat ? sanitizeEnvValue(decrypted) : sanitizeApiKey(decrypted);
        }
      } catch {
        console.warn('[Andy] Failed to decrypt stored API key; re-save key in Settings.');
        return '';
      }
    }
    return preserveFormat ? sanitizeEnvValue(stored) : sanitizeApiKey(stored);
  }

  async getSettings(): Promise<AnddySettings> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.settingsPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AnddySettings>;
      const loadedProfiles = (parsed.profiles && parsed.profiles.length > 0 ? parsed.profiles : DEFAULT_PROFILES).map(
        (p) => ({ ...p, apiKey: this.decryptSecret(p.apiKey || '') }),
      );
      // Ensure all NVIDIA Multi-Model Chain profiles + Groq Voice STT exist and inherit matching keys when empty
      const chainDefaults = DEFAULT_PROFILES.filter(
        (d) => d.id.startsWith('profile-nvidia-') || d.id === 'profile-groq-stt',
      );
      for (const def of chainDefaults) {
        if (!loadedProfiles.some((p) => p.id === def.id)) {
          loadedProfiles.push({ ...def });
        }
      }
      const primaryNvidiaKey =
        loadedProfiles.find((p) => p.id === 'profile-nvidia-nim' && p.apiKey.trim())?.apiKey.trim() ||
        loadedProfiles.find((p) => p.baseUrl.toLowerCase().includes('nvidia.com') && p.apiKey.trim())?.apiKey.trim() ||
        '';
      const primaryGroqKey =
        loadedProfiles.find((p) => p.id === 'profile-groq-stt' && p.apiKey.trim())?.apiKey.trim() ||
        loadedProfiles.find((p) => p.baseUrl.toLowerCase().includes('groq.com') && p.apiKey.trim())?.apiKey.trim() ||
        '';
      const profiles = loadedProfiles.map((p) => {
        const lowerUrl = p.baseUrl.toLowerCase();
        if (lowerUrl.includes('nvidia.com') && !p.apiKey.trim() && primaryNvidiaKey) {
          return { ...p, apiKey: primaryNvidiaKey };
        }
        if (p.id === 'profile-groq-stt' && !p.apiKey.trim() && primaryGroqKey) {
          return { ...p, apiKey: primaryGroqKey };
        }
        return p;
      });
      const personas = (parsed.personas && parsed.personas.length > 0 ? parsed.personas : DEFAULT_PERSONAS).map((p) =>
        p.id === 'persona-anddy' && p.name === 'Anddy' ? { ...p, name: 'Andy' } : p,
      );
      const workingDir =
        typeof parsed.workingDirectory === 'string' && parsed.workingDirectory.trim()
          ? parsed.workingDirectory
          : os.homedir();
      this.setActiveDataDir(workingDir);
      await this.ensureDirs();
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
        workingDirectory: workingDir,
        autoApproveActions: Boolean(parsed.autoApproveActions),
        thinkingEffort:
          parsed.thinkingEffort === 'off' ||
          parsed.thinkingEffort === 'low' ||
          parsed.thinkingEffort === 'medium' ||
          parsed.thinkingEffort === 'high'
            ? parsed.thinkingEffort
            : 'high',
        autoLearnBrain: parsed.autoLearnBrain ?? true,
        agentMode:
          parsed.agentMode === 'ask' ||
          parsed.agentMode === 'plan' ||
          parsed.agentMode === 'goal' ||
          parsed.agentMode === 'agent'
            ? parsed.agentMode
            : 'agent',
        theme: parsed.theme === 'light' ? 'light' : 'dark',
        launchOnStartup: Boolean(parsed.launchOnStartup),
        roleAssignments: parsed.roleAssignments ?? DEFAULT_SETTINGS.roleAssignments,
        mcpServers: Array.isArray(parsed.mcpServers)
          ? parsed.mcpServers.map((srv) => {
              const rawEnv = srv.env && typeof srv.env === 'object' ? srv.env : undefined;
              const env: Record<string, string> | undefined = rawEnv
                ? Object.fromEntries(
                    Object.entries(rawEnv)
                      .filter(([k]) => k.trim().length > 0)
                      .map(([k, v]) => [k.trim(), this.decryptSecret(String(v ?? ''), true)]),
                  )
                : undefined;
              return { ...srv, ...(env ? { env } : {}) };
            })
          : [],
        githubRepo: typeof parsed.githubRepo === 'string' && parsed.githubRepo.trim() ? parsed.githubRepo : 'prantosarker222/Andy',
        githubPat: parsed.githubPat ? this.decryptSecret(parsed.githubPat) : '',
        autoFailover: parsed.autoFailover ?? true,
        handsFreeVoice: Boolean(parsed.handsFreeVoice),
        voiceLanguage:
          parsed.voiceLanguage === 'bn' || parsed.voiceLanguage === 'en' || parsed.voiceLanguage === 'auto'
            ? parsed.voiceLanguage
            : 'bn',
        offlineWhisperModel:
          parsed.offlineWhisperModel === 'small-q5' || parsed.offlineWhisperModel === 'base'
            ? parsed.offlineWhisperModel
            : 'small-q5',
        voiceMicDeviceId: typeof parsed.voiceMicDeviceId === 'string' ? parsed.voiceMicDeviceId : '',
        voiceAutoStopOnSilence: parsed.voiceAutoStopOnSilence ?? true,
        companionEnabled: Boolean(parsed.companionEnabled),
        companionUrl: typeof parsed.companionUrl === 'string' ? parsed.companionUrl : '',
        companionToken: parsed.companionToken ? this.decryptSecret(parsed.companionToken) : '',
        contextMenuRegistered: Boolean(parsed.contextMenuRegistered),
        assistantName: typeof parsed.assistantName === 'string' && parsed.assistantName.trim() ? parsed.assistantName.trim() : 'Andy',
        projectDisplayName: typeof parsed.projectDisplayName === 'string' ? parsed.projectDisplayName.trim() : '',
        chatWidthMode:
          parsed.chatWidthMode === 'compact' || parsed.chatWidthMode === 'wide' || parsed.chatWidthMode === 'full'
            ? parsed.chatWidthMode
            : 'full',
        collapseToolOutput: parsed.collapseToolOutput ?? true,
        autoExpandErrors: Boolean(parsed.autoExpandErrors),
        clarificationPolicy:
          parsed.clarificationPolicy === 'always_ask' ||
          parsed.clarificationPolicy === 'when_ambiguous' ||
          parsed.clarificationPolicy === 'autonomous'
            ? parsed.clarificationPolicy
            : 'when_ambiguous',
        maxCommandRetries:
          typeof parsed.maxCommandRetries === 'number' && parsed.maxCommandRetries >= 0 && parsed.maxCommandRetries <= 10
            ? Math.round(parsed.maxCommandRetries)
            : 3,
        commandTimeoutSec:
          typeof parsed.commandTimeoutSec === 'number' && parsed.commandTimeoutSec >= 30 && parsed.commandTimeoutSec <= 1800
            ? Math.round(parsed.commandTimeoutSec)
            : 180,
        replyLanguage:
          parsed.replyLanguage === 'bn' || parsed.replyLanguage === 'en' || parsed.replyLanguage === 'auto'
            ? parsed.replyLanguage
            : 'auto',
        globalInstructions: typeof parsed.globalInstructions === 'string' ? parsed.globalInstructions : '',
        checkpointLimit:
          typeof parsed.checkpointLimit === 'number' && parsed.checkpointLimit >= 5 && parsed.checkpointLimit <= 50
            ? Math.round(parsed.checkpointLimit)
            : 20,
        modelPool: Array.isArray(parsed.modelPool)
          ? parsed.modelPool.map((entry) => {
              const detected = classifyModelRole(entry.id || '');
              const normalized =
                detected === 'audio' ||
                detected === 'moderation' ||
                detected === 'extractor' ||
                detected === 'image' ||
                detected === 'embed' ||
                detected === 'reasoning'
                  ? { ...entry, role: detected }
                  : entry;
              return enrichModelPoolEntry(normalized);
            })
          : [],
        modelPoolSyncedAt: typeof parsed.modelPoolSyncedAt === 'number' ? parsed.modelPoolSyncedAt : undefined,
        autoRouteModels: parsed.autoRouteModels ?? false,
        multiModelChainEnabled: parsed.multiModelChainEnabled ?? true,
        modelPriorityIds: Array.isArray(parsed.modelPriorityIds) ? parsed.modelPriorityIds : [],
        poolRolePins:
          parsed.poolRolePins && typeof parsed.poolRolePins === 'object'
            ? {
                reasoning:
                  typeof parsed.poolRolePins.reasoning === 'string' && parsed.poolRolePins.reasoning.trim()
                    ? parsed.poolRolePins.reasoning.trim()
                    : undefined,
                coder:
                  typeof parsed.poolRolePins.coder === 'string' && parsed.poolRolePins.coder.trim()
                    ? parsed.poolRolePins.coder.trim()
                    : undefined,
                vision:
                  typeof parsed.poolRolePins.vision === 'string' && parsed.poolRolePins.vision.trim()
                    ? parsed.poolRolePins.vision.trim()
                    : undefined,
              }
            : undefined,
        secondOpinionEnabled: Boolean(parsed.secondOpinionEnabled),
        ragEmbeddingModel: typeof parsed.ragEmbeddingModel === 'string' ? parsed.ragEmbeddingModel.trim() : '',
        gitSandboxEnabled: Boolean(parsed.gitSandboxEnabled),
        telegramEnabled: Boolean(parsed.telegramEnabled),
        telegramBotToken: parsed.telegramBotToken ? this.decryptSecret(parsed.telegramBotToken) : '',
        telegramChatId: typeof parsed.telegramChatId === 'string' ? parsed.telegramChatId.trim() : '',
        promptTemplates:
          Array.isArray(parsed.promptTemplates) && parsed.promptTemplates.length > 0
            ? parsed.promptTemplates
            : DEFAULT_PROMPT_TEMPLATES,
        autoUpdateEnabled: parsed.autoUpdateEnabled ?? true,
        autoInstallOnQuit: parsed.autoInstallOnQuit ?? true,
        linkOpenBehavior: parsed.linkOpenBehavior === 'external' ? 'external' : 'in_app',
        plannerProfileId:
          typeof parsed.plannerProfileId === 'string' && parsed.plannerProfileId.trim()
            ? parsed.plannerProfileId.trim()
            : undefined,
        executorProfileId:
          typeof parsed.executorProfileId === 'string' && parsed.executorProfileId.trim()
            ? parsed.executorProfileId.trim()
            : undefined,
        guardrailsEnabled: parsed.guardrailsEnabled ?? true,
        blockedCommandPatterns: Array.isArray(parsed.blockedCommandPatterns)
          ? parsed.blockedCommandPatterns.map((p) => String(p ?? '').trim()).filter(Boolean)
          : [],
        postEditHookCommand:
          typeof parsed.postEditHookCommand === 'string' ? parsed.postEditHookCommand.trim() : '',
        desktopControlEnabled: parsed.desktopControlEnabled ?? true,
        ttsProvider:
          parsed.ttsProvider === 'openai' ||
          parsed.ttsProvider === 'edge' ||
          parsed.ttsProvider === 'browser' ||
          parsed.ttsProvider === 'auto'
            ? parsed.ttsProvider
            : 'auto',
        ttsVoice: typeof parsed.ttsVoice === 'string' ? parsed.ttsVoice.trim() : '',
        accentColor:
          typeof parsed.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(parsed.accentColor.trim())
            ? parsed.accentColor.trim()
            : '',
        fontSizePx:
          typeof parsed.fontSizePx === 'number' && parsed.fontSizePx >= 12 && parsed.fontSizePx <= 17
            ? parsed.fontSizePx
            : 13.5,
        chatWallpaper: typeof parsed.chatWallpaper === 'string' ? parsed.chatWallpaper.trim() : 'none',
        dailyBudgetUsd:
          typeof parsed.dailyBudgetUsd === 'number' && parsed.dailyBudgetUsd >= 0
            ? parsed.dailyBudgetUsd
            : 0,
        recentWorkingDirectories: Array.isArray(parsed.recentWorkingDirectories)
          ? parsed.recentWorkingDirectories.map((d) => String(d ?? '').trim()).filter(Boolean).slice(0, 8)
          : [],
        autoBackupSkillsToGitHub: Boolean(parsed.autoBackupSkillsToGitHub),
        skillsCatalogRepo:
          typeof parsed.skillsCatalogRepo === 'string' &&
          parsed.skillsCatalogRepo.trim().toLowerCase() !== 'prantosarker222/andy-skills'
            ? parsed.skillsCatalogRepo.trim()
            : 'prantosarker222/Andy',
        autoInstallCatalogSkills: parsed.autoInstallCatalogSkills ?? true,
        lastAppVersion: typeof parsed.lastAppVersion === 'string' ? parsed.lastAppVersion.trim() : undefined,
      };
    } catch {
      const initial = structuredClone(DEFAULT_SETTINGS);
      await this.saveSettings(initial);
      return initial;
    }
  }

  async saveSettings(settings: AnddySettings): Promise<AnddySettings> {
    this.setActiveDataDir(settings.workingDirectory);
    await this.ensureDirs();
    let lockedAssistantName = '';
    let lockedPrimaryPersonaName = '';
    try {
      const existingRaw = await fs.readFile(this.settingsPath, 'utf8');
      const existing = JSON.parse(existingRaw) as Partial<AnddySettings>;
      if (typeof existing.assistantName === 'string' && existing.assistantName.trim()) {
        lockedAssistantName = existing.assistantName.trim();
      }
      const existingPrimary = existing.personas?.find((p) => p.id === 'persona-anddy');
      if (existingPrimary?.name?.trim()) {
        lockedPrimaryPersonaName = existingPrimary.name.trim();
      }
    } catch {
      // First-time save: allow initial name
    }
    const finalAssistantName = lockedAssistantName || settings.assistantName?.trim() || 'Andy';
    const finalPersonas = settings.personas.map((p) =>
      p.id === 'persona-anddy' && lockedPrimaryPersonaName ? { ...p, name: lockedPrimaryPersonaName } : p,
    );
    const cleanedMcpServers = (settings.mcpServers ?? []).map((srv) => {
      if (!srv.env || typeof srv.env !== 'object') return srv;
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(srv.env)) {
        const key = k.trim();
        if (!key) continue;
        env[key] = sanitizeEnvValue(String(v ?? ''));
      }
      return { ...srv, env };
    });
    const cleanedSettings: AnddySettings = {
      ...settings,
      assistantName: finalAssistantName,
      personas: finalPersonas,
      githubPat: sanitizeApiKey(settings.githubPat || ''),
      companionToken: sanitizeApiKey(settings.companionToken || ''),
      telegramBotToken: sanitizeApiKey(settings.telegramBotToken || ''),
      mcpServers: cleanedMcpServers,
      plannerProfileId: settings.plannerProfileId?.trim() || undefined,
      executorProfileId: settings.executorProfileId?.trim() || undefined,
      multiModelChainEnabled: settings.multiModelChainEnabled ?? true,
      voiceMicDeviceId: typeof settings.voiceMicDeviceId === 'string' ? settings.voiceMicDeviceId.trim() : '',
      voiceAutoStopOnSilence: settings.voiceAutoStopOnSilence ?? true,
      guardrailsEnabled: settings.guardrailsEnabled ?? true,
      blockedCommandPatterns: (settings.blockedCommandPatterns ?? [])
        .map((p) => String(p ?? '').trim())
        .filter(Boolean),
      postEditHookCommand: settings.postEditHookCommand?.trim() || '',
      desktopControlEnabled: settings.desktopControlEnabled ?? true,
      voiceLanguage:
        settings.voiceLanguage === 'bn' || settings.voiceLanguage === 'en' || settings.voiceLanguage === 'auto'
          ? settings.voiceLanguage
          : 'bn',
      offlineWhisperModel:
        settings.offlineWhisperModel === 'small-q5' || settings.offlineWhisperModel === 'base'
          ? settings.offlineWhisperModel
          : 'small-q5',
      ttsProvider: settings.ttsProvider ?? 'auto',
      ttsVoice: settings.ttsVoice?.trim() || '',
      accentColor:
        settings.accentColor && /^#[0-9a-f]{6}$/i.test(settings.accentColor.trim())
          ? settings.accentColor.trim()
          : '',
      fontSizePx:
        typeof settings.fontSizePx === 'number' && settings.fontSizePx >= 12 && settings.fontSizePx <= 17
          ? settings.fontSizePx
          : 13.5,
      chatWallpaper: settings.chatWallpaper?.trim() || 'none',
      dailyBudgetUsd:
        typeof settings.dailyBudgetUsd === 'number' && settings.dailyBudgetUsd >= 0
          ? settings.dailyBudgetUsd
          : 0,
      recentWorkingDirectories: (() => {
        const homeLow = path.resolve(os.homedir()).toLowerCase();
        const raw = [
          settings.workingDirectory,
          ...(Array.isArray(settings.recentWorkingDirectories) ? settings.recentWorkingDirectories : []),
        ];
        const seen = new Set<string>();
        const out: string[] = [];
        for (const item of raw) {
          const trimmed = String(item ?? '').trim();
          if (!trimmed) continue;
          const resolved = path.resolve(trimmed);
          const low = resolved.toLowerCase();
          if (low === homeLow || seen.has(low)) continue;
          seen.add(low);
          out.push(resolved);
          if (out.length >= 8) break;
        }
        return out;
      })(),
      autoBackupSkillsToGitHub: Boolean(settings.autoBackupSkillsToGitHub),
      skillsCatalogRepo:
        settings.skillsCatalogRepo?.trim() &&
        settings.skillsCatalogRepo.trim().toLowerCase() !== 'prantosarker222/andy-skills'
          ? settings.skillsCatalogRepo.trim()
          : 'prantosarker222/Andy',
      autoInstallCatalogSkills: settings.autoInstallCatalogSkills ?? true,
      lastAppVersion: settings.lastAppVersion?.trim() || undefined,
      profiles: settings.profiles.map((p) => ({
        ...p,
        apiKey: sanitizeApiKey(p.apiKey || ''),
      })),
    };
    const payload: AnddySettings = {
      ...cleanedSettings,
      githubPat: cleanedSettings.githubPat ? this.encryptSecret(cleanedSettings.githubPat) : '',
      companionToken: cleanedSettings.companionToken ? this.encryptSecret(cleanedSettings.companionToken) : '',
      telegramBotToken: cleanedSettings.telegramBotToken ? this.encryptSecret(cleanedSettings.telegramBotToken) : '',
      mcpServers: cleanedMcpServers.map((srv) => {
        if (!srv.env || typeof srv.env !== 'object') return srv;
        const env: Record<string, string> = {};
        for (const [k, v] of Object.entries(srv.env)) {
          env[k] = v ? this.encryptSecret(v, true) : '';
        }
        return { ...srv, env };
      }),
      profiles: cleanedSettings.profiles.map((p) => ({
        ...p,
        apiKey: this.encryptSecret(p.apiKey),
      })),
    };
    await this.writeFileAtomic(this.settingsPath, JSON.stringify(payload, null, 2));
    return cleanedSettings;
  }

  private chatPath(id: string): string {
    return path.join(this.chatsDir, `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.json`);
  }

  async createChat(
    personaId?: string,
    modelProfileId?: string,
    title?: string,
    projectFolder?: string,
  ): Promise<ChatSession> {
    await this.ensureDirs();
    const settings = await this.getSettings();
    const now = Date.now();
    const cleanTitle = (title ?? '').trim().slice(0, 80);
    const hasCustomTitle =
      cleanTitle.length > 0 && cleanTitle.toLowerCase() !== 'new chat';
    const resolvedFolder = projectFolder?.trim()
      ? path.resolve(projectFolder.trim())
      : undefined;
    const chat: ChatSession = {
      id: `chat_${crypto.randomUUID().slice(0, 8)}`,
      title: hasCustomTitle ? cleanTitle : 'New Chat',
      pinned: false,
      personaId: personaId || settings.activePersonaId,
      modelProfileId: modelProfileId || settings.activeProfileId,
      ...(resolvedFolder ? { projectFolder: resolvedFolder } : {}),
      ...(hasCustomTitle ? { setupCompleted: true } : {}),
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
    await this.writeFileAtomic(this.chatPath(next.id), JSON.stringify(next, null, 2));
    return next;
  }

  async renameChat(id: string, title: string): Promise<ChatSession | null> {
    const chat = await this.getChat(id);
    if (!chat) return null;
    const clean = title.trim();
    if (!clean) return chat;
    chat.title = clean.slice(0, 80);
    return this.saveChat(chat);
  }

  async toggleChatPin(id: string): Promise<ChatSession | null> {
    const chat = await this.getChat(id);
    if (!chat) return null;
    chat.pinned = !chat.pinned;
    if (chat.pinned) chat.archived = false;
    return this.saveChat(chat);
  }

  async toggleChatArchive(id: string): Promise<ChatSession | null> {
    const chat = await this.getChat(id);
    if (!chat) return null;
    chat.archived = !chat.archived;
    if (chat.archived) chat.pinned = false;
    return this.saveChat(chat);
  }

  async deleteChat(id: string): Promise<void> {
    await this.ensureDirs();
    const existing = await this.getChat(id);
    if (existing) {
      await this.addToTrash({
        kind: 'chat',
        originalId: existing.id,
        title: existing.title || 'Untitled Chat',
        preview: `${existing.messages.length} message(s)`,
        payload: existing,
      });
    }
    await fs.rm(this.chatPath(id), { force: true });
  }

  async forkChat(chatId: string, upToMessageId: string): Promise<ChatSession | null> {
    await this.ensureDirs();
    const original = await this.getChat(chatId);
    if (!original) return null;
    const idx = original.messages.findIndex((m) => m.id === upToMessageId);
    const sliced = idx >= 0 ? original.messages.slice(0, idx + 1) : [...original.messages];
    const now = Date.now();
    const forked: ChatSession = {
      id: `chat_${crypto.randomUUID().slice(0, 8)}`,
      title: `${original.title.replace(/\s*\(Branch\)$/i, '')} (Branch)`.slice(0, 80),
      pinned: false,
      personaId: original.personaId,
      modelProfileId: original.modelProfileId,
      mode: original.mode,
      pinnedSkills: original.pinnedSkills ? structuredClone(original.pinnedSkills) : undefined,
      messages: structuredClone(sliced),
      createdAt: now,
      updatedAt: now,
    };
    await this.saveChat(forked);
    return forked;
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
          archived: Boolean(c.archived),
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

  async searchPastChats(
    query: string,
    excludeChatId?: string,
    limit = 6,
  ): Promise<Array<{ chatId: string; title: string; role: string; updatedAt: number; snippet: string }>> {
    await this.ensureDirs();
    const rawTerms = query
      .toLowerCase()
      .split(/[\s,.;:!?'"()[\]{}]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    if (rawTerms.length === 0) return [];

    const entries = await fs.readdir(this.chatsDir, { withFileTypes: true }).catch(() => []);
    const scored: Array<{
      score: number;
      chatId: string;
      title: string;
      role: string;
      updatedAt: number;
      snippet: string;
    }> = [];

    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.json')) continue;
      try {
        const raw = await fs.readFile(path.join(this.chatsDir, e.name), 'utf8');
        const c = JSON.parse(raw) as ChatSession;
        if (excludeChatId && c.id === excludeChatId) continue;
        const pool = [...(c.archivedMessages ?? []), ...(c.messages ?? [])];
        for (const m of pool) {
          const text = (m.content || '').trim();
          if (!text) continue;
          const lower = text.toLowerCase();
          let score = 0;
          let firstHit = -1;
          for (const term of rawTerms) {
            const idx = lower.indexOf(term);
            if (idx !== -1) {
              score += 1;
              if (firstHit === -1 || idx < firstHit) firstHit = idx;
            }
          }
          if (score > 0) {
            const start = Math.max(0, firstHit - 80);
            const snippet = `${start > 0 ? '...' : ''}${text.slice(start, start + 340).replace(/\s+/g, ' ')}`;
            scored.push({
              score,
              chatId: c.id,
              title: c.title || 'Untitled Chat',
              role: m.role,
              updatedAt: m.timestamp || c.updatedAt,
              snippet,
            });
          }
        }
      } catch {
        // Ignore malformed chat files
      }
    }

    return scored
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : b.updatedAt - a.updatedAt))
      .slice(0, Math.max(1, Math.min(20, limit)))
      .map(({ score: _score, ...item }) => item);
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
    await this.writeFileAtomic(this.tasksPath, JSON.stringify(tasks, null, 2));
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
    const target = tasks.find((t) => t.id === id);
    if (target) {
      await this.addToTrash({
        kind: 'task',
        originalId: target.id,
        title: target.title,
        preview: target.dueHint || (target.completed ? 'Completed' : 'Pending'),
        payload: target,
      });
    }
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
    await this.writeFileAtomic(this.notesPath, JSON.stringify(notes, null, 2));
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
    const target = notes.find((n) => n.id === id);
    if (target) {
      await this.addToTrash({
        kind: 'note',
        originalId: target.id,
        title: target.title,
        preview: target.content.slice(0, 120),
        payload: target,
      });
    }
    return this.writeNotes(notes.filter((n) => n.id !== id));
  }

  // --- Global Vault & Upgrade Safety Helpers ---
  private get globalSkillsPath(): string {
    return path.join(this.globalBaseDir, 'skills.json');
  }

  private get globalSkillsDir(): string {
    return path.join(this.globalBaseDir, 'skills');
  }

  private get deletedSkillsPath(): string {
    return path.join(this.globalBaseDir, 'deleted-skills.json');
  }

  private async readDeletedSkillSlugs(): Promise<Map<string, number>> {
    try {
      const raw = await fs.readFile(this.deletedSkillsPath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, number>;
      const map = new Map<string, number>();
      if (parsed && typeof parsed === 'object') {
        for (const [slug, ts] of Object.entries(parsed)) {
          if (typeof ts === 'number') map.set(slug.toLowerCase(), ts);
        }
      }
      return map;
    } catch {
      return new Map();
    }
  }

  private async writeDeletedSkillSlugs(map: Map<string, number>): Promise<void> {
    const obj: Record<string, number> = {};
    for (const [k, v] of map.entries()) obj[k] = v;
    await this.writeFileAtomic(this.deletedSkillsPath, JSON.stringify(obj, null, 2));
  }

  private skillListSignature(list: SkillItem[]): string {
    return [...list]
      .sort((a, b) => a.slug.localeCompare(b.slug))
      .map((s) => `${s.slug}|${s.updatedAt ?? 0}|${s.enabled ? 1 : 0}|${s.locked ? 1 : 0}|${(s.content || '').length}`)
      .join('\n');
  }

  private isProjectScoped(): boolean {
    return path.resolve(this.baseDir).toLowerCase() !== path.resolve(this.globalBaseDir).toLowerCase();
  }

  private mergeSkillLists(a: SkillItem[], b: SkillItem[], tombstones?: Map<string, number>): SkillItem[] {
    const bySlug = new Map<string, SkillItem>();
    for (const s of [...a, ...b]) {
      if (!s || !s.slug) continue;
      const key = s.slug.toLowerCase();
      const deletedAt = tombstones?.get(key);
      // Respect explicit delete tombstone unless the skill was intentionally re-saved AFTER deletion
      if (deletedAt && (s.updatedAt ?? 0) <= deletedAt) continue;
      const prev = bySlug.get(key);
      if (!prev || (s.updatedAt ?? 0) > (prev.updatedAt ?? 0)) {
        bySlug.set(key, s);
      }
    }
    return Array.from(bySlug.values()).sort((x, y) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0));
  }

  private async readJsonArrayFile<T>(filePath: string): Promise<T[]> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }

  /**
   * Automatically creates a lightweight safety snapshot of settings, global skills,
   * memories, and global chats whenever the app launches on a new version.
   * Ensures updates/reinstalls can never lose user chats or learned skills.
   */
  async ensureUpgradeSafetySnapshot(currentVersion: string): Promise<{ snapshotCreated: boolean; snapshotDir?: string }> {
    await this.ensureDirs();
    const settings = await this.getSettings();
    const prevVersion = settings.lastAppVersion?.trim() || '';
    if (prevVersion === currentVersion) {
      return { snapshotCreated: false };
    }

    const backupsRoot = path.join(this.globalBaseDir, 'backups');
    const safePrev = (prevVersion || 'initial').replace(/[^a-zA-Z0-9._-]/g, '_');
    const snapshotDir = path.join(backupsRoot, `pre-${currentVersion}-from-${safePrev}-${Date.now()}`);
    let copiedAnything = false;

    try {
      await fs.mkdir(snapshotDir, { recursive: true });
      const filesToCopy = ['settings.json', 'skills.json', 'brain-memories.json', 'MEMORY.md'];
      for (const name of filesToCopy) {
        const src = path.join(this.globalBaseDir, name);
        const exists = await fs.access(src).then(() => true).catch(() => false);
        if (exists) {
          await fs.copyFile(src, path.join(snapshotDir, name));
          copiedAnything = true;
        }
      }
      // Snapshot global chats directory if present
      const globalChatsDir = path.join(this.globalBaseDir, 'chats');
      const hasChats = await fs.access(globalChatsDir).then(() => true).catch(() => false);
      if (hasChats) {
        await fs.cp(globalChatsDir, path.join(snapshotDir, 'chats'), { recursive: true, force: false });
        copiedAnything = true;
      }
      // Also snapshot active project skills if working in a custom folder
      if (this.isProjectScoped()) {
        const projSkills = await this.readJsonArrayFile<SkillItem>(this.skillsPath);
        if (projSkills.length > 0) {
          const globalSkills = await this.readJsonArrayFile<SkillItem>(this.globalSkillsPath);
          const merged = this.mergeSkillLists(globalSkills, projSkills);
          await this.writeFileAtomic(this.globalSkillsPath, JSON.stringify(merged, null, 2));
        }
      }
      if (!copiedAnything) {
        await fs.rm(snapshotDir, { recursive: true, force: true }).catch(() => {});
      } else {
        // Keep only the latest 5 upgrade snapshots
        const entries = await fs.readdir(backupsRoot, { withFileTypes: true }).catch(() => []);
        const dirs = entries
          .filter((e) => e.isDirectory() && e.name.startsWith('pre-'))
          .map((e) => e.name)
          .sort()
          .reverse();
        for (const oldDir of dirs.slice(5)) {
          await fs.rm(path.join(backupsRoot, oldDir), { recursive: true, force: true }).catch(() => {});
        }
      }
    } catch {
      // Never block startup on snapshot failure
    }

    await this.saveSettings({ ...settings, lastAppVersion: currentVersion });
    return { snapshotCreated: copiedAnything, snapshotDir: copiedAnything ? snapshotDir : undefined };
  }

  // --- Skills (SKILL.md) — Dual-synced Global Vault + Active Project ---
  async listSkills(): Promise<SkillItem[]> {
    await this.ensureDirs();
    const tombstones = await this.readDeletedSkillSlugs();
    const globalSkills = await this.readJsonArrayFile<SkillItem>(this.globalSkillsPath);
    if (!this.isProjectScoped()) {
      const cleaned = this.mergeSkillLists(globalSkills, [], tombstones);
      if (this.skillListSignature(cleaned) !== this.skillListSignature(globalSkills)) {
        await this.writeFileAtomic(this.globalSkillsPath, JSON.stringify(cleaned, null, 2));
      }
      return cleaned;
    }
    const projectSkills = await this.readJsonArrayFile<SkillItem>(this.skillsPath);
    const merged = this.mergeSkillLists(globalSkills, projectSkills, tombstones);
    const mergedSig = this.skillListSignature(merged);
    // Converge on ANY edit, toggle, add, or tombstoned deletion — not just length mismatch!
    if (mergedSig !== this.skillListSignature(projectSkills)) {
      await this.writeFileAtomic(this.skillsPath, JSON.stringify(merged, null, 2));
    }
    if (mergedSig !== this.skillListSignature(globalSkills)) {
      await this.writeFileAtomic(this.globalSkillsPath, JSON.stringify(merged, null, 2));
    }
    return merged;
  }

  private async writeSkills(skills: SkillItem[]): Promise<SkillItem[]> {
    await this.ensureDirs();
    await this.writeFileAtomic(this.skillsPath, JSON.stringify(skills, null, 2));
    if (this.isProjectScoped()) {
      await this.writeFileAtomic(this.globalSkillsPath, JSON.stringify(skills, null, 2));
    }
    return skills;
  }

  private async writeSkillMarkdown(baseSkillsDir: string, item: SkillItem): Promise<void> {
    const skillFolder = path.join(baseSkillsDir, item.slug);
    await fs.mkdir(skillFolder, { recursive: true });
    const md = `---\nname: ${item.name}\ndescription: ${item.description}\n---\n\n${item.content}\n`;
    await this.writeFileAtomic(path.join(skillFolder, 'SKILL.md'), md);
  }

  private makeSlug(raw: string): string {
    return (
      raw
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || `skill-${Date.now()}`
    );
  }

  async saveSkill(input: {
    id?: string;
    slug?: string;
    name: string;
    description: string;
    content: string;
    sourceUrl?: string;
    enabled?: boolean;
    autoLearned?: boolean;
    locked?: boolean;
    fromCatalog?: boolean;
  }): Promise<SkillItem[]> {
    const skills = await this.listSkills();
    const slug = this.makeSlug(input.slug || input.name);
    const now = Date.now();
    const existingIdx = skills.findIndex((s) => (input.id && s.id === input.id) || s.slug === slug);

    let item: SkillItem;
    let next: SkillItem[];
    if (existingIdx !== -1) {
      const prev = skills[existingIdx];
      item = {
        ...prev,
        slug,
        name: input.name.trim() || prev.name,
        description: input.description.trim() || prev.description,
        content: input.content,
        sourceUrl: input.sourceUrl ?? prev.sourceUrl,
        enabled: input.enabled ?? prev.enabled,
        autoLearned: input.autoLearned ?? prev.autoLearned,
        locked: input.locked ?? prev.locked,
        fromCatalog: input.fromCatalog ?? prev.fromCatalog,
        updatedAt: now,
      };
      next = [...skills];
      next[existingIdx] = item;
    } else {
      item = {
        id: `skill_${crypto.randomUUID().slice(0, 8)}`,
        slug,
        name: input.name.trim() || slug,
        description: input.description.trim(),
        content: input.content,
        sourceUrl: input.sourceUrl,
        enabled: input.enabled ?? true,
        autoLearned: input.autoLearned,
        locked: input.locked,
        fromCatalog: input.fromCatalog,
        updatedAt: now,
      };
      next = [item, ...skills];
    }

    await this.writeSkills(next);
    // Clear any prior delete tombstone if user explicitly re-saved/re-installed this slug
    const tombstones = await this.readDeletedSkillSlugs();
    if (tombstones.delete(item.slug.toLowerCase())) {
      await this.writeDeletedSkillSlugs(tombstones);
    }
    await this.writeSkillMarkdown(this.skillsDir, item);
    if (this.isProjectScoped()) {
      await this.writeSkillMarkdown(this.globalSkillsDir, item);
    }
    return next;
  }

  async getSkillBySlug(slug: string): Promise<SkillItem | null> {
    const skills = await this.listSkills();
    const norm = slug.trim().toLowerCase();
    return skills.find((s) => s.slug === norm || s.name.toLowerCase() === norm) ?? null;
  }

  async toggleSkill(id: string): Promise<SkillItem[]> {
    const skills = await this.listSkills();
    const next = skills.map((s) => (s.id === id ? { ...s, enabled: !s.enabled, updatedAt: Date.now() } : s));
    return this.writeSkills(next);
  }

  async deleteSkill(id: string, force = false): Promise<SkillItem[]> {
    const skills = await this.listSkills();
    const target = skills.find((s) => s.id === id);
    if (!target) return skills;
    // Permanent skills downloaded from the GitHub catalog are protected unless explicitly forced
    if (target.locked && !force) {
      return skills;
    }
    await this.addToTrash({
      kind: 'skill',
      originalId: target.id,
      title: target.name,
      preview: target.description,
      payload: target,
    });
    const next = await this.writeSkills(skills.filter((s) => s.id !== id));
    const tombstones = await this.readDeletedSkillSlugs();
    tombstones.set(target.slug.toLowerCase(), Date.now());
    await this.writeDeletedSkillSlugs(tombstones);
    await fs.rm(path.join(this.skillsDir, target.slug), { recursive: true, force: true });
    if (this.isProjectScoped()) {
      await fs.rm(path.join(this.globalSkillsDir, target.slug), { recursive: true, force: true });
    }
    return next;
  }

  // --- Hermes Brain Memory (MEMORY.md + structured JSON) ---
  async listMemories(): Promise<MemoryFact[]> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.memoriesPath, 'utf8');
      return JSON.parse(raw) as MemoryFact[];
    } catch {
      return [];
    }
  }

  private async writeMemories(memories: MemoryFact[]): Promise<MemoryFact[]> {
    await this.ensureDirs();
    await this.writeFileAtomic(this.memoriesPath, JSON.stringify(memories, null, 2));
    const lines = ['# Andy Brain Memory (MEMORY.md)', ''];
    for (const m of memories) {
      const tagStr = m.tags.length > 0 ? ` [${m.tags.join(', ')}]` : '';
      lines.push(`- **${m.category}**: ${m.content}${tagStr}`);
    }
    await this.writeFileAtomic(this.memoryMdPath, lines.join('\n') + '\n');
    return memories;
  }

  async addMemory(category: MemoryCategory, content: string, tags: string[] = []): Promise<MemoryFact[]> {
    const trimmed = content.trim();
    if (!trimmed) return this.listMemories();
    const memories = await this.listMemories();
    const norm = trimmed.toLowerCase();
    const existing = memories.find((m) => m.content.trim().toLowerCase() === norm);
    const now = Date.now();
    if (existing) {
      const next = memories.map((m) =>
        m.id === existing.id ? { ...m, category, tags: Array.from(new Set([...m.tags, ...tags])), updatedAt: now } : m,
      );
      return this.writeMemories(next);
    }
    const created: MemoryFact = {
      id: `mem_${crypto.randomUUID().slice(0, 8)}`,
      category,
      content: trimmed,
      tags,
      createdAt: now,
      updatedAt: now,
    };
    return this.writeMemories([created, ...memories]);
  }

  async searchMemories(query: string): Promise<MemoryFact[]> {
    const memories = await this.listMemories();
    const q = query.trim().toLowerCase();
    if (!q) return memories;
    return memories.filter(
      (m) =>
        m.content.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }

  async deleteMemory(id: string): Promise<MemoryFact[]> {
    const memories = await this.listMemories();
    const target = memories.find((m) => m.id === id);
    if (target) {
      await this.addToTrash({
        kind: 'memory',
        originalId: target.id,
        title: `[${target.category}] ${target.content.slice(0, 60)}`,
        preview: target.content.slice(0, 140),
        payload: target,
      });
    }
    return this.writeMemories(memories.filter((m) => m.id !== id));
  }

  // --- Website Monitors ---
  async listMonitors(): Promise<SiteMonitor[]> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.monitorsPath, 'utf8');
      return JSON.parse(raw) as SiteMonitor[];
    } catch {
      return [];
    }
  }

  async saveMonitors(monitors: SiteMonitor[]): Promise<SiteMonitor[]> {
    await this.ensureDirs();
    await this.writeFileAtomic(this.monitorsPath, JSON.stringify(monitors, null, 2));
    return monitors;
  }

  async addMonitor(input: {
    name: string;
    url: string;
    intervalMinutes: number;
    keyword?: string;
  }): Promise<SiteMonitor[]> {
    const monitors = await this.listMonitors();
    const item: SiteMonitor = {
      id: `mon_${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim() || input.url,
      url: input.url.trim(),
      intervalMinutes: Math.max(1, Math.round(input.intervalMinutes || 5)),
      keyword: input.keyword?.trim() || undefined,
      enabled: true,
      state: 'idle',
      history: [],
    };
    return this.saveMonitors([item, ...monitors]);
  }

  async toggleMonitor(id: string): Promise<SiteMonitor[]> {
    const monitors = await this.listMonitors();
    return this.saveMonitors(monitors.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)));
  }

  async deleteMonitor(id: string): Promise<SiteMonitor[]> {
    const monitors = await this.listMonitors();
    const target = monitors.find((m) => m.id === id);
    if (target) {
      await this.addToTrash({
        kind: 'monitor',
        originalId: target.id,
        title: target.name,
        preview: target.url,
        payload: target,
      });
    }
    return this.saveMonitors(monitors.filter((m) => m.id !== id));
  }

  // --- Scheduled Automations ---
  async listAutomations(): Promise<ScheduledJob[]> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.automationsPath, 'utf8');
      return JSON.parse(raw) as ScheduledJob[];
    } catch {
      return [];
    }
  }

  async saveAutomations(jobs: ScheduledJob[]): Promise<ScheduledJob[]> {
    await this.ensureDirs();
    await this.writeFileAtomic(this.automationsPath, JSON.stringify(jobs, null, 2));
    return jobs;
  }

  async addAutomation(input: {
    name: string;
    prompt: string;
    intervalMinutes: number;
    scheduleKind?: 'interval' | 'cron' | 'once';
    cronExpression?: string;
    runAt?: number;
  }): Promise<ScheduledJob[]> {
    const jobs = await this.listAutomations();
    const item: ScheduledJob = {
      id: `auto_${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim() || 'Scheduled Task',
      prompt: input.prompt.trim(),
      intervalMinutes: Math.max(1, Math.round(input.intervalMinutes || 60)),
      scheduleKind: input.scheduleKind ?? 'interval',
      cronExpression: input.cronExpression?.trim() || undefined,
      runAt: typeof input.runAt === 'number' && Number.isFinite(input.runAt) ? input.runAt : undefined,
      enabled: true,
      createdAt: Date.now(),
    };
    return this.saveAutomations([item, ...jobs]);
  }

  async toggleAutomation(id: string): Promise<ScheduledJob[]> {
    const jobs = await this.listAutomations();
    return this.saveAutomations(jobs.map((j) => (j.id === id ? { ...j, enabled: !j.enabled } : j)));
  }

  async deleteAutomation(id: string): Promise<ScheduledJob[]> {
    const jobs = await this.listAutomations();
    const target = jobs.find((j) => j.id === id);
    if (target) {
      await this.addToTrash({
        kind: 'automation',
        originalId: target.id,
        title: target.name,
        preview: target.prompt.slice(0, 120),
        payload: target,
      });
    }
    return this.saveAutomations(jobs.filter((j) => j.id !== id));
  }

  // --- Multi-Turn Workspace Checkpoints ---
  async listCheckpoints(): Promise<WorkspaceCheckpointSummary[]> {
    await fs.mkdir(this.checkpointsDir, { recursive: true });
    let files: string[];
    try {
      files = await fs.readdir(this.checkpointsDir);
    } catch {
      return [];
    }
    const items: WorkspaceCheckpointSummary[] = [];
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        const raw = await fs.readFile(path.join(this.checkpointsDir, f), 'utf8');
        const parsed = JSON.parse(raw) as WorkspaceCheckpointSummary & { files?: Record<string, string> };
        items.push({
          id: parsed.id,
          label: parsed.label,
          fileCount: parsed.fileCount ?? Object.keys(parsed.files ?? {}).length,
          createdAt: parsed.createdAt,
        });
      } catch {
        // Ignore corrupt checkpoint
      }
    }
    return items.sort((a, b) => b.createdAt - a.createdAt);
  }

  async createCheckpoint(label = 'Manual Snapshot'): Promise<WorkspaceCheckpointSummary[]> {
    await fs.mkdir(this.checkpointsDir, { recursive: true });
    const rootDir = path.resolve(this.activeWorkingDir);
    const skipDirs = new Set(['node_modules', '.git', '.andy', 'dist', 'dist-electron', 'release', '__pycache__', '.venv', 'build']);
    const capturedFiles: Record<string, string> = {};
    let count = 0;

    const walk = async (dir: string) => {
      if (count >= 150) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (count >= 150) return;
        if (skipDirs.has(e.name)) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          await walk(full);
        } else if (e.isFile()) {
          try {
            const st = await fs.stat(full);
            if (st.size > 256 * 1024) continue;
            const buf = await fs.readFile(full);
            let isBin = false;
            for (let i = 0; i < Math.min(buf.length, 512); i++) {
              if (buf[i] === 0) { isBin = true; break; }
            }
            if (isBin) continue;
            const rel = path.relative(rootDir, full).replace(/\\/g, '/');
            capturedFiles[rel] = buf.toString('utf8');
            count += 1;
          } catch {
            // Skip unreadable
          }
        }
      }
    };

    await walk(rootDir);
    const id = `chk_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
    const record = {
      id,
      label: label.trim() || 'Snapshot',
      fileCount: count,
      createdAt: Date.now(),
      files: capturedFiles,
    };
    await fs.writeFile(path.join(this.checkpointsDir, `${id}.json`), JSON.stringify(record), 'utf8');

    // Keep last N checkpoints (configurable via settings.checkpointLimit)
    const settings = await this.getSettings().catch(() => null);
    const keep = Math.max(5, Math.min(50, settings?.checkpointLimit ?? 20));
    const all = await this.listCheckpoints();
    for (const stale of all.slice(keep)) {
      await fs.unlink(path.join(this.checkpointsDir, `${stale.id}.json`)).catch(() => {});
    }
    return this.listCheckpoints();
  }

  async restoreCheckpoint(id: string): Promise<{ ok: boolean; restoredFiles: number; message: string }> {
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
    const filePath = path.join(this.checkpointsDir, `${safeId}.json`);
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as { label: string; files: Record<string, string> };
    const rootDir = path.resolve(this.activeWorkingDir);
    let restoredFiles = 0;
    for (const [rel, content] of Object.entries(parsed.files ?? {})) {
      const target = path.resolve(rootDir, rel);
      if (!target.startsWith(rootDir)) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, 'utf8');
      restoredFiles += 1;
    }
    return {
      ok: true,
      restoredFiles,
      message: `Restored ${restoredFiles} file(s) from "${parsed.label}".`,
    };
  }

  async deleteCheckpoint(id: string): Promise<WorkspaceCheckpointSummary[]> {
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
    await fs.unlink(path.join(this.checkpointsDir, `${safeId}.json`)).catch(() => {});
    return this.listCheckpoints();
  }

  // --- Event-Driven Triggers ---
  async listTriggers(): Promise<EventTriggerRule[]> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.triggersPath, 'utf8');
      return JSON.parse(raw) as EventTriggerRule[];
    } catch {
      return [];
    }
  }

  async saveTriggers(triggers: EventTriggerRule[]): Promise<EventTriggerRule[]> {
    await this.ensureDirs();
    await this.writeFileAtomic(this.triggersPath, JSON.stringify(triggers, null, 2));
    return triggers;
  }

  async addTrigger(input: {
    name: string;
    kind: EventTriggerKind;
    pattern?: string;
    prompt: string;
  }): Promise<EventTriggerRule[]> {
    const list = await this.listTriggers();
    const rule: EventTriggerRule = {
      id: `trg_${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim() || 'Event Trigger',
      kind: input.kind,
      pattern: input.pattern?.trim() || undefined,
      prompt: input.prompt.trim(),
      enabled: true,
      createdAt: Date.now(),
    };
    return this.saveTriggers([rule, ...list]);
  }

  async toggleTrigger(id: string): Promise<EventTriggerRule[]> {
    const list = await this.listTriggers();
    return this.saveTriggers(list.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t)));
  }

  async deleteTrigger(id: string): Promise<EventTriggerRule[]> {
    const list = await this.listTriggers();
    const target = list.find((t) => t.id === id);
    if (target) {
      await this.addToTrash({
        kind: 'trigger',
        originalId: target.id,
        title: target.name,
        preview: `${target.kind}${target.pattern ? ` (${target.pattern})` : ''}`,
        payload: target,
      });
    }
    return this.saveTriggers(list.filter((t) => t.id !== id));
  }

  // --- Telemetry ---
  async recordTelemetry(entry: Omit<TelemetryEntry, 'id' | 'timestamp'>): Promise<void> {
    const run = async () => {
      await fs.mkdir(this.globalBaseDir, { recursive: true });
      let items: TelemetryEntry[] = [];
      try {
        const raw = await fs.readFile(this.telemetryPath, 'utf8');
        items = JSON.parse(raw) as TelemetryEntry[];
      } catch {
        items = [];
      }
      items.unshift({
        ...entry,
        id: `tel_${crypto.randomUUID().slice(0, 8)}`,
        timestamp: Date.now(),
      });
      await this.writeFileAtomic(this.telemetryPath, JSON.stringify(items.slice(0, 500), null, 2));
    };
    const next = this.telemetryChain.then(run, run);
    this.telemetryChain = next;
    await next;
  }

  async getTelemetrySummary(): Promise<TelemetrySummaryItem[]> {
    let items: TelemetryEntry[] = [];
    try {
      const raw = await fs.readFile(this.telemetryPath, 'utf8');
      items = JSON.parse(raw) as TelemetryEntry[];
    } catch {
      return [];
    }
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayStartMs = todayStart.getTime();
    const grouped = new Map<string, TelemetrySummaryItem>();
    for (const item of items) {
      const cur = grouped.get(item.profileId) ?? {
        profileId: item.profileId,
        profileName: item.profileName,
        model: item.model,
        calls: 0,
        errors: 0,
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        avgLatencyMs: 0,
        lastUsedAt: item.timestamp,
        estimatedCostUsd: 0,
        todayCostUsd: 0,
      };
      const prevTotalLatency = cur.avgLatencyMs * cur.calls;
      const callCost = estimateCallCostUsd(item.model, item.promptTokens, item.completionTokens);
      cur.calls += 1;
      if (!item.success) cur.errors += 1;
      cur.totalPromptTokens += item.promptTokens;
      cur.totalCompletionTokens += item.completionTokens;
      cur.estimatedCostUsd = (cur.estimatedCostUsd ?? 0) + callCost;
      if (item.timestamp >= todayStartMs) {
        cur.todayCostUsd = (cur.todayCostUsd ?? 0) + callCost;
      }
      cur.avgLatencyMs = Math.round((prevTotalLatency + item.latencyMs) / cur.calls);
      cur.lastUsedAt = Math.max(cur.lastUsedAt, item.timestamp);
      grouped.set(item.profileId, cur);
    }
    return Array.from(grouped.values()).sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  }

  async clearTelemetry(): Promise<void> {
    await fs.unlink(this.telemetryPath).catch(() => {});
  }

  // --- Per-Project ANDY.md Rules & Memory ---
  async readProjectRules(): Promise<{ exists: boolean; filePath: string; content: string }> {
    const filePath = path.join(this.activeWorkingDir, 'ANDY.md');
    try {
      const content = await fs.readFile(filePath, 'utf8');
      return { exists: true, filePath, content };
    } catch {
      return { exists: false, filePath, content: '' };
    }
  }

  async saveProjectRules(content: string): Promise<{ ok: boolean; filePath: string }> {
    const filePath = path.join(this.activeWorkingDir, 'ANDY.md');
    await fs.mkdir(this.activeWorkingDir, { recursive: true });
    await fs.writeFile(filePath, content, 'utf8');
    return { ok: true, filePath };
  }

  // --- Visual Automation Chains ---
  async listWorkflows(): Promise<WorkflowChain[]> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.workflowsPath, 'utf8');
      return JSON.parse(raw) as WorkflowChain[];
    } catch {
      return [];
    }
  }

  async saveWorkflows(workflows: WorkflowChain[]): Promise<WorkflowChain[]> {
    await this.ensureDirs();
    await this.writeFileAtomic(this.workflowsPath, JSON.stringify(workflows, null, 2));
    return workflows;
  }

  async upsertWorkflow(input: Omit<WorkflowChain, 'id' | 'createdAt'> & { id?: string }): Promise<WorkflowChain[]> {
    const list = await this.listWorkflows();
    if (input.id) {
      const idx = list.findIndex((w) => w.id === input.id);
      if (idx !== -1) {
        const next = [...list];
        next[idx] = { ...next[idx], ...input, id: next[idx].id, createdAt: next[idx].createdAt };
        return this.saveWorkflows(next);
      }
    }
    const created: WorkflowChain = {
      ...input,
      id: `wf_${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim() || 'Workflow Chain',
      createdAt: Date.now(),
    };
    return this.saveWorkflows([created, ...list]);
  }

  async toggleWorkflow(id: string): Promise<WorkflowChain[]> {
    const list = await this.listWorkflows();
    return this.saveWorkflows(list.map((w) => (w.id === id ? { ...w, enabled: !w.enabled } : w)));
  }

  async deleteWorkflow(id: string): Promise<WorkflowChain[]> {
    const list = await this.listWorkflows();
    const target = list.find((w) => w.id === id);
    if (target) {
      await this.addToTrash({
        kind: 'workflow',
        originalId: target.id,
        title: target.name,
        preview: `${target.steps.length} step(s)`,
        payload: target,
      });
    }
    return this.saveWorkflows(list.filter((w) => w.id !== id));
  }

  // --- Prompt / Task Templates ---
  async listPromptTemplates(): Promise<PromptTemplate[]> {
    const s = await this.getSettings();
    const list = s.promptTemplates && s.promptTemplates.length > 0 ? s.promptTemplates : DEFAULT_PROMPT_TEMPLATES;
    return list;
  }

  async savePromptTemplate(input: { id?: string; title: string; prompt: string; category?: string }): Promise<PromptTemplate[]> {
    const s = await this.getSettings();
    const list = [...(s.promptTemplates && s.promptTemplates.length > 0 ? s.promptTemplates : DEFAULT_PROMPT_TEMPLATES)];
    if (input.id) {
      const idx = list.findIndex((t) => t.id === input.id);
      if (idx !== -1) {
        list[idx] = {
          ...list[idx],
          title: input.title.trim() || list[idx].title,
          prompt: input.prompt,
          category: input.category?.trim() || list[idx].category,
        };
        await this.saveSettings({ ...s, promptTemplates: list });
        return list;
      }
    }
    const created: PromptTemplate = {
      id: `tpl_${crypto.randomUUID().slice(0, 8)}`,
      title: input.title.trim() || 'Template',
      prompt: input.prompt,
      category: input.category?.trim() || 'Custom',
      builtIn: false,
    };
    const next = [created, ...list];
    await this.saveSettings({ ...s, promptTemplates: next });
    return next;
  }

  async deletePromptTemplate(id: string): Promise<PromptTemplate[]> {
    const s = await this.getSettings();
    const current = s.promptTemplates && s.promptTemplates.length > 0 ? s.promptTemplates : DEFAULT_PROMPT_TEMPLATES;
    const target = current.find((t) => t.id === id);
    if (target) {
      await this.addToTrash({
        kind: 'template',
        originalId: target.id,
        title: target.title,
        preview: target.prompt.slice(0, 120),
        payload: target,
      });
    }
    const list = current.filter((t) => t.id !== id);
    await this.saveSettings({ ...s, promptTemplates: list });
    return list;
  }

  // --- Universal Trash Bin ---
  async listTrash(): Promise<TrashItem[]> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.trashPath, 'utf8');
      const parsed = JSON.parse(raw) as TrashItem[];
      return Array.isArray(parsed) ? parsed.sort((a, b) => b.deletedAt - a.deletedAt) : [];
    } catch {
      return [];
    }
  }

  private async writeTrash(items: TrashItem[]): Promise<TrashItem[]> {
    await this.ensureDirs();
    const trimmed = items.slice(0, 200);
    await this.writeFileAtomic(this.trashPath, JSON.stringify(trimmed, null, 2));
    return trimmed;
  }

  private async addToTrash(entry: Omit<TrashItem, 'id' | 'deletedAt'>): Promise<void> {
    const current = await this.listTrash();
    const item: TrashItem = {
      id: `trash_${crypto.randomUUID().slice(0, 8)}`,
      deletedAt: Date.now(),
      ...entry,
    };
    await this.writeTrash([item, ...current]);
  }

  async deleteTrashItemPermanent(trashId: string): Promise<TrashItem[]> {
    const current = await this.listTrash();
    return this.writeTrash(current.filter((t) => t.id !== trashId));
  }

  async emptyTrash(): Promise<TrashItem[]> {
    return this.writeTrash([]);
  }

  async restoreTrashItem(trashId: string): Promise<{
    ok: boolean;
    kind?: TrashItemKind;
    restoredId?: string;
    items: TrashItem[];
    error?: string;
  }> {
    const current = await this.listTrash();
    const item = current.find((t) => t.id === trashId);
    if (!item) {
      return { ok: false, items: current, error: 'Trash item not found.' };
    }
    try {
      switch (item.kind) {
        case 'chat': {
          const chat = item.payload as ChatSession;
          await this.saveChat({ ...chat, archived: false });
          break;
        }
        case 'task': {
          const task = item.payload as TaskItem;
          const tasks = await this.listTasks();
          await this.writeTasks([task, ...tasks.filter((t) => t.id !== task.id)]);
          break;
        }
        case 'note': {
          const note = item.payload as NoteItem;
          const notes = await this.listNotes();
          await this.writeNotes([note, ...notes.filter((n) => n.id !== note.id)]);
          break;
        }
        case 'skill': {
          const skill = item.payload as SkillItem;
          const tombstones = await this.readDeletedSkillSlugs();
          if (tombstones.delete(skill.slug.toLowerCase())) {
            await this.writeDeletedSkillSlugs(tombstones);
          }
          await this.saveSkill({
            id: skill.id,
            slug: skill.slug,
            name: skill.name,
            description: skill.description,
            content: skill.content,
            sourceUrl: skill.sourceUrl,
            enabled: skill.enabled,
            autoLearned: skill.autoLearned,
            locked: skill.locked,
            fromCatalog: skill.fromCatalog,
          });
          break;
        }
        case 'memory': {
          const mem = item.payload as MemoryFact;
          const memories = await this.listMemories();
          await this.writeMemories([mem, ...memories.filter((m) => m.id !== mem.id)]);
          break;
        }
        case 'monitor': {
          const mon = item.payload as SiteMonitor;
          const monitors = await this.listMonitors();
          await this.saveMonitors([mon, ...monitors.filter((m) => m.id !== mon.id)]);
          break;
        }
        case 'automation': {
          const job = item.payload as ScheduledJob;
          const jobs = await this.listAutomations();
          await this.saveAutomations([job, ...jobs.filter((j) => j.id !== job.id)]);
          break;
        }
        case 'trigger': {
          const trig = item.payload as EventTriggerRule;
          const list = await this.listTriggers();
          await this.saveTriggers([trig, ...list.filter((t) => t.id !== trig.id)]);
          break;
        }
        case 'workflow': {
          const wf = item.payload as WorkflowChain;
          const list = await this.listWorkflows();
          await this.saveWorkflows([wf, ...list.filter((w) => w.id !== wf.id)]);
          break;
        }
        case 'template': {
          const tpl = item.payload as PromptTemplate;
          const s = await this.getSettings();
          const list = s.promptTemplates && s.promptTemplates.length > 0 ? s.promptTemplates : DEFAULT_PROMPT_TEMPLATES;
          await this.saveSettings({
            ...s,
            promptTemplates: [tpl, ...list.filter((t) => t.id !== tpl.id)],
          });
          break;
        }
        default:
          return { ok: false, items: current, error: `Unsupported trash item kind: ${String(item.kind)}` };
      }
      const remaining = await this.writeTrash(current.filter((t) => t.id !== trashId));
      return { ok: true, kind: item.kind, restoredId: item.originalId, items: remaining };
    } catch (err) {
      return {
        ok: false,
        items: current,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
