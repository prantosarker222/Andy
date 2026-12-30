export type ApiProtocol = 'openai-compatible' | 'gemini' | 'anthropic';

export type ModelCapability = 'text' | 'image' | 'video' | 'vision' | 'audio';

export type ModelRole =
  | 'general'
  | 'reasoning'
  | 'coder'
  | 'vision'
  | 'fast'
  | 'image'
  | 'embed'
  | 'audio'
  | 'moderation'
  | 'extractor';

export type ModelHealthStatus = 'unknown' | 'live' | 'rate_limited' | 'no_access' | 'error';

export type ModelAccessTier = 'free' | 'trial' | 'paid' | 'local' | 'unknown';

export type ModelMetadataSource = 'api' | 'catalog' | 'probe' | 'estimated';

export interface ModelDiscoveredMeta {
  displayName?: string;
  description?: string;
  inputLimit?: number;
  outputLimit?: number;
  contextWindow?: number;
  vectorDimensions?: number;
  accessTier?: ModelAccessTier;
  freeLimitHint?: string;
  metadataSource?: ModelMetadataSource;
}

export interface ModelPoolEntry {
  id: string;
  role: ModelRole;
  baseUrl: string;
  protocol: ApiProtocol;
  sourceProfileId: string;
  discoveredAt: number;
  capabilities?: string[];
  description?: string;
  bestFor?: string;
  contextWindow?: number;
  inputLimit?: number;
  outputLimit?: number;
  vectorDimensions?: number;
  freeLimitHint?: string;
  rateLimitRpm?: number;
  rateLimitTpm?: number;
  rateLimitRemainingReq?: number;
  rateLimitRemainingTok?: number;
  cooldownUntil?: number;
  accessTier?: ModelAccessTier;
  metadataSource?: ModelMetadataSource;
  healthStatus?: ModelHealthStatus;
  latencyMs?: number;
  lastCheckedAt?: number;
  healthError?: string;
}

export type ThinkingEffort = 'off' | 'low' | 'medium' | 'high';

export function getThinkingControlSupport(profile?: ModelProfile): {
  mode: 'none' | 'toggle' | 'levels';
  allowOff: boolean;
} {
  if (!profile) return { mode: 'none', allowOff: true };
  const lowerUrl = profile.baseUrl.toLowerCase();
  const lowerModel = profile.model.toLowerCase();

  if (profile.protocol === 'gemini' && /(2\.5|thinking|gemini-[3-9])/i.test(lowerModel)) {
    return { mode: 'levels', allowOff: !(lowerModel.includes('2.5-pro') || /gemini-[3-9]/i.test(lowerModel)) };
  }
  if (profile.protocol === 'anthropic' && /(claude-3-7|claude-sonnet-4|claude-opus-4|claude-4)/i.test(lowerModel)) {
    return { mode: 'levels', allowOff: true };
  }
  if (lowerUrl.includes('api.openai.com') && /^(o1|o3|o4|gpt-5)/i.test(lowerModel)) {
    return { mode: 'levels', allowOff: false };
  }
  if (
    lowerUrl.includes('nvidia.com') ||
    lowerModel.includes('nemotron') ||
    Boolean(profile.extraBody && 'chat_template_kwargs' in profile.extraBody)
  ) {
    return { mode: 'toggle', allowOff: true };
  }
  return { mode: 'none', allowOff: true };
}

export type AgentMode = 'ask' | 'agent' | 'plan' | 'goal';

export type ChatWidthMode = 'compact' | 'wide' | 'full';

export type ClarificationPolicy = 'always_ask' | 'when_ambiguous' | 'autonomous';

export type ReplyLanguage = 'auto' | 'bn' | 'en';

export interface ModelProfile {
  id: string;
  name: string;
  protocol: ApiProtocol;
  capability?: ModelCapability;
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
  capability?: ModelCapability;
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
    id: 'preset-imagen3',
    name: 'Google Imagen 3 (Image Gen)',
    description: 'High-quality image generation via Gemini API (imagen-3.0-generate-002)',
    protocol: 'gemini',
    capability: 'image',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'imagen-3.0-generate-002',
    requiresApiKey: true,
  },
  {
    id: 'preset-openai-image',
    name: 'OpenAI Image (gpt-image-1)',
    description: 'Image generation via OpenAI Images API (gpt-image-1 / dall-e-3)',
    protocol: 'openai-compatible',
    capability: 'image',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-image-1',
    requiresApiKey: true,
  },
  {
    id: 'preset-nvidia-flux',
    name: 'NVIDIA NIM Image (FLUX.1-dev)',
    description: 'NVIDIA NIM image generation (black-forest-labs/flux.1-dev)',
    protocol: 'openai-compatible',
    capability: 'image',
    baseUrl: 'https://ai.api.nvidia.com/v1/genai',
    defaultModel: 'black-forest-labs/flux.1-dev',
    requiresApiKey: true,
  },
  {
    id: 'preset-veo2',
    name: 'Google Veo 2 (Video Gen)',
    description: 'AI video generation via Gemini API (veo-2.0-generate-001)',
    protocol: 'gemini',
    capability: 'video',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'veo-2.0-generate-001',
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

export interface SkillItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  content: string;
  sourceUrl?: string;
  enabled: boolean;
  autoLearned?: boolean;
  locked?: boolean;
  fromCatalog?: boolean;
  updatedAt: number;
}

export interface RemoteCatalogSkill {
  slug: string;
  name: string;
  description: string;
  category?: string;
  priority?: number;
  tags?: string[];
  relPath: string;
  repoSlug: string;
  branch: string;
  sourceUrl: string;
  alreadyInstalled?: boolean;
  score?: number;
}

export interface SkillCatalogState {
  repoSlug: string;
  branch: string;
  syncedAt: number;
  totalCount: number;
  entries: RemoteCatalogSkill[];
  source?: 'bundled' | 'github' | 'cache';
  fromCache?: boolean;
  error?: string;
}

export type MemoryCategory = 'preference' | 'environment' | 'workflow' | 'lesson' | 'fact';

export interface MemoryFact {
  id: string;
  category: MemoryCategory;
  content: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export interface SiteMonitorHistory {
  timestamp: number;
  status: number;
  latencyMs: number;
  changed: boolean;
  note?: string;
}

export interface SiteMonitor {
  id: string;
  name: string;
  url: string;
  intervalMinutes: number;
  keyword?: string;
  enabled: boolean;
  state: 'idle' | 'ok' | 'changed' | 'down';
  lastCheckedAt?: number;
  lastStatus?: number;
  lastLatencyMs?: number;
  lastHash?: string;
  lastChangeSummary?: string;
  history: SiteMonitorHistory[];
}

export interface ChatAttachment {
  name: string;
  content: string;
  kind?: 'text' | 'image';
  mimeType?: string;
  dataUrl?: string;
}

export interface ToolActivity {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result?: string;
  status: 'running' | 'awaiting_approval' | 'completed' | 'rejected' | 'error';
  approvalId?: string;
  diffId?: string;
  artifactId?: string;
  mediaKind?: 'image' | 'video';
  mediaPath?: string;
  mediaDataUrl?: string;
  thoughtSignature?: string;
}

export interface AgentStep {
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'failed';
}

export interface ArtifactItem {
  id: string;
  title: string;
  kind: 'plan' | 'markdown' | 'html' | 'walkthrough';
  content: string;
  createdAt: number;
}

export interface FileChangeRecord {
  id: string;
  filePath: string;
  beforeContent: string;
  afterContent: string;
  isNewFile: boolean;
  additions: number;
  deletions: number;
  reverted?: boolean;
  timestamp: number;
}

export interface ScheduledJob {
  id: string;
  name: string;
  prompt: string;
  intervalMinutes: number;
  scheduleKind?: 'interval' | 'cron' | 'once';
  cronExpression?: string;
  runAt?: number;
  enabled: boolean;
  lastRunAt?: number;
  lastSummary?: string;
  createdAt: number;
}

export interface WorkspaceEntry {
  name: string;
  fullPath: string;
  relativePath: string;
  type: 'file' | 'directory';
}

export interface ApprovalRequest {
  approvalId: string;
  chatId: string;
  toolId: string;
  toolName: string;
  summary: string;
  cwd: string;
}

export type ApprovalDecision = 'approve' | 'always' | 'reject';

export interface PinnedSkillRef {
  slug: string;
  name: string;
  category?: string;
}

export interface ActiveSkillBadge {
  slug: string;
  name: string;
  source: 'pinned' | 'auto' | 'used';
  category?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  attachments?: ChatAttachment[];
  toolActivities?: ToolActivity[];
  activeSkills?: ActiveSkillBadge[];
  awaitingPlanApproval?: boolean;
  awaitingClarification?: boolean;
  clarificationQuestion?: string;
  clarificationOptions?: string[];
  interrupted?: boolean;
  lastError?: string;
  timestamp: number;
}

export interface ChatSession {
  id: string;
  title: string;
  pinned: boolean;
  archived?: boolean;
  personaId: string;
  modelProfileId: string;
  mode?: AgentMode;
  focusText?: string;
  projectFolder?: string;
  setupCompleted?: boolean;
  pinnedSkills?: PinnedSkillRef[];
  messages: ChatMessage[];
  archivedMessages?: ChatMessage[];
  steps?: AgentStep[];
  artifacts?: ArtifactItem[];
  fileChanges?: FileChangeRecord[];
  createdAt: number;
  updatedAt: number;
}

export interface UndoTurnResult {
  chat: ChatSession;
  restoredPrompt: string;
  restoredAttachments: ChatAttachment[];
  revertedFilesCount: number;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  pinned: boolean;
  archived?: boolean;
  personaId: string;
  messageCount: number;
  updatedAt: number;
}

export type TrashItemKind =
  | 'chat'
  | 'task'
  | 'note'
  | 'skill'
  | 'memory'
  | 'monitor'
  | 'automation'
  | 'trigger'
  | 'workflow'
  | 'template';

export interface TrashItem {
  id: string;
  kind: TrashItemKind;
  originalId: string;
  title: string;
  preview?: string;
  deletedAt: number;
  payload: unknown;
}

export interface RoleAssignments {
  research?: string;
  coder?: string;
  vision?: string;
  image?: string;
  video?: string;
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  category?: string;
  description?: string;
  accountLabel?: string;
  enabled: boolean;
}

export type OfflineWhisperModel = 'small-q5' | 'base';

export interface OfflineVoiceStatus {
  installed: boolean;
  bundled?: boolean;
  exePath: string;
  modelPath: string;
  exeExists: boolean;
  modelExists: boolean;
  modelKind?: OfflineWhisperModel;
}

export interface GitChangedFile {
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'untracked' | 'workspace';
}

export interface GitWorkspaceStatus {
  workingDirectory: string;
  isGitRepo: boolean;
  hasGitCli: boolean;
  branch: string;
  repoSlug: string;
  hasPat: boolean;
  files: GitChangedFile[];
}

export interface ProjectSearchMatch {
  filePath: string;
  relativePath: string;
  line: number;
  preview: string;
}

export interface WorkspaceCheckpointSummary {
  id: string;
  label: string;
  fileCount: number;
  createdAt: number;
}

export interface CompanionBridgeStatus {
  running: boolean;
  port: number;
  urls: string[];
  token: string;
  pairingPayload: string;
  qrDataUrl?: string;
}

export interface DiscoveredLocalModelInfo {
  provider: 'ollama' | 'lmstudio';
  model: string;
  baseUrl: string;
  name: string;
}

export interface RecordedBrowserStep {
  action: 'navigate' | 'click' | 'input';
  url?: string;
  selector?: string;
  value?: string;
  label?: string;
  timestamp: number;
}

export type EventTriggerKind = 'file_change' | 'monitor_down' | 'clipboard_error';

export interface EventTriggerRule {
  id: string;
  name: string;
  kind: EventTriggerKind;
  pattern?: string;
  prompt: string;
  enabled: boolean;
  lastTriggeredAt?: number;
  lastResult?: string;
  createdAt: number;
}

export interface TelemetryEntry {
  id: string;
  profileId: string;
  profileName: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  success: boolean;
  error?: string;
  timestamp: number;
}

export interface TelemetrySummaryItem {
  profileId: string;
  profileName: string;
  model: string;
  calls: number;
  errors: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  avgLatencyMs: number;
  lastUsedAt: number;
  estimatedCostUsd?: number;
  todayCostUsd?: number;
}

export interface RagHit {
  sourcePath: string;
  relativePath: string;
  chunkIndex: number;
  score: number;
  snippet: string;
}

export interface RagIndexStats {
  totalDocuments: number;
  totalChunks: number;
  hasVectors: boolean;
  indexedAt?: number;
}

export interface AnddySettings {
  profiles: ModelProfile[];
  activeProfileId: string;
  personas: Persona[];
  activePersonaId: string;
  enableAssistantTools: boolean;
  alwaysOnTop: boolean;
  workingDirectory: string;
  autoApproveActions: boolean;
  thinkingEffort: ThinkingEffort;
  autoLearnBrain: boolean;
  agentMode: AgentMode;
  theme?: 'dark' | 'light';
  launchOnStartup?: boolean;
  roleAssignments?: RoleAssignments;
  mcpServers?: McpServerConfig[];
  githubRepo?: string;
  githubPat?: string;
  autoFailover?: boolean;
  handsFreeVoice?: boolean;
  voiceLanguage?: ReplyLanguage;
  offlineWhisperModel?: OfflineWhisperModel;
  voiceMicDeviceId?: string;
  voiceAutoStopOnSilence?: boolean;
  companionEnabled?: boolean;
  companionUrl?: string;
  companionToken?: string;
  contextMenuRegistered?: boolean;
  assistantName?: string;
  projectDisplayName?: string;
  chatWidthMode?: ChatWidthMode;
  collapseToolOutput?: boolean;
  autoExpandErrors?: boolean;
  clarificationPolicy?: ClarificationPolicy;
  maxCommandRetries?: number;
  commandTimeoutSec?: number;
  replyLanguage?: ReplyLanguage;
  globalInstructions?: string;
  checkpointLimit?: number;
  modelPool?: ModelPoolEntry[];
  modelPoolSyncedAt?: number;
  autoRouteModels?: boolean;
  multiModelChainEnabled?: boolean;
  modelPriorityIds?: string[];
  poolRolePins?: {
    reasoning?: string;
    coder?: string;
    vision?: string;
  };
  secondOpinionEnabled?: boolean;
  ragEmbeddingModel?: string;
  gitSandboxEnabled?: boolean;
  telegramEnabled?: boolean;
  telegramBotToken?: string;
  telegramChatId?: string;
  promptTemplates?: PromptTemplate[];
  autoUpdateEnabled?: boolean;
  autoInstallOnQuit?: boolean;
  linkOpenBehavior?: 'in_app' | 'external';
  plannerProfileId?: string;
  executorProfileId?: string;
  guardrailsEnabled?: boolean;
  blockedCommandPatterns?: string[];
  postEditHookCommand?: string;
  desktopControlEnabled?: boolean;
  ttsProvider?: 'auto' | 'openai' | 'edge' | 'browser';
  ttsVoice?: string;
  accentColor?: string;
  fontSizePx?: number;
  chatWallpaper?: string;
  dailyBudgetUsd?: number;
  recentWorkingDirectories?: string[];
  autoBackupSkillsToGitHub?: boolean;
  skillsCatalogRepo?: string;
  autoInstallCatalogSkills?: boolean;
  lastAppVersion?: string;
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

export interface UpdateStatus {
  phase: UpdatePhase;
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  downloadUrl?: string;
  expectedSha256?: string;
  downloadedPath?: string;
  progressPercent?: number;
  progressStatus?: string;
  error?: string;
  checkedAt?: number;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  downloadUrl?: string;
  expectedSha256?: string;
  error?: string;
}

export interface GitSandboxStatus {
  active: boolean;
  isGitRepo: boolean;
  hasGitCli: boolean;
  currentBranch: string;
  baseBranch?: string;
  sandboxBranch?: string;
  changedFilesCount: number;
  diffSummary?: string;
}

export interface TelegramBotStatus {
  running: boolean;
  enabled: boolean;
  botUsername?: string;
  allowedChatId?: string;
  lastUpdateAt?: number;
  lastError?: string;
}

export type DoctorItemId = 'git' | 'node' | 'python' | 'ffmpeg' | 'whisper' | 'apikey';

export interface DoctorCheckItem {
  id: DoctorItemId;
  label: string;
  ok: boolean;
  version?: string;
  detail: string;
  canInstall: boolean;
  installLabel?: string;
}

export type WorkflowTriggerKind = 'manual' | 'schedule' | 'monitor_down' | 'file_change';
export type WorkflowStepKind = 'check_site' | 'run_prompt' | 'notify_desktop' | 'notify_telegram';

export interface WorkflowStep {
  id: string;
  kind: WorkflowStepKind;
  value: string;
}

export interface WorkflowChain {
  id: string;
  name: string;
  enabled: boolean;
  trigger: {
    kind: WorkflowTriggerKind;
    value?: string;
  };
  steps: WorkflowStep[];
  lastRunAt?: number;
  lastStatus?: 'ok' | 'error';
  lastSummary?: string;
  createdAt: number;
}

export interface ClippedContentResult {
  ok: boolean;
  sourceType: 'youtube' | 'webpage';
  url: string;
  title: string;
  content: string;
  summary?: string;
  error?: string;
}

export interface ModelChainStepStatus {
  id: string;
  label: string;
  model: string;
  role: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  note?: string;
}

export interface PromptTemplate {
  id: string;
  title: string;
  prompt: string;
  category?: string;
  builtIn?: boolean;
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
      type: 'message_reset';
      chatId: string;
      messageId: string;
    }
  | {
      type: 'tool_start';
      chatId: string;
      messageId: string;
      tool: ToolActivity;
    }
  | {
      type: 'tool_output_delta';
      chatId: string;
      messageId: string;
      toolId: string;
      delta: string;
    }
  | {
      type: 'tool_result';
      chatId: string;
      messageId: string;
      tool: ToolActivity;
    }
  | {
      type: 'approval_required';
      request: ApprovalRequest;
    }
  | {
      type: 'steps_updated';
      chatId: string;
      steps: AgentStep[];
    }
  | {
      type: 'focus_update';
      chatId: string;
      focusText: string;
    }
  | {
      type: 'model_chain_update';
      chatId: string;
      steps: ModelChainStepStatus[];
    }
  | {
      type: 'model_pool_updated';
      modelPool: ModelPoolEntry[];
    }
  | {
      type: 'artifact_created';
      chatId: string;
      artifact: ArtifactItem;
    }
  | {
      type: 'file_changed';
      chatId: string;
      change: FileChangeRecord;
    }
  | {
      type: 'plan_approval_required';
      chatId: string;
      messageId: string;
      artifactId?: string;
    }
  | {
      type: 'clarification_required';
      chatId: string;
      messageId: string;
      question: string;
      options?: string[];
    }
  | {
      type: 'automations_updated';
      jobs: ScheduledJob[];
    }
  | {
      type: 'triggers_updated';
      triggers: EventTriggerRule[];
    }
  | {
      type: 'subagent_update';
      subagent: {
        id: string;
        role: string;
        status: 'running' | 'completed' | 'error';
        summary?: string;
        startedAt: number;
      };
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
      type: 'skills_updated';
      skills: SkillItem[];
    }
  | {
      type: 'skills_activated';
      chatId: string;
      messageId: string;
      skills: ActiveSkillBadge[];
    }
  | {
      type: 'memories_updated';
      memories: MemoryFact[];
    }
  | {
      type: 'monitors_updated';
      monitors: SiteMonitor[];
    }
  | {
      type: 'workflows_updated';
      workflows: WorkflowChain[];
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

export type BackgroundTaskStatus = 'running' | 'completed' | 'failed' | 'killed';

export interface BackgroundTaskInfo {
  id: string;
  label: string;
  command: string;
  cwd: string;
  status: BackgroundTaskStatus;
  exitCode?: number;
  startedAt: number;
  finishedAt?: number;
  outputTail: string;
}

export type SwarmWorkerStatus = 'running' | 'completed' | 'error';

export interface SwarmWorkerInfo {
  id: string;
  name: string;
  role: string;
  task: string;
  status: SwarmWorkerStatus;
  workspacePath: string;
  branchName?: string;
  summary?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface SwarmMessage {
  id: string;
  sender: string;
  text: string;
  timestamp: number;
}

export interface SwarmState {
  workers: SwarmWorkerInfo[];
  messages: SwarmMessage[];
}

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
    readFileAttachment: (filePath: string) => Promise<ChatAttachment | null>;
    getPathForFile: (file: File) => string;
    pickFolder: () => Promise<string | null>;
    createSubfolder: (
      parentDir: string,
      folderName: string,
    ) => Promise<{ ok: boolean; path?: string; error?: string }>;
    exportMarkdown: (title: string, markdown: string) => Promise<boolean>;
    exportJson: (title: string, jsonText: string) => Promise<boolean>;
    exportPdf: (title: string, htmlOrMarkdown: string) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  };
  screen: {
    capture: () => Promise<ChatAttachment | null>;
    captureForSnip: () => Promise<ChatAttachment | null>;
    onCaptured: (cb: (att: ChatAttachment) => void) => () => void;
    onSnipCaptured: (cb: (att: ChatAttachment) => void) => () => void;
  };
  voice: {
    getOfflineStatus: () => Promise<OfflineVoiceStatus>;
    installOffline: (modelQuality?: OfflineWhisperModel) => Promise<OfflineVoiceStatus>;
    synthesize: (
      text: string,
      opts?: { voice?: string; language?: 'bn' | 'en' | 'auto'; provider?: 'auto' | 'openai' | 'edge' | 'browser' },
    ) => Promise<{ ok: boolean; audioBase64?: string; mimeType?: string; provider?: string; error?: string }>;
  };
  mcp: {
    listTools: (server: McpServerConfig) => Promise<{
      ok: boolean;
      tools: Array<{ serverId: string; serverName: string; name: string; qualifiedName: string; description: string }>;
      error?: string;
    }>;
  };
  git: {
    getStatus: () => Promise<GitWorkspaceStatus>;
    syncRepo: (params: { repoSlug: string; pat?: string; commitMessage: string }) => Promise<{
      ok: boolean;
      committedFiles: number;
      sha?: string;
      message: string;
    }>;
    sandboxStatus: () => Promise<GitSandboxStatus>;
    sandboxStart: (label?: string) => Promise<{ ok: boolean; status: GitSandboxStatus; message: string }>;
    sandboxMerge: () => Promise<{ ok: boolean; status: GitSandboxStatus; message: string }>;
    sandboxDiscard: () => Promise<{ ok: boolean; status: GitSandboxStatus; message: string }>;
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
    syncModelPool: (profile: ModelProfile) => Promise<{
      ok: boolean;
      entries: ModelPoolEntry[];
      counts: Record<string, number>;
      error?: string;
    }>;
    syncAllModelPools: () => Promise<{
      ok: boolean;
      entries: ModelPoolEntry[];
      counts: Record<string, number>;
      syncedProviders?: number;
      error?: string;
      errors?: string[];
    }>;
    testModelPool: (limit?: number, onlyUnknown?: boolean, providerOrigin?: string) => Promise<{
      ok: boolean;
      entries: ModelPoolEntry[];
      liveCount: number;
      checkedCount: number;
      error?: string;
    }>;
    discoverLocal: () => Promise<DiscoveredLocalModelInfo[]>;
    transcribeAudio: (params: {
      audioBase64: string;
      mimeType: string;
      language: 'bn' | 'en' | 'auto';
    }) => Promise<{ ok: boolean; text: string; provider?: string; error?: string; needsOfflineInstall?: boolean }>;
  };
  chats: {
    list: () => Promise<ChatSessionSummary[]>;
    get: (id: string) => Promise<ChatSession | null>;
    create: (
      personaId?: string,
      modelProfileId?: string,
      title?: string,
      projectFolder?: string,
    ) => Promise<ChatSession>;
    save: (chat: ChatSession) => Promise<ChatSession>;
    rename: (id: string, title: string) => Promise<ChatSession | null>;
    togglePin: (id: string) => Promise<ChatSession | null>;
    toggleArchive: (id: string) => Promise<ChatSession | null>;
    delete: (id: string) => Promise<void>;
    fork: (chatId: string, upToMessageId: string) => Promise<ChatSession | null>;
    search: (
      query: string,
      limit?: number,
    ) => Promise<Array<{ chatId: string; title: string; role: string; updatedAt: number; snippet: string }>>;
    backup: (chatId: string) => Promise<{
      ok: boolean;
      canceled?: boolean;
      filePath?: string;
      includedCount?: number;
      missingFiles?: string[];
      error?: string;
    }>;
    restore: () => Promise<{
      ok: boolean;
      canceled?: boolean;
      chat?: ChatSession;
      restoredFiles?: number;
      skippedFiles?: number;
      targetDir?: string;
      error?: string;
    }>;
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
  skills: {
    list: () => Promise<SkillItem[]>;
    save: (skill: {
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
    }) => Promise<SkillItem[]>;
    toggle: (id: string) => Promise<SkillItem[]>;
    delete: (id: string, force?: boolean) => Promise<SkillItem[]>;
    importFromGitHub: (
      repoOrUrl: string,
      specificPath?: string,
    ) => Promise<{ imported: number; skills: SkillItem[]; message: string }>;
    backupToGitHub: () => Promise<{ ok: boolean; committedFiles: number; repoSlug?: string; message: string }>;
    restoreFromGitHub: () => Promise<{ ok: boolean; restoredCount: number; skills: SkillItem[]; message: string }>;
    syncCatalog: (params?: { repoSlug?: string; force?: boolean }) => Promise<SkillCatalogState>;
    searchCatalog: (query: string, limit?: number) => Promise<RemoteCatalogSkill[]>;
    installFromCatalog: (slugOrPath: string) => Promise<{
      ok: boolean;
      skill?: SkillItem;
      alreadyExisted?: boolean;
      skills: SkillItem[];
      message: string;
    }>;
    browseBuiltIn: (params?: {
      query?: string;
      category?: string;
      offset?: number;
      limit?: number;
    }) => Promise<{
      total: number;
      filteredTotal: number;
      categories: Array<{ id: string; count: number }>;
      items: RemoteCatalogSkill[];
    }>;
    readBuiltIn: (slug: string) => Promise<{
      ok: boolean;
      skill?: {
        slug: string;
        name: string;
        description: string;
        category?: string;
        content: string;
        sourceUrl?: string;
      };
      error?: string;
    }>;
  };
  brain: {
    listMemories: () => Promise<MemoryFact[]>;
    addMemory: (category: MemoryCategory, content: string, tags?: string[]) => Promise<MemoryFact[]>;
    deleteMemory: (id: string) => Promise<MemoryFact[]>;
    reflectOnChat: (chatId: string) => Promise<{ addedMemories: number; addedSkills: number }>;
  };
  monitors: {
    list: () => Promise<SiteMonitor[]>;
    add: (input: { name: string; url: string; intervalMinutes: number; keyword?: string }) => Promise<SiteMonitor[]>;
    toggle: (id: string) => Promise<SiteMonitor[]>;
    checkNow: (id: string) => Promise<SiteMonitor[]>;
    delete: (id: string) => Promise<SiteMonitor[]>;
  };
  automations: {
    list: () => Promise<ScheduledJob[]>;
    add: (input: {
      name: string;
      prompt: string;
      intervalMinutes: number;
      scheduleKind?: 'interval' | 'cron' | 'once';
      cronExpression?: string;
      runAt?: number;
    }) => Promise<ScheduledJob[]>;
    toggle: (id: string) => Promise<ScheduledJob[]>;
    runNow: (id: string) => Promise<ScheduledJob[]>;
    delete: (id: string) => Promise<ScheduledJob[]>;
  };
  workspace: {
    listDir: (dirPath?: string) => Promise<WorkspaceEntry[]>;
    readFile: (filePath: string) => Promise<{ content: string; isBinary: boolean }>;
    writeFile: (filePath: string, content: string) => Promise<void>;
    searchFiles: (query: string) => Promise<ProjectSearchMatch[]>;
    readProjectRules: () => Promise<{ exists: boolean; filePath: string; content: string }>;
    saveProjectRules: (content: string) => Promise<{ ok: boolean; filePath: string }>;
    runTerminal: (command: string) => Promise<{ exitCode: number; output: string; cwd: string }>;
    killTerminal: () => Promise<void>;
    getTerminalCwd: () => Promise<string>;
    onTerminalOutput: (cb: (chunk: string) => void) => () => void;
    startShell: () => Promise<{ ok: boolean; cwd: string }>;
    writeShellInput: (data: string) => Promise<void>;
    interruptShell: () => Promise<void>;
    onShellData: (cb: (chunk: string) => void) => () => void;
  };
  rag: {
    getStats: () => Promise<RagIndexStats>;
    rebuild: () => Promise<RagIndexStats>;
    query: (q: string) => Promise<RagHit[]>;
  };
  triggers: {
    list: () => Promise<EventTriggerRule[]>;
    add: (input: { name: string; kind: EventTriggerKind; pattern?: string; prompt: string }) => Promise<EventTriggerRule[]>;
    toggle: (id: string) => Promise<EventTriggerRule[]>;
    delete: (id: string) => Promise<EventTriggerRule[]>;
  };
  telemetry: {
    getSummary: () => Promise<TelemetrySummaryItem[]>;
    clear: () => Promise<void>;
  };
  checkpoints: {
    list: () => Promise<WorkspaceCheckpointSummary[]>;
    create: (label?: string) => Promise<WorkspaceCheckpointSummary[]>;
    restore: (id: string) => Promise<{ ok: boolean; restoredFiles: number; message: string }>;
    delete: (id: string) => Promise<WorkspaceCheckpointSummary[]>;
  };
  companion: {
    getStatus: () => Promise<CompanionBridgeStatus>;
    start: () => Promise<CompanionBridgeStatus>;
    stop: () => Promise<CompanionBridgeStatus>;
  };
  telegram: {
    getStatus: () => Promise<TelegramBotStatus>;
    start: (token?: string, chatId?: string) => Promise<TelegramBotStatus>;
    stop: () => Promise<TelegramBotStatus>;
    testSend: (message?: string) => Promise<{ ok: boolean; error?: string }>;
  };
  doctor: {
    check: () => Promise<DoctorCheckItem[]>;
    install: (id: DoctorItemId) => Promise<{ ok: boolean; message: string; items: DoctorCheckItem[] }>;
  };
  workflows: {
    list: () => Promise<WorkflowChain[]>;
    save: (chain: Omit<WorkflowChain, 'id' | 'createdAt'> & { id?: string }) => Promise<WorkflowChain[]>;
    toggle: (id: string) => Promise<WorkflowChain[]>;
    runNow: (id: string) => Promise<WorkflowChain[]>;
    delete: (id: string) => Promise<WorkflowChain[]>;
  };
  clipper: {
    clipUrl: (url: string, summarize?: boolean) => Promise<ClippedContentResult>;
  };
  templates: {
    list: () => Promise<PromptTemplate[]>;
    save: (template: { id?: string; title: string; prompt: string; category?: string }) => Promise<PromptTemplate[]>;
    delete: (id: string) => Promise<PromptTemplate[]>;
  };
  trash: {
    list: () => Promise<TrashItem[]>;
    restore: (trashId: string) => Promise<{
      ok: boolean;
      kind?: TrashItemKind;
      restoredId?: string;
      items: TrashItem[];
      error?: string;
    }>;
    deletePermanent: (trashId: string) => Promise<TrashItem[]>;
    empty: () => Promise<TrashItem[]>;
  };
  hud: {
    toggle: () => Promise<void>;
    hide: () => Promise<void>;
    openMain: () => Promise<void>;
  };
  recorder: {
    recordSession: (url: string) => Promise<{
      ok: boolean;
      steps: RecordedBrowserStep[];
      summaryMarkdown: string;
      error?: string;
    }>;
  };
  bgTasks: {
    list: () => Promise<BackgroundTaskInfo[]>;
    start: (command: string, label?: string) => Promise<BackgroundTaskInfo>;
    getOutput: (taskId: string) => Promise<{ ok: boolean; task?: BackgroundTaskInfo; output: string; error?: string }>;
    sendInput: (taskId: string, input: string) => Promise<{ ok: boolean; error?: string }>;
    kill: (taskId: string) => Promise<{ ok: boolean; task?: BackgroundTaskInfo; error?: string }>;
    clearFinished: () => Promise<BackgroundTaskInfo[]>;
    onUpdated: (cb: (tasks: BackgroundTaskInfo[]) => void) => () => void;
  };
  swarm: {
    getState: () => Promise<SwarmState>;
    postMessage: (sender: string, text: string) => Promise<SwarmState>;
    mergeWorker: (workerId: string) => Promise<{ ok: boolean; message: string; state: SwarmState }>;
    discardWorker: (workerId: string) => Promise<{ ok: boolean; message: string; state: SwarmState }>;
    clear: () => Promise<SwarmState>;
    onUpdated: (cb: (state: SwarmState) => void) => () => void;
  };
  app: {
    getVersion: () => Promise<string>;
    checkForUpdate: () => Promise<UpdateCheckResult>;
    getUpdateStatus: () => Promise<UpdateStatus>;
    downloadAndInstallUpdate: (downloadUrl: string, expectedSha256?: string) => Promise<{ ok: boolean; error?: string }>;
    installDownloadedUpdate: () => Promise<{ ok: boolean; error?: string }>;
    onUpdateProgress: (cb: (progress: { percent: number; status: string }) => void) => () => void;
    onUpdateStatus: (cb: (status: UpdateStatus) => void) => () => void;
    onOpenBrowserUrl: (cb: (url: string) => void) => () => void;
    onVoiceToggle: (cb: () => void) => () => void;
    onContextOpen: (cb: (payload: { path: string; kind: 'file' | 'directory' }) => void) => () => void;
    setContextMenuEnabled: (enabled: boolean) => Promise<{ ok: boolean; enabled: boolean; error?: string }>;
    getContextMenuEnabled: () => Promise<boolean>;
    openExternal: (url: string) => Promise<void>;
  };
  assistant: {
    send: (params: {
      chatId: string;
      prompt: string;
      personaId: string;
      modelProfileId: string;
      mode?: AgentMode;
      attachments?: ChatAttachment[];
    }) => Promise<void>;
    regenerate: (chatId: string, personaId: string, modelProfileId: string) => Promise<void>;
    stop: (chatId: string) => Promise<void>;
    approveAction: (approvalId: string, decision: ApprovalDecision) => Promise<void>;
    approvePlan: (chatId: string) => Promise<void>;
    resume: (chatId: string) => Promise<void>;
    revertFileChange: (chatId: string, changeId: string) => Promise<ChatSession>;
    undoTurn: (chatId: string, userMessageId?: string) => Promise<UndoTurnResult>;
    compactChat: (chatId: string) => Promise<ChatSession>;
    continueInNewChat: (chatId: string) => Promise<ChatSession>;
    onEvent: (cb: (event: ChatStreamEvent) => void) => () => void;
  };
}
