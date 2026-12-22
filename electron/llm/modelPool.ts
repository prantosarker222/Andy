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
  };
  return {
    capabilities: Array.from(new Set(caps)),
    description: descMap[role],
  };
}

export function isChatCompatibleRole(role: ModelRole): boolean {
  return role === 'general' || role === 'reasoning' || role === 'coder' || role === 'fast' || role === 'vision';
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
): Promise<{ ok: boolean; entries: ModelPoolEntry[]; counts: Record<string, number>; error?: string }> {
  const res = await listModels(profile);
  if (!res.ok) {
    return { ok: false, entries: [], counts: {}, error: res.error || 'Failed to fetch models.' };
  }
  const now = Date.now();
  const entries: ModelPoolEntry[] = res.models.map((id) => {
    const role = classifyModelRole(id);
    const meta = describeModelCapabilities(id, role);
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
      healthStatus: 'unknown',
    };
  });
  return {
    ok: true,
    entries,
    counts: countPoolByRole(entries),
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
    fallback;
  return {
    ...source,
    id: `pool:${entry.id}`,
    name: `${entry.id.split('/').pop() || entry.id} [${entry.role}]`,
    protocol: entry.protocol,
    baseUrl: entry.baseUrl,
    model: entry.id,
    capability: entry.role === 'vision' ? 'vision' : entry.role === 'image' ? 'image' : 'text',
    extraBody: entry.role === 'reasoning' ? source.extraBody : undefined,
  };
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
