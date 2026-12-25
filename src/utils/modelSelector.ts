import type { AnddySettings, ModelPoolEntry, ModelProfile, ModelRole } from '../../shared/types';

export const NON_CHAT_MODEL_RE =
  /(whisper|tts|playai|audio|speech|transcrib|moderation|guard|shield|embed|rerank|bge-|e5-|flux|sdxl|stable-diffusion|imagen|dall-e|gpt-image|ideogram|recraft|video|svd|sora|veo)/i;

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
  return '';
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
