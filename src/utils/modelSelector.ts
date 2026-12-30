import type { AnddySettings, ModelHealthStatus, ModelPoolEntry, ModelProfile, ModelRole } from '../../shared/types';

export const NON_CHAT_MODEL_RE =
  /(whisper|tts|playai|audio|speech|transcrib|moderation|guard|shield|embed|rerank|bge-|e5-|flux|sdxl|stable-diffusion|imagen|dall-e|gpt-image|ideogram|recraft|image[-_]?generation|flash[-_]?image|nano[-_]?banana|video|svd|sora|veo|gliner|\bpii\b|detector|synthetic[-_]?video|classifier|page[-_]?elements|table[-_]?structure|graphic[-_]?elements|reward|retriever|nemotron[-_]?parse|docling|\baqa\b)/i;

const CHAT_ROLES = new Set<ModelRole>(['general', 'reasoning', 'coder', 'fast', 'vision']);

const ROLE_ORDER: Record<string, number> = {
  reasoning: 0,
  coder: 1,
  vision: 2,
  general: 3,
  fast: 4,
};

export function hasProfileCredentials(p: ModelProfile): boolean {
  return Boolean(p.apiKey?.trim()) || /localhost|127\.0\.0\.1/i.test(p.baseUrl || '');
}

export function isChatUsableProfile(p: ModelProfile): boolean {
  if (p.capability === 'audio' || p.capability === 'image' || p.capability === 'video') {
    return false;
  }
  if (NON_CHAT_MODEL_RE.test(p.model || '')) {
    return false;
  }
  return true;
}

export function normalizeEndpointKey(baseUrl: string): string {
  return (baseUrl || '').trim().toLowerCase().replace(/\/+$/, '');
}

export function getConfiguredEndpointSet(profiles: ModelProfile[]): Set<string> {
  const out = new Set<string>();
  for (const p of profiles) {
    if (hasProfileCredentials(p)) {
      const key = normalizeEndpointKey(p.baseUrl);
      if (key) out.add(key);
    }
  }
  return out;
}

export function isSelectableChatPoolEntry(
  entry: ModelPoolEntry,
  configuredEndpoints: Set<string>,
): boolean {
  if (!CHAT_ROLES.has(entry.role)) return false;
  if (entry.healthStatus === 'no_access') return false;
  if (NON_CHAT_MODEL_RE.test(entry.id || '')) return false;
  const key = normalizeEndpointKey(entry.baseUrl);
  if (!key) return false;
  if (configuredEndpoints.has(key)) return true;
  if (key.includes('nvidia.com')) {
    for (const ep of configuredEndpoints) {
      if (ep.includes('nvidia.com')) return true;
    }
  }
  return false;
}

export function getProviderLabel(baseUrl: string): string {
  const norm = normalizeEndpointKey(baseUrl);
  if (!norm) return 'Custom';
  if (norm.includes('nvidia.com')) return 'NVIDIA';
  if (norm.includes('groq.com')) return 'Groq';
  if (norm.includes('generativelanguage.googleapis.com')) return 'Gemini';
  if (norm.includes('openai.com')) return 'OpenAI';
  if (norm.includes('anthropic.com')) return 'Anthropic';
  if (norm.includes('openrouter.ai')) return 'OpenRouter';
  if (norm.includes('deepseek.com')) return 'DeepSeek';
  if (/localhost|127\.0\.0\.1/.test(norm)) return 'Local';
  try {
    const host = new URL(norm.startsWith('http') ? norm : `https://${norm}`).hostname;
    return host.replace(/^(api|www)\./i, '') || 'Custom';
  } catch {
    return 'Custom';
  }
}

export function formatModelShortName(modelId: string): string {
  const trimmed = (modelId || '').trim();
  const idx = trimmed.lastIndexOf('/');
  return idx >= 0 && idx < trimmed.length - 1 ? trimmed.slice(idx + 1) : trimmed;
}

export function formatContextBadge(ctx?: number): string {
  if (!ctx || !Number.isFinite(ctx)) return '';
  if (ctx >= 1_000_000) return `${Math.round(ctx / 100_000) / 10}M`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}k`;
  return String(ctx);
}

export function formatProfilePoolSummary(
  profile: ModelProfile,
  modelPool: ModelPoolEntry[] = [],
): { summary: string; total: number; chat: number; live: number } {
  const isLocal = /localhost|127\.0\.0\.1/i.test(profile.baseUrl || '');
  const hasKey = Boolean(profile.apiKey?.trim());
  if (!hasKey && !isLocal) {
    return { summary: 'No Key', total: 0, chat: 0, live: 0 };
  }
  const ep = normalizeEndpointKey(profile.baseUrl);
  const matching = modelPool.filter((e) => {
    const eEp = normalizeEndpointKey(e.baseUrl);
    return eEp === ep || (ep.includes('nvidia.com') && eEp.includes('nvidia.com'));
  });
  if (matching.length === 0) {
    return { summary: isLocal ? 'Local' : 'Ready · Not synced', total: 0, chat: 0, live: 0 };
  }
  const chat = matching.filter((e) => CHAT_ROLES.has(e.role) && !NON_CHAT_MODEL_RE.test(e.id || '')).length;
  const live = matching.filter((e) => e.healthStatus === 'live').length;
  const parts = [`${matching.length} models`, `${chat} chat`];
  if (live > 0) parts.push(`${live} live`);
  return { summary: parts.join(' · '), total: matching.length, chat, live };
}

const KNOWN_NAME_MODEL_HINTS: Array<{ nameRe: RegExp; modelRe: RegExp; label: string }> = [
  { nameRe: /deepseek\s*r1/i, modelRe: /deepseek[-_]?r1/i, label: 'DeepSeek R1' },
  { nameRe: /qwen\s*2\.5/i, modelRe: /qwen[-_]?2\.5/i, label: 'Qwen 2.5' },
  { nameRe: /nemotron\s*ultra/i, modelRe: /nemotron.*ultra|550b/i, label: 'Nemotron Ultra' },
  { nameRe: /nemotron\s*vl/i, modelRe: /nemotron.*vl/i, label: 'Nemotron VL' },
  { nameRe: /flux\.?1/i, modelRe: /flux/i, label: 'FLUX.1' },
  { nameRe: /whisper/i, modelRe: /whisper/i, label: 'Whisper' },
  { nameRe: /gpt[- ]?4\.1/i, modelRe: /gpt-4\.1/i, label: 'GPT-4.1' },
  { nameRe: /llama\s*3\.2/i, modelRe: /llama[-_]?3\.2/i, label: 'Llama 3.2' },
  { nameRe: /gemini[- ]?2\.5/i, modelRe: /gemini-2\.5/i, label: 'Gemini 2.5' },
  { nameRe: /claude[- ]?sonnet/i, modelRe: /claude.*sonnet/i, label: 'Claude Sonnet' },
];

export function detectProfileNameMismatch(
  name: string,
  modelId: string,
): { impliedLabel: string; actualModel: string } | null {
  const n = (name || '').trim();
  const m = (modelId || '').trim();
  if (!n || !m) return null;
  for (const hint of KNOWN_NAME_MODEL_HINTS) {
    if (hint.nameRe.test(n) && !hint.modelRe.test(m)) {
      return { impliedLabel: hint.label, actualModel: m };
    }
  }
  return null;
}

export function suggestMatchedProfileName(name: string, modelId: string): string {
  const short = formatModelShortName(modelId);
  const parenMatch = name.match(/^(.*?)\s*\([^)]*\)\s*$/);
  if (parenMatch && parenMatch[1].trim()) {
    return `${parenMatch[1].trim()} (${short})`;
  }
  return `${getProviderLabel(modelId)} (${short})`;
}

export function resolveProfileHealthState(
  profile: ModelProfile,
  modelPool: ModelPoolEntry[] = [],
  activeProfileId?: string,
  connectionState?: 'connected' | 'checking' | 'error' | 'unconfigured',
): ModelHealthStatus {
  if (profile.id === activeProfileId) {
    if (connectionState === 'connected') return 'live';
    if (connectionState === 'error') return 'error';
    if (connectionState === 'unconfigured') return 'unknown';
  }
  const ep = normalizeEndpointKey(profile.baseUrl);
  const modelKey = (profile.model || '').trim().toLowerCase();
  const entry = modelPool.find((e) => {
    const eEp = normalizeEndpointKey(e.baseUrl);
    const sameEp = eEp === ep || (ep.includes('nvidia.com') && eEp.includes('nvidia.com'));
    return sameEp && (e.id || '').trim().toLowerCase() === modelKey;
  });
  return entry?.healthStatus ?? 'unknown';
}

export function formatModelSizeSummary(entry: Pick<ModelPoolEntry, 'role' | 'inputLimit' | 'outputLimit' | 'contextWindow' | 'vectorDimensions'>): string {
  const inBadge = formatContextBadge(entry.inputLimit ?? entry.contextWindow);
  const outBadge = formatContextBadge(entry.outputLimit);
  if (entry.role === 'embed') {
    const parts: string[] = [];
    if (inBadge) parts.push(`${inBadge} in`);
    if (entry.vectorDimensions) parts.push(`${entry.vectorDimensions}d`);
    return parts.length > 0 ? parts.join(' · ') : '—';
  }
  if (inBadge && outBadge) return `${inBadge} in / ${outBadge} out`;
  if (inBadge) return `${inBadge} in`;
  if (entry.vectorDimensions) return `${entry.vectorDimensions}d`;
  return '—';
}

export function formatFreeLimitSummary(
  entry: Pick<ModelPoolEntry, 'rateLimitRpm' | 'rateLimitTpm' | 'rateLimitRemainingReq' | 'rateLimitRemainingTok' | 'freeLimitHint'>,
): string {
  const liveParts: string[] = [];
  if (entry.rateLimitRpm) {
    const rem =
      typeof entry.rateLimitRemainingReq === 'number'
        ? ` (${entry.rateLimitRemainingReq} left)`
        : '';
    liveParts.push(`${entry.rateLimitRpm} RPM${rem}`);
  }
  if (entry.rateLimitTpm) {
    const tpmLabel = formatContextBadge(entry.rateLimitTpm) || String(entry.rateLimitTpm);
    liveParts.push(`${tpmLabel} TPM`);
  }
  if (liveParts.length > 0) return liveParts.join(' · ');
  return entry.freeLimitHint?.trim() || '—';
}

export function getRemainingCooldownSec(
  entry: Pick<ModelPoolEntry, 'cooldownUntil'>,
  now = Date.now(),
): number {
  if (!entry.cooldownUntil || entry.cooldownUntil <= now) return 0;
  return Math.max(1, Math.ceil((entry.cooldownUntil - now) / 1000));
}

export function formatLastCheckedAgo(ts?: number, now = Date.now()): string {
  if (!ts || ts <= 0) return '';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function providerOriginKey(baseUrl: string): string {
  const norm = normalizeEndpointKey(baseUrl);
  if (!norm) return '';
  if (norm.includes('nvidia.com')) return 'nvidia.com';
  if (norm.includes('groq.com')) return 'groq.com';
  if (norm.includes('generativelanguage.googleapis.com')) return 'generativelanguage.googleapis.com';
  if (norm.includes('openai.com')) return 'openai.com';
  if (norm.includes('anthropic.com')) return 'anthropic.com';
  if (norm.includes('openrouter.ai')) return 'openrouter.ai';
  if (norm.includes('deepseek.com')) return 'deepseek.com';
  return norm.split('/v1')[0];
}

export function findLargerContextAlternative(
  settings: AnddySettings,
  currentInputLimit: number,
  excludeModelId?: string,
): ModelPoolEntry | null {
  const configured = getConfiguredEndpointSet(settings.profiles ?? []);
  const excludeLow = (excludeModelId || '').toLowerCase();
  const candidates = (settings.modelPool ?? []).filter((e) => {
    if (!isSelectableChatPoolEntry(e, configured)) return false;
    if (e.id.toLowerCase() === excludeLow) return false;
    const limit = e.inputLimit ?? e.contextWindow ?? 0;
    return limit > currentInputLimit * 1.2;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const la = a.inputLimit ?? a.contextWindow ?? 0;
    const lb = b.inputLimit ?? b.contextWindow ?? 0;
    if (lb !== la) return lb - la;
    const ha = a.healthStatus === 'live' ? 0 : 1;
    const hb = b.healthStatus === 'live' ? 0 : 1;
    return ha - hb;
  });
  return candidates[0];
}

export interface TopBarModelChoices {
  readyProfiles: ModelProfile[];
  connectedPoolEntries: ModelPoolEntry[];
  unconfiguredProfiles: ModelProfile[];
  totalConnectedCount: number;
}

export function buildTopBarModelChoices(settings: AnddySettings): TopBarModelChoices {
  const profiles = settings.profiles ?? [];
  const configuredEndpoints = getConfiguredEndpointSet(profiles);

  const readyProfiles = profiles.filter((p) => hasProfileCredentials(p) && isChatUsableProfile(p));
  const unconfiguredProfiles = profiles.filter((p) => !hasProfileCredentials(p) && isChatUsableProfile(p));

  const readyKeys = new Set<string>(
    readyProfiles.map((p) => `${normalizeEndpointKey(p.baseUrl)}::${(p.model || '').trim().toLowerCase()}`),
  );

  const seenPoolKeys = new Set<string>();
  const priorityIds = (settings.modelPriorityIds ?? []).map((id) => id.toLowerCase());

  const filteredPool: ModelPoolEntry[] = [];
  for (const entry of settings.modelPool ?? []) {
    if (!isSelectableChatPoolEntry(entry, configuredEndpoints)) continue;
    const dedupKey = `${normalizeEndpointKey(entry.baseUrl)}::${(entry.id || '').trim().toLowerCase()}`;
    if (readyKeys.has(dedupKey) || seenPoolKeys.has(dedupKey)) continue;
    seenPoolKeys.add(dedupKey);
    filteredPool.push(entry);
  }

  filteredPool.sort((a, b) => {
    const ha = a.healthStatus === 'live' ? 0 : a.healthStatus === 'rate_limited' ? 2 : 1;
    const hb = b.healthStatus === 'live' ? 0 : b.healthStatus === 'rate_limited' ? 2 : 1;
    if (ha !== hb) return ha - hb;

    const pa = priorityIds.indexOf(a.id.toLowerCase());
    const pb = priorityIds.indexOf(b.id.toLowerCase());
    if (pa !== -1 || pb !== -1) {
      return (pa === -1 ? 9999 : pa) - (pb === -1 ? 9999 : pb);
    }

    const ra = ROLE_ORDER[a.role] ?? 5;
    const rb = ROLE_ORDER[b.role] ?? 5;
    if (ra !== rb) return ra - rb;

    return a.id.localeCompare(b.id);
  });

  return {
    readyProfiles,
    connectedPoolEntries: filteredPool,
    unconfiguredProfiles,
    totalConnectedCount: readyProfiles.length + filteredPool.length,
  };
}
