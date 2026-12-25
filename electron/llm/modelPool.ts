import type { AgentMode, ModelHealthStatus, ModelPoolEntry, ModelProfile, ModelRole } from '../../shared/types';
import { listModels, streamCompletion } from './client';

export function estimateModelContextWindow(modelId: string): number {
  const id = modelId.toLowerCase();
  if (/(gemini-2\.5|gemini-2\.0|gemini-1\.5|gemini-3)/i.test(id)) return 1_000_000;
  if (/(gpt-4\.1|gpt-5)/i.test(id)) return 1_000_000;
  if (/(claude|maverick|scout)/i.test(id)) return 200_000;
  if (/(nemotron-3|ultra|deepseek-r1|deepseek-v3|qwen2\.5|qwen3|llama-3\.1|llama-3\.3|gpt-4o|o1|o3|o4|mistral-large|codestral)/i.test(id)) {
    return 128_000;
  }
  if (/(32k|llama-3\.2)/i.test(id)) return 32_000;
  if (/(gemma|phi-3|8k|7b|8b)/i.test(id)) return 32_000;
  return 128_000;
}

export function classifyModelRole(modelId: string): ModelRole {
  const id = modelId.toLowerCase();
  if (/(whisper|tts|playai|speech|transcrib|parakeet|canary[-_]?1b|cosyvoice|kokoro)/i.test(id)) return 'audio';
  if (/(moderation|llama[-_]?guard|shieldgemma|nemoguard|prompt[-_]?guard)/i.test(id)) return 'moderation';
  if (/(embed|rerank|bge-|e5-|nv-embed|text-embedding)/i.test(id)) return 'embed';
  if (/(flux|sdxl|stable-diffusion|imagen|dall-e|gpt-image|ideogram|recraft)/i.test(id)) return 'image';
  if (/(-vl|vision|pixtral|llava|neva|paligemma|internvl|qwen2.*vl|phi-.*vision|vlm)/i.test(id)) return 'vision';
  if (/(coder|codestral|starcoder|codegemma|codellama|devstral|deepseek-coder|codeqwen)/i.test(id)) return 'coder';
  if (/(deepseek-r1|r1-|reasoner|thinking|qwq|o1\b|o3\b|o4\b|ultra|550b|405b|671b|253b|235b|nemotron-3)/i.test(id)) {
    return 'reasoning';
  }
  if (/(mini|flash|nano|haiku|instant|turbo|\b1b\b|\b3b\b|\b4b\b|\b7b\b|\b8b\b|\b9b\b)/i.test(id)) return 'fast';
  return 'general';
}

export function describeModelCapabilities(
  modelId: string,
  role: ModelRole,
): { capabilities: string[]; description: string } {
  const id = modelId.toLowerCase();
  const caps: string[] = [];

  if (role === 'audio') {
    caps.push('Speech / Audio', 'Voice STT/TTS');
    return { capabilities: caps, description: 'Audio transcription or speech synthesis utility model.' };
  }
  if (role === 'moderation') {
    caps.push('Safety Guard');
    return { capabilities: caps, description: 'Content moderation & safety classifier model.' };
  }
  if (role === 'embed') {
    caps.push('Embeddings', 'RAG Search');
    return { capabilities: caps, description: 'Semantic vector search & document retrieval.' };
  }
  if (role === 'image') {
    caps.push('Image Gen');
    return { capabilities: caps, description: 'Generates images from text prompts.' };
  }
  if (role === 'vision' || /(-vl|vision|pixtral|llava|neva)/i.test(id)) {
    caps.push('Vision / OCR', 'Image Analysis');
  }
  if (role === 'coder' || /(coder|codestral|starcoder|devstral)/i.test(id)) {
    caps.push('Coding', 'Debugging', 'Refactoring');
  }
  if (role === 'reasoning' || /(deepseek-r1|reasoner|thinking|ultra|qwq|o1\b|o3\b|o4\b)/i.test(id)) {
    caps.push('Deep Reasoning', 'Planning');
  }
  if (role === 'fast' || /(mini|flash|nano|haiku|turbo|instant|\b[134789]b\b)/i.test(id)) {
    caps.push('Fast Reply', 'Low Latency');
  }
  if (/(instruct|chat|gpt|claude|gemini|llama|qwen|mistral|gemma|nemotron)/i.test(id) && role !== 'vision') {
    caps.push('Chat');
  }
  if (/(128k|200k|ultra|gemini-2\.5|gpt-4\.1|claude|llama-3\.1|llama-3\.3|nemotron-3|qwen2\.5)/i.test(id)) {
    caps.push('Long Context');
  }
  if (caps.length === 0) caps.push('Chat', 'General');

  const descMap: Record<ModelRole, string> = {
    reasoning: 'Best for architecture, complex debugging, and multi-step planning.',
    coder: 'Best for writing, reviewing, and fixing code/scripts.',
    vision: 'Reads screenshots, charts, UI layouts, and OCR text.',
    fast: 'Best for quick Q&A, summaries, and lightweight checks.',
    general: 'Balanced general-purpose chat and assistant tasks.',
    image: 'Generates images from text prompts.',
    embed: 'Semantic vector search & document retrieval.',
    audio: 'Audio transcription or speech synthesis utility model.',
    moderation: 'Content moderation & safety classifier model.',
  };
  return {
    capabilities: Array.from(new Set(caps)),
    description: descMap[role],
  };
}

export function isChatCompatibleRole(role: ModelRole): boolean {
  return role === 'general' || role === 'reasoning' || role === 'coder' || role === 'fast' || role === 'vision';
}

export function isChatCapableProfile(profile?: ModelProfile | null): boolean {
  if (!profile) return false;
  if (profile.capability === 'audio' || profile.capability === 'image' || profile.capability === 'video') {
    return false;
  }
  return isChatCompatibleRole(classifyModelRole(profile.model || ''));
}

export function resolveChatSafeProfile(
  settings: { profiles: ModelProfile[]; activeProfileId: string; modelPool?: ModelPoolEntry[] },
  preferredId?: string,
): ModelProfile {
  const byId = (id?: string) => (id ? settings.profiles.find((p) => p.id === id) : undefined);
  const hasAnyReadyChat = settings.profiles.some((p) => isChatCapableProfile(p) && hasProfileCredentials(p));

  const preferred = byId(preferredId) ?? byId(settings.activeProfileId);
  if (isChatCapableProfile(preferred) && (hasProfileCredentials(preferred!) || !hasAnyReadyChat)) {
    return preferred!;
  }

  const readyChat = settings.profiles.find((p) => isChatCapableProfile(p) && hasProfileCredentials(p));
  if (readyChat) return readyChat;

  for (const entry of settings.modelPool ?? []) {
    if (!isChatCompatibleRole(entry.role) || entry.healthStatus === 'no_access') continue;
    const built = buildProfileFromPoolEntry(entry, settings.profiles, settings.profiles[0]);
    if (hasProfileCredentials(built)) return built;
  }

  const anyChat = settings.profiles.find((p) => isChatCapableProfile(p));
  return anyChat ?? preferred ?? settings.profiles[0];
}

export function countPoolByRole(entries: ModelPoolEntry[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of entries) {
    counts[e.role] = (counts[e.role] ?? 0) + 1;
  }
  return counts;
}

export async function syncModelPoolFromProfile(
  profile: ModelProfile,
  existingPool: ModelPoolEntry[] = [],
): Promise<{ ok: boolean; entries: ModelPoolEntry[]; counts: Record<string, number>; error?: string }> {
  const res = await listModels(profile);
  if (!res.ok) {
    return { ok: false, entries: [], counts: {}, error: res.error || 'Failed to fetch models.' };
  }
  const baseKey = profile.baseUrl.trim().toLowerCase().replace(/\/+$/, '');
  const prevByKey = new Map<string, ModelPoolEntry>();
  for (const prev of existingPool) {
    const pKey = `${prev.baseUrl.trim().toLowerCase().replace(/\/+$/, '')}::${prev.id.toLowerCase()}`;
    prevByKey.set(pKey, prev);
  }
  const now = Date.now();
  const entries: ModelPoolEntry[] = res.models.map((id) => {
    const role = classifyModelRole(id);
    const meta = describeModelCapabilities(id, role);
    const prev = prevByKey.get(`${baseKey}::${id.toLowerCase()}`);
    return {
      id,
      role,
      baseUrl: profile.baseUrl,
      protocol: profile.protocol,
      sourceProfileId: profile.id,
      discoveredAt: now,
      capabilities: meta.capabilities,
      description: meta.description,
      contextWindow: estimateModelContextWindow(id),
      healthStatus: prev?.healthStatus ?? 'unknown',
      latencyMs: prev?.latencyMs,
      healthError: prev?.healthError,
      lastCheckedAt: prev?.lastCheckedAt,
    };
  });
  return {
    ok: true,
    entries,
    counts: countPoolByRole(entries),
  };
}

export async function syncAllConfiguredModelPools(
  profiles: ModelProfile[],
  existingPool: ModelPoolEntry[] = [],
): Promise<{
  ok: boolean;
  entries: ModelPoolEntry[];
  counts: Record<string, number>;
  syncedProviders: number;
  errors: string[];
}> {
  const norm = (u: string) => (u || '').trim().toLowerCase().replace(/\/+$/, '');
  const seedsByBase = new Map<string, ModelProfile>();

  for (const p of profiles) {
    if (!p.apiKey?.trim()) continue;
    if (p.capability === 'image' || p.capability === 'video') continue;
    const baseKey = norm(p.baseUrl);
    if (!baseKey || baseKey.includes('/v1/genai')) continue;
    const current = seedsByBase.get(baseKey);
    if (!current) {
      seedsByBase.set(baseKey, p);
    } else if (current.capability === 'audio' && p.capability !== 'audio') {
      // Prefer a non-audio (text/vision) profile as the seed when available
      seedsByBase.set(baseKey, p);
    }
  }

  const seeds = Array.from(seedsByBase.entries());
  if (seeds.length === 0) {
    return {
      ok: false,
      entries: [...existingPool],
      counts: countPoolByRole(existingPool),
      syncedProviders: 0,
      errors: ['No configured API keys found.'],
    };
  }

  const results = await Promise.allSettled(
    seeds.map(async ([baseKey, seed]) => {
      const res = await syncModelPoolFromProfile(seed, existingPool);
      return { baseKey, seed, res };
    }),
  );

  const succeededBases = new Set<string>();
  const freshEntries: ModelPoolEntry[] = [];
  const errors: string[] = [];
  let syncedProviders = 0;

  for (const settled of results) {
    if (settled.status === 'rejected') {
      errors.push(settled.reason instanceof Error ? settled.reason.message : String(settled.reason));
      continue;
    }
    const { baseKey, seed, res } = settled.value;
    if (res.ok && res.entries.length > 0) {
      succeededBases.add(baseKey);
      freshEntries.push(...res.entries);
      syncedProviders += 1;
    } else if (res.error) {
      errors.push(`${seed.name}: ${res.error}`);
    }
  }

  // Keep previous entries for endpoints that weren't successfully refreshed so transient errors don't wipe them
  const preserved = existingPool.filter((e) => !succeededBases.has(norm(e.baseUrl)));
  const dedup = new Map<string, ModelPoolEntry>();
  for (const entry of [...preserved, ...freshEntries]) {
    dedup.set(`${norm(entry.baseUrl)}::${entry.id.toLowerCase()}`, entry);
  }
  const merged = Array.from(dedup.values());

  return {
    ok: syncedProviders > 0 || merged.length > 0,
    entries: merged,
    counts: countPoolByRole(merged),
    syncedProviders,
    errors,
  };
}

export function detectDesiredRole(params: {
  prompt: string;
  mode: AgentMode;
  hasImages: boolean;
}): ModelRole | null {
  if (params.hasImages) return 'vision';
  const p = params.prompt.toLowerCase();
  if (
    /\b(code|bug|fix|typescript|javascript|python|react|electron|css|html|function|error|compile|build|test|api|sql|regex|refactor|script)\b/i.test(p) ||
    /(কোড|বাগ|ফিক্স|এরর|বিল্ড|ফাংশন|টাইপস্ক্রিপ্ট|স্ক্রিপ্ট)/.test(p)
  ) {
    return 'coder';
  }
  if (
    params.mode === 'plan' ||
    params.mode === 'goal' ||
    /\b(architect|plan|design|analyze|compare|deep|strategy|debug|root cause|why does|pros and cons)\b/i.test(p) ||
    /(প্ল্যান|আর্কিটেকচার|বিশ্লেষণ|তুলনা|কেন হচ্ছে)/.test(p)
  ) {
    return 'reasoning';
  }
  if (params.mode === 'ask' && p.length < 180) {
    return 'fast';
  }
  return null;
}

export function buildProfileFromPoolEntry(
  entry: ModelPoolEntry,
  allProfiles: ModelProfile[],
  fallback: ModelProfile,
): ModelProfile {
  const source =
    allProfiles.find((p) => p.id === entry.sourceProfileId) ??
    allProfiles.find((p) => p.baseUrl.trim().toLowerCase() === entry.baseUrl.trim().toLowerCase() && p.apiKey.trim()) ??
    allProfiles.find((p) => p.baseUrl.toLowerCase().includes('nvidia.com') && entry.baseUrl.toLowerCase().includes('nvidia.com') && p.apiKey.trim()) ??
    fallback;
  const isNvidiaImage = entry.role === 'image' && entry.baseUrl.toLowerCase().includes('nvidia.com');
  return {
    ...source,
    id: `pool:${entry.id}`,
    name: `${entry.id.split('/').pop() || entry.id} [${entry.role}]`,
    protocol: isNvidiaImage ? 'openai-compatible' : entry.protocol,
    baseUrl: isNvidiaImage ? 'https://ai.api.nvidia.com/v1/genai' : entry.baseUrl,
    model: entry.id,
    capability: entry.role === 'vision' ? 'vision' : entry.role === 'image' ? 'image' : 'text',
    extraBody: entry.role === 'reasoning' ? source.extraBody : undefined,
  };
}

const VALID_ROLE_KEYWORDS = new Set<ModelRole>(['reasoning', 'coder', 'vision', 'image', 'fast', 'general', 'embed']);

function hasProfileCredentials(p: ModelProfile): boolean {
  return Boolean(p.apiKey?.trim()) || p.baseUrl.includes('localhost') || p.baseUrl.includes('127.0.0.1');
}

function inferRoleFromHint(hint?: string): ModelRole | undefined {
  if (!hint) return undefined;
  const h = hint.trim().toLowerCase();
  if (VALID_ROLE_KEYWORDS.has(h as ModelRole)) return h as ModelRole;
  if (/(flux|sdxl|stable-diffusion|imagen|dall-e|image\s*gen|\bimg\b|image)/i.test(h)) return 'image';
  if (/(coder|codestral|starcoder|devstral|coding|engineer|programmer|\bcode\b)/i.test(h)) return 'coder';
  if (/(vision|vlm|ocr|screenshot|pixtral|llava|neva)/i.test(h)) return 'vision';
  if (/(reason|deepseek-r1|architect|planner|plan|critic|review|thinking|ultra)/i.test(h)) return 'reasoning';
  if (/(fast|mini|flash|nano|quick|research)/i.test(h)) return 'fast';
  return undefined;
}

function rankPoolCandidates(
  candidates: ModelPoolEntry[],
  priorityIds: string[],
): ModelPoolEntry[] {
  return [...candidates].sort((a, b) => {
    const pa = priorityIds.indexOf(a.id);
    const pb = priorityIds.indexOf(b.id);
    if (pa !== -1 || pb !== -1) return (pa === -1 ? 999 : pa) - (pb === -1 ? 999 : pb);
    const ha = a.healthStatus === 'live' ? 0 : a.healthStatus === 'rate_limited' ? 2 : 1;
    const hb = b.healthStatus === 'live' ? 0 : b.healthStatus === 'rate_limited' ? 2 : 1;
    if (ha !== hb) return ha - hb;
    return (a.latencyMs ?? 99999) - (b.latencyMs ?? 99999);
  });
}

export function resolveModelProfileByHint(params: {
  hint?: string;
  preferredRole?: ModelRole;
  allProfiles: ModelProfile[];
  pool: ModelPoolEntry[];
  activeProfile: ModelProfile;
  priorityIds?: string[];
  cooldownMap?: Map<string, number>;
  excludeModels?: Set<string>;
}): ModelProfile | null {
  const { hint, allProfiles, pool, activeProfile, cooldownMap, excludeModels } = params;
  const priorityIds = params.priorityIds ?? [];
  const normHint = (hint || '').trim().toLowerCase();
  const effectiveRole = params.preferredRole ?? inferRoleFromHint(normHint);
  const now = Date.now();

  const isAllowed = (modelId: string) => {
    const low = modelId.toLowerCase();
    if (excludeModels?.has(low)) return false;
    const cd = cooldownMap?.get(low) ?? 0;
    return cd <= now;
  };

  // 1. Direct match inside configured settings.profiles
  if (normHint) {
    const profMatches = allProfiles.filter(
      (p) =>
        hasProfileCredentials(p) &&
        isAllowed(p.model) &&
        (p.name.toLowerCase().includes(normHint) || p.model.toLowerCase().includes(normHint)),
    );
    if (profMatches[0]) return profMatches[0];
  }

  // 2. Direct match inside synced modelPool (by exact/substring id or role keyword)
  if (normHint && pool.length > 0) {
    const directPool = pool.filter(
      (e) =>
        e.healthStatus !== 'no_access' &&
        isAllowed(e.id) &&
        (e.id.toLowerCase() === normHint || e.id.toLowerCase().includes(normHint)),
    );
    const rankedDirect = rankPoolCandidates(directPool, priorityIds);
    if (rankedDirect[0]) {
      return buildProfileFromPoolEntry(rankedDirect[0], allProfiles, activeProfile);
    }
  }

  // 3. Role-based match across configured profiles & pooled models
  if (effectiveRole) {
    const roleProfileMatch = allProfiles.find((p) => {
      if (!hasProfileCredentials(p) || !isAllowed(p.model)) return false;
      if (effectiveRole === 'image') return p.capability === 'image';
      if (effectiveRole === 'vision') return p.capability === 'vision' || classifyModelRole(p.model) === 'vision';
      return (p.capability ?? 'text') === 'text' && classifyModelRole(p.model) === effectiveRole;
    });
    if (roleProfileMatch) return roleProfileMatch;

    const rolePool = pool.filter(
      (e) => e.role === effectiveRole && e.healthStatus !== 'no_access' && isAllowed(e.id),
    );
    const rankedRole = rankPoolCandidates(rolePool, priorityIds);
    if (rankedRole[0]) {
      return buildProfileFromPoolEntry(rankedRole[0], allProfiles, activeProfile);
    }
  }

  // 4. Special single-key NVIDIA Image fallback: synthesize GenAI FLUX profile using existing NVIDIA key
  if (effectiveRole === 'image' || (normHint && /(flux|sdxl|stable-diffusion|image)/i.test(normHint))) {
    const nvSource = allProfiles.find(
      (p) => p.baseUrl.toLowerCase().includes('nvidia.com') && Boolean(p.apiKey?.trim()),
    );
    if (nvSource) {
      return {
        ...nvSource,
        id: 'pool:nvidia-flux-auto',
        name: 'NVIDIA FLUX (Auto)',
        protocol: 'openai-compatible',
        baseUrl: 'https://ai.api.nvidia.com/v1/genai',
        model: 'black-forest-labs/flux.1-dev',
        capability: 'image',
        extraBody: undefined,
      };
    }
  }

  // 5. General fallback for text/reasoning roles when resolving by role (never substitute a text model for a specific blocked vision/image model)
  if (
    effectiveRole &&
    effectiveRole !== 'image' &&
    effectiveRole !== 'vision' &&
    effectiveRole !== 'embed' &&
    (!normHint || VALID_ROLE_KEYWORDS.has(normHint as ModelRole))
  ) {
    const anyChatPool = rankPoolCandidates(
      pool.filter((e) => isChatCompatibleRole(e.role) && e.healthStatus !== 'no_access' && isAllowed(e.id)),
      priorityIds,
    );
    if (anyChatPool[0]) {
      return buildProfileFromPoolEntry(anyChatPool[0], allProfiles, activeProfile);
    }
  }

  return null;
}

export interface CouncilSpecialist {
  roleLabel: string;
  role: ModelRole;
  profile: ModelProfile;
}

export function selectCouncilTeam(params: {
  allProfiles: ModelProfile[];
  pool: ModelPoolEntry[];
  activeProfile: ModelProfile;
  roles?: string[];
  includeImage?: boolean;
  priorityIds?: string[];
  cooldownMap?: Map<string, number>;
  maxSpecialists?: number;
}): {
  specialists: CouncilSpecialist[];
  synthesizer: ModelProfile;
  imageSpecialist?: ModelProfile;
} {
  const maxSpec = Math.max(2, Math.min(5, params.maxSpecialists ?? 3));
  const usedModels = new Set<string>();
  const requested =
    params.roles && params.roles.length > 0
      ? params.roles.slice(0, maxSpec)
      : ['Architect & Planner', 'Engineer / Coder', 'Research & Edge Cases'];

  const inferSpecRole = (label: string, idx: number): ModelRole => {
    const inferred = inferRoleFromHint(label);
    if (inferred && inferred !== 'image' && inferred !== 'embed') return inferred;
    return idx === 0 ? 'reasoning' : idx === 1 ? 'coder' : 'fast';
  };

  const specialists: CouncilSpecialist[] = [];
  for (let i = 0; i < requested.length; i++) {
    const roleLabel = requested[i].trim() || `Specialist ${i + 1}`;
    const role = inferSpecRole(roleLabel, i);
    const chosen =
      resolveModelProfileByHint({
        preferredRole: role,
        allProfiles: params.allProfiles,
        pool: params.pool,
        activeProfile: params.activeProfile,
        priorityIds: params.priorityIds,
        cooldownMap: params.cooldownMap,
        excludeModels: usedModels,
      }) ??
      resolveModelProfileByHint({
        preferredRole: 'general',
        allProfiles: params.allProfiles,
        pool: params.pool,
        activeProfile: params.activeProfile,
        priorityIds: params.priorityIds,
        cooldownMap: params.cooldownMap,
        excludeModels: usedModels,
      }) ??
      params.activeProfile;
    usedModels.add(chosen.model.toLowerCase());
    specialists.push({ roleLabel, role, profile: chosen });
  }

  const synthesizer =
    resolveModelProfileByHint({
      preferredRole: 'reasoning',
      allProfiles: params.allProfiles,
      pool: params.pool,
      activeProfile: params.activeProfile,
      priorityIds: params.priorityIds,
      cooldownMap: params.cooldownMap,
      excludeModels: usedModels,
    }) ??
    resolveModelProfileByHint({
      preferredRole: 'general',
      allProfiles: params.allProfiles,
      pool: params.pool,
      activeProfile: params.activeProfile,
      priorityIds: params.priorityIds,
      cooldownMap: params.cooldownMap,
      excludeModels: usedModels,
    }) ??
    params.activeProfile;

  const imageSpecialist = params.includeImage
    ? resolveModelProfileByHint({
        preferredRole: 'image',
        allProfiles: params.allProfiles,
        pool: params.pool,
        activeProfile: params.activeProfile,
        priorityIds: params.priorityIds,
        cooldownMap: params.cooldownMap,
      }) ?? undefined
    : undefined;

  return { specialists, synthesizer, imageSpecialist };
}

export function buildPoolRosterSummary(params: {
  allProfiles: ModelProfile[];
  pool: ModelPoolEntry[];
  activeProfile: ModelProfile;
}): string {
  const lines: string[] = [];
  lines.push('Configured Profiles:');
  for (const p of params.allProfiles) {
    const ready = hasProfileCredentials(p) ? 'READY' : 'NO_KEY';
    lines.push(`- ${p.name} [${p.capability || 'text'}] (${p.model}) ${ready}`);
  }
  if (params.pool.length > 0) {
    const roleOrder: ModelRole[] = ['reasoning', 'coder', 'vision', 'image', 'fast', 'general'];
    const roleLines: string[] = [];
    for (const r of roleOrder) {
      const items = rankPoolCandidates(
        params.pool.filter((e) => e.role === r && e.healthStatus !== 'no_access'),
        [],
      );
      if (items.length === 0) continue;
      const top = items
        .slice(0, 3)
        .map((e) => `${e.id}${e.healthStatus === 'live' ? ' [live]' : ''}`)
        .join(', ');
      roleLines.push(`- ${r} (${items.length}): ${top}`);
    }
    if (roleLines.length > 0) {
      lines.push(`\nStandby Pool (${params.pool.length} models connected via same API key):`);
      lines.push(...roleLines);
    }
  }
  return lines.join('\n');
}

export async function probeModelPoolHealth(params: {
  entries: ModelPoolEntry[];
  allProfiles: ModelProfile[];
  limit?: number;
}): Promise<{ entries: ModelPoolEntry[]; liveCount: number; checkedCount: number }> {
  const maxProbe = Math.max(1, Math.min(200, params.limit ?? 40));
  const updated = params.entries.map((e) => ({ ...e }));
  const targets = updated
    .map((e, idx) => ({ e, idx }))
    .filter(({ e }) => isChatCompatibleRole(e.role))
    .sort((a, b) => {
      const aUnk = !a.e.healthStatus || a.e.healthStatus === 'unknown' ? 0 : 1;
      const bUnk = !b.e.healthStatus || b.e.healthStatus === 'unknown' ? 0 : 1;
      return aUnk - bUnk;
    })
    .slice(0, maxProbe);

  const fallbackProfile = params.allProfiles[0];
  let liveCount = 0;

  for (let i = 0; i < targets.length; i += 4) {
    const batch = targets.slice(i, i + 4);
    await Promise.all(
      batch.map(async ({ e, idx }) => {
        if (!fallbackProfile) return;
        const prof = buildProfileFromPoolEntry(e, params.allProfiles, fallbackProfile);
        const started = Date.now();
        let status: ModelHealthStatus = 'error';
        let healthError: string | undefined;
        try {
          await streamCompletion(
            { ...prof, maxTokens: 8, temperature: 0 },
            { messages: [{ role: 'user', content: 'hi' }], thinkingEffort: 'off' },
            {},
            AbortSignal.timeout(9000),
          );
          status = 'live';
          liveCount += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          healthError = msg.slice(0, 120);
          if (/\b429\b|rate limit/i.test(msg)) status = 'rate_limited';
          else if (/\b(401|403|404)\b|unauthorized|forbidden|not found|access/i.test(msg)) status = 'no_access';
          else status = 'error';
        }
        updated[idx] = {
          ...updated[idx],
          healthStatus: status,
          latencyMs: Date.now() - started,
          lastCheckedAt: Date.now(),
          healthError,
        };
      }),
    );
  }

  return { entries: updated, liveCount, checkedCount: targets.length };
}

export function pickRoutedProfile(params: {
  prompt: string;
  mode: AgentMode;
  hasImages: boolean;
  activeProfile: ModelProfile;
  allProfiles: ModelProfile[];
  pool: ModelPoolEntry[];
  priorityIds?: string[];
  cooldownMap?: Map<string, number>;
  roleAssignments?: {
    research?: string;
    coder?: string;
    vision?: string;
  };
}): { profile: ModelProfile; reason?: string } {
  const desired = detectDesiredRole(params);
  if (!desired) return { profile: params.activeProfile };

  const now = Date.now();
  const isAvailable = (modelId: string) => {
    const cd = params.cooldownMap?.get(modelId.toLowerCase()) ?? 0;
    return cd <= now;
  };

  // Prefer explicit user role pin if configured, has credentials, and not cooling down
  const pinnedId =
    desired === 'coder'
      ? params.roleAssignments?.coder
      : desired === 'vision'
        ? params.roleAssignments?.vision
        : desired === 'reasoning'
          ? params.roleAssignments?.research
          : undefined;
  if (pinnedId && pinnedId !== params.activeProfile.id) {
    const pinned = params.allProfiles.find((p) => p.id === pinnedId);
    if (
      pinned &&
      isAvailable(pinned.model) &&
      (pinned.apiKey?.trim() || pinned.baseUrl.includes('localhost') || pinned.baseUrl.includes('127.0.0.1'))
    ) {
      return { profile: pinned, reason: `${desired} → ${pinned.model}` };
    }
  }

  // Only auto-switch within pool when active profile isn't already the desired role (or is cooling down)
  const activeRole = classifyModelRole(params.activeProfile.model);
  if (activeRole === desired && isAvailable(params.activeProfile.model)) {
    return { profile: params.activeProfile };
  }

  const priorityOrder = params.priorityIds ?? [];
  const candidates = params.pool
    .filter(
      (e) =>
        e.role === desired &&
        e.id !== params.activeProfile.model &&
        e.healthStatus !== 'no_access' &&
        isAvailable(e.id) &&
        e.baseUrl.trim().toLowerCase() === params.activeProfile.baseUrl.trim().toLowerCase(),
    )
    .sort((a, b) => {
      const pa = priorityOrder.indexOf(a.id);
      const pb = priorityOrder.indexOf(b.id);
      if (pa !== -1 || pb !== -1) return (pa === -1 ? 999 : pa) - (pb === -1 ? 999 : pb);
      const ha = a.healthStatus === 'live' ? 0 : 1;
      const hb = b.healthStatus === 'live' ? 0 : 1;
      if (ha !== hb) return ha - hb;
      return (a.latencyMs ?? 99999) - (b.latencyMs ?? 99999);
    });

  if (candidates[0]) {
    return {
      profile: buildProfileFromPoolEntry(candidates[0], params.allProfiles, params.activeProfile),
      reason: `${desired} → ${candidates[0].id}`,
    };
  }

  return { profile: params.activeProfile };
}
