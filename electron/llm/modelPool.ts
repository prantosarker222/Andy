import type {
  AgentMode,
  ModelAccessTier,
  ModelDiscoveredMeta,
  ModelHealthStatus,
  ModelMetadataSource,
  ModelPoolEntry,
  ModelProfile,
  ModelRole,
} from '../../shared/types';
import { listModels, streamCompletion } from './client';

function cleanApiKey(raw: string): string {
  if (!raw) return '';
  let key = raw.replace(/[\r\n]+/g, '').trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  return key.replace(/^bearer\s+/i, '').trim();
}

export function estimateModelContextWindow(modelId: string): number {
  const id = modelId.toLowerCase();
  if (/gemini-(?:1\.5|2\.0|2\.5|[3-9])/i.test(id)) return 1_000_000;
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
  if (
    /(gliner|\bpii\b|detector|synthetic[-_]?video|classifier|page[-_]?elements|table[-_]?structure|graphic[-_]?elements|reward|retriever|nemotron[-_]?parse|docling|\baqa\b)/i.test(
      id,
    )
  ) {
    return 'extractor';
  }
  if (/(flux|sdxl|stable-diffusion|imagen|dall-e|gpt-image|ideogram|recraft|image[-_]?generation|flash[-_]?image|nano[-_]?banana)/i.test(id)) return 'image';
  if (/(-vl|vision|pixtral|llava|neva|paligemma|internvl|qwen2.*vl|phi-.*vision|vlm)/i.test(id)) return 'vision';
  if (/(coder|codestral|starcoder|codegemma|codellama|devstral|deepseek-coder|codeqwen)/i.test(id)) return 'coder';
  if (
    /(deepseek-r1|r1-|reasoner|thinking|qwq|o1\b|o3\b|o4\b|ultra|550b|405b|671b|253b|235b|nemotron-3|kimi[-_]?k[23]|moonshotai\/kimi|gemini-2\.5-pro|gemini-[3-9](?!.*(?:flash|lite|nano|image|tts)))/i.test(
      id,
    )
  ) {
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
  if (role === 'extractor') {
    caps.push('Extraction / Detection', 'Non-Chat Utility');
    return {
      capabilities: caps,
      description: 'Entity/PII extraction, synthetic media detection, or document layout classifier.',
    };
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
    extractor: 'Entity/PII extraction, synthetic media detection, or document layout classifier.',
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

interface CatalogMetaMatch {
  bestFor: string;
  inputLimit?: number;
  outputLimit?: number;
  vectorDimensions?: number;
  freeLimitHint?: string;
  accessTier?: ModelAccessTier;
}

const MODEL_CATALOG_RULES: Array<{ match: RegExp; meta: CatalogMetaMatch }> = [
  { match: /gliner2?-pii|gliner/i, meta: { bestFor: 'PII ও entity extraction', inputLimit: 8192, accessTier: 'trial' } },
  { match: /synthetic[-_]?video[-_]?detector/i, meta: { bestFor: 'AI ভিডিও ডিটেকশন (non-chat)', accessTier: 'trial' } },
  { match: /page[-_]?elements|table[-_]?structure|graphic[-_]?elements|nemotron[-_]?parse/i, meta: { bestFor: 'ডকুমেন্ট / টেবিল লেআউট পার্সিং', accessTier: 'trial' } },
  { match: /nv-embedqa-e5-v5/i, meta: { bestFor: 'RAG সেমান্টিক সার্চ / QA', inputLimit: 512, vectorDimensions: 1024 } },
  { match: /bge-m3/i, meta: { bestFor: 'মাল্টিলিঙ্গুয়াল (বাংলাসহ) এম্বেডিং', inputLimit: 8192, vectorDimensions: 1024 } },
  { match: /nv-embed-v1|llama-3\.2-nv-embedqa-1b/i, meta: { bestFor: 'ফাস্ট RAG এম্বেডিং', inputLimit: 4096, vectorDimensions: 4096 } },
  { match: /text-embedding-3-large/i, meta: { bestFor: 'হাই-অ্যাকুরেসি RAG এম্বেডিং', inputLimit: 8192, vectorDimensions: 3072, accessTier: 'paid' } },
  { match: /text-embedding-3-small/i, meta: { bestFor: 'ফাস্ট ও সাশ্রয়ী এম্বেডিং', inputLimit: 8192, vectorDimensions: 1536, accessTier: 'paid' } },
  { match: /gemini-embedding|text-embedding-004/i, meta: { bestFor: 'Google RAG এম্বেডিং', inputLimit: 2048, vectorDimensions: 768, accessTier: 'free', freeLimitHint: 'Gemini free tier' } },
  { match: /moonshotai\/kimi|kimi[-_]?k[23]/i, meta: { bestFor: 'গভীর রিজনিং, এজেন্ট ও কোডিং', inputLimit: 262_144, outputLimit: 16_384 } },
  { match: /deepseek-r1/i, meta: { bestFor: 'ডিপ রিজনিং, গণিত ও আর্কিটেকচার', inputLimit: 128_000, outputLimit: 16_384 } },
  { match: /deepseek-v3/i, meta: { bestFor: 'সাধারণ চ্যাট, কোডিং ও বিশ্লেষণ', inputLimit: 128_000, outputLimit: 8_192 } },
  { match: /nemotron-3.*ultra|550b/i, meta: { bestFor: 'জটিল প্ল্যানিং ও গভীর রিজনিং', inputLimit: 128_000, outputLimit: 16_384 } },
  { match: /nemotron-3.*super|120b-a12b/i, meta: { bestFor: 'ভিশন + রিজনিং ও এজেন্ট টাস্ক', inputLimit: 128_000, outputLimit: 16_384 } },
  { match: /nemotron.*nano.*vl/i, meta: { bestFor: 'স্ক্রিনশট, OCR ও দ্রুত ভিশন', inputLimit: 128_000, outputLimit: 4_096 } },
  { match: /qwen.*coder/i, meta: { bestFor: 'কোড লেখা, ডিবাগিং ও রিফ্যাক্টর', inputLimit: 128_000, outputLimit: 8_192 } },
  { match: /starcoder2/i, meta: { bestFor: 'কোড কমপ্লিশন ও স্নিপেট', inputLimit: 16_384, outputLimit: 4_096 } },
  { match: /codestral|devstral/i, meta: { bestFor: 'কোডিং ও এজেন্টিক রিপো কাজ', inputLimit: 128_000, outputLimit: 8_192 } },
  { match: /gemma-3-12b/i, meta: { bestFor: 'ব্যালেন্সড চ্যাট ও সারসংক্ষেপ', inputLimit: 128_000, outputLimit: 8_192 } },
  { match: /gemma-3-4b/i, meta: { bestFor: 'দ্রুত উত্তর ও হালকা কাজ', inputLimit: 128_000, outputLimit: 4_096 } },
  { match: /minimax.*m3.*flash|minimax-m2/i, meta: { bestFor: 'ফাস্ট চ্যাট ও টুল কলিং', inputLimit: 128_000, outputLimit: 8_192 } },
  { match: /gemini-[3-9].*(?:flash|lite)/i, meta: { bestFor: 'দ্রুত মাল্টিমোডাল চ্যাট ও কোডিং', inputLimit: 1_000_000, outputLimit: 65_536, accessTier: 'free', freeLimitHint: 'Gemini free tier / RPM' } },
  { match: /gemini-[3-9]/i, meta: { bestFor: 'গভীর রিজনিং, কোডিং ও এজেন্টিক কাজ', inputLimit: 1_000_000, outputLimit: 65_536, freeLimitHint: 'Gemini quota / RPM' } },
  { match: /gemini-2\.5-pro/i, meta: { bestFor: 'জটিল কোডিং ও দীর্ঘ কন্টেক্সট', inputLimit: 1_000_000, outputLimit: 65_536, freeLimitHint: 'Gemini free quota / RPM' } },
  { match: /gemini-2\.5-flash|gemini-2\.0-flash/i, meta: { bestFor: 'দ্রুত চ্যাট, ভিশন ও লং কন্টেক্সট', inputLimit: 1_000_000, outputLimit: 65_536, accessTier: 'free', freeLimitHint: 'Gemini free tier (~10-15 RPM)' } },
  { match: /whisper-large-v3-turbo/i, meta: { bestFor: 'দ্রুত বাংলা/ইংরেজি ভয়েস STT', accessTier: 'free', freeLimitHint: 'Groq free STT quota' } },
  { match: /whisper-large-v3/i, meta: { bestFor: 'হাই-অ্যাকুরেসি ভয়েস STT' } },
  { match: /flux\.1-dev|flux\.1-schnell/i, meta: { bestFor: 'টেক্সট থেকে ইমেজ জেনারেশন' } },
  { match: /claude-.*sonnet-4|claude-3-7-sonnet/i, meta: { bestFor: 'সেরা কোডিং ও এজেন্টিক রিজনিং', inputLimit: 200_000, outputLimit: 16_384, accessTier: 'paid' } },
  { match: /claude-.*opus-4/i, meta: { bestFor: 'গভীর রিজনিং ও আর্কিটেকচার', inputLimit: 200_000, outputLimit: 16_384, accessTier: 'paid' } },
  { match: /claude-3-5-haiku/i, meta: { bestFor: 'দ্রুত ও সাশ্রয়ী চ্যাট', inputLimit: 200_000, outputLimit: 8_192, accessTier: 'paid' } },
  { match: /gpt-4\.1\b/i, meta: { bestFor: 'লং কন্টেক্সট কোডিং ও চ্যাট', inputLimit: 1_000_000, outputLimit: 32_768, accessTier: 'paid' } },
  { match: /gpt-4o-mini/i, meta: { bestFor: 'দ্রুত ও সাশ্রয়ী চ্যাট', inputLimit: 128_000, outputLimit: 16_384, accessTier: 'paid' } },
  { match: /gpt-4o\b/i, meta: { bestFor: 'মাল্টিমোডাল ভিশন ও চ্যাট', inputLimit: 128_000, outputLimit: 16_384, accessTier: 'paid' } },
  { match: /llama-3\.3-70b/i, meta: { bestFor: 'সাধারণ চ্যাট ও নির্দেশনা পালন', inputLimit: 128_000, outputLimit: 8_192 } },
  { match: /llama[-_]?guard|shieldgemma|nemoguard/i, meta: { bestFor: 'সেফটি মডারেশন (non-chat)' } },
];

function inferProviderFreeLimitHint(baseUrl: string, role: ModelRole): { accessTier: ModelAccessTier; freeLimitHint: string } {
  const url = (baseUrl || '').toLowerCase();
  if (/localhost|127\.0\.0\.1/.test(url)) {
    return { accessTier: 'local', freeLimitHint: 'Local / Unlimited' };
  }
  if (url.includes('nvidia.com')) {
    return { accessTier: 'trial', freeLimitHint: 'NVIDIA trial credits (~40 RPM)' };
  }
  if (url.includes('groq.com')) {
    return {
      accessTier: 'free',
      freeLimitHint: role === 'audio' ? 'Groq free STT quota' : 'Groq free tier (RPM/TPM limit)',
    };
  }
  if (url.includes('generativelanguage.googleapis.com')) {
    return { accessTier: 'free', freeLimitHint: 'Google AI Studio free quota' };
  }
  if (url.includes('openrouter.ai')) {
    return { accessTier: 'unknown', freeLimitHint: 'Depends on OpenRouter plan' };
  }
  if (url.includes('openai.com') || url.includes('anthropic.com')) {
    return { accessTier: 'paid', freeLimitHint: 'Paid API key quota' };
  }
  return { accessTier: 'unknown', freeLimitHint: 'API key quota' };
}

function defaultBestForByRole(role: ModelRole): string {
  const map: Record<ModelRole, string> = {
    reasoning: 'গভীর রিজনিং ও প্ল্যানিং',
    coder: 'কোডিং, ডিবাগিং ও রিফ্যাক্টর',
    vision: 'ইমেজ/স্ক্রিনশট বিশ্লেষণ ও OCR',
    fast: 'দ্রুত উত্তর ও হালকা কাজ',
    general: 'সাধারণ চ্যাট ও সহায়তা',
    image: 'ইমেজ জেনারেশন',
    embed: 'RAG ভেক্টর সার্চ এম্বেডিং',
    audio: 'ভয়েস STT / TTS',
    moderation: 'সেফটি মডারেশন (non-chat)',
    extractor: 'তথ্য এক্সট্রাকশন / ডিটেকশন',
  };
  return map[role];
}

export function lookupModelCatalogMeta(
  modelId: string,
  baseUrl: string,
  role: ModelRole,
): CatalogMetaMatch & { accessTier: ModelAccessTier; freeLimitHint: string } {
  const providerHint = inferProviderFreeLimitHint(baseUrl, role);
  const matched = MODEL_CATALOG_RULES.find((r) => r.match.test(modelId));
  return {
    bestFor: matched?.meta.bestFor ?? defaultBestForByRole(role),
    inputLimit: matched?.meta.inputLimit,
    outputLimit: matched?.meta.outputLimit,
    vectorDimensions: matched?.meta.vectorDimensions,
    accessTier: matched?.meta.accessTier ?? providerHint.accessTier,
    freeLimitHint: matched?.meta.freeLimitHint ?? providerHint.freeLimitHint,
  };
}

export function enrichModelPoolEntry(
  entry: ModelPoolEntry,
  apiMeta?: ModelDiscoveredMeta,
): ModelPoolEntry {
  const role = classifyModelRole(entry.id || '');
  const descMeta = describeModelCapabilities(entry.id || '', role);
  const catalog = lookupModelCatalogMeta(entry.id || '', entry.baseUrl || '', role);
  const estimatedCtx = estimateModelContextWindow(entry.id || '');

  const inputLimit = apiMeta?.inputLimit ?? catalog.inputLimit ?? entry.inputLimit ?? (role === 'embed' ? undefined : estimatedCtx);
  const outputLimit = apiMeta?.outputLimit ?? catalog.outputLimit ?? entry.outputLimit;
  const contextWindow =
    apiMeta?.contextWindow ??
    apiMeta?.inputLimit ??
    catalog.inputLimit ??
    entry.contextWindow ??
    (role === 'embed' ? undefined : estimatedCtx);
  const vectorDimensions =
    entry.vectorDimensions ?? apiMeta?.vectorDimensions ?? catalog.vectorDimensions;
  const accessTier =
    apiMeta?.accessTier && apiMeta.accessTier !== 'unknown'
      ? apiMeta.accessTier
      : entry.accessTier && entry.accessTier !== 'unknown'
        ? entry.accessTier
        : catalog.accessTier;
  const freeLimitHint =
    apiMeta?.freeLimitHint ?? entry.freeLimitHint ?? catalog.freeLimitHint;

  let metadataSource: ModelMetadataSource = 'estimated';
  if (entry.metadataSource === 'probe' || (entry.rateLimitRpm || entry.rateLimitTpm) || (role === 'embed' && entry.vectorDimensions && !catalog.vectorDimensions)) {
    metadataSource = 'probe';
  } else if (apiMeta?.metadataSource === 'api' && (apiMeta.inputLimit || apiMeta.outputLimit || apiMeta.description || apiMeta.accessTier === 'free' || apiMeta.accessTier === 'paid')) {
    metadataSource = 'api';
  } else if (MODEL_CATALOG_RULES.some((r) => r.match.test(entry.id || ''))) {
    metadataSource = 'catalog';
  } else if (entry.metadataSource) {
    metadataSource = entry.metadataSource;
  }

  return {
    ...entry,
    role,
    capabilities: descMeta.capabilities,
    description: apiMeta?.description || entry.description || descMeta.description,
    bestFor: entry.bestFor || catalog.bestFor,
    contextWindow,
    inputLimit,
    outputLimit,
    vectorDimensions,
    freeLimitHint,
    accessTier,
    metadataSource,
  };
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
    const prev = prevByKey.get(`${baseKey}::${id.toLowerCase()}`);
    const baseEntry: ModelPoolEntry = {
      id,
      role,
      baseUrl: profile.baseUrl,
      protocol: profile.protocol,
      sourceProfileId: profile.id,
      discoveredAt: now,
      healthStatus: prev?.healthStatus ?? 'unknown',
      latencyMs: prev?.latencyMs,
      healthError: prev?.healthError,
      lastCheckedAt: prev?.lastCheckedAt,
      rateLimitRpm: prev?.rateLimitRpm,
      rateLimitTpm: prev?.rateLimitTpm,
      rateLimitRemainingReq: prev?.rateLimitRemainingReq,
      rateLimitRemainingTok: prev?.rateLimitRemainingTok,
      cooldownUntil: prev?.cooldownUntil && prev.cooldownUntil > now ? prev.cooldownUntil : undefined,
      vectorDimensions: prev?.metadataSource === 'probe' ? prev.vectorDimensions : undefined,
      metadataSource: prev?.metadataSource === 'probe' ? 'probe' : undefined,
    };
    return enrichModelPoolEntry(baseEntry, res.metadata?.[id]);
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

function parseRateLimitHeaders(headers: Headers): { rpm?: number; tpm?: number } {
  const toNum = (v: string | null) => {
    if (!v) return undefined;
    const n = Number(v.trim());
    return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
  };
  const rpm =
    toNum(headers.get('x-ratelimit-limit-requests')) ??
    toNum(headers.get('x-ratelimit-limit-requests-minute')) ??
    toNum(headers.get('ratelimit-limit'));
  const tpm =
    toNum(headers.get('x-ratelimit-limit-tokens')) ??
    toNum(headers.get('x-ratelimit-limit-tokens-minute'));
  return { rpm, tpm };
}

export async function probeEmbeddingDimension(
  profile: ModelProfile,
  modelId: string,
): Promise<{ ok: boolean; vectorDimensions?: number; rpm?: number; tpm?: number; error?: string }> {
  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const apiKey = cleanApiKey(profile.apiKey);
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  if (profile.customHeaders) {
    for (const [k, v] of Object.entries(profile.customHeaders)) {
      if (k.trim()) headers[k] = v;
    }
  }
  try {
    const res = await fetch(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: modelId,
        input: 'dimension probe',
        ...(baseUrl.includes('nvidia.com') ? { input_type: 'query' } : {}),
      }),
      signal: AbortSignal.timeout(9000),
    });
    const rl = parseRateLimitHeaders(res.headers);
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      return { ok: false, ...rl, error: `HTTP ${res.status}: ${errText.slice(0, 120)}` };
    }
    const json = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
    const vec = json.data?.[0]?.embedding;
    if (Array.isArray(vec) && vec.length > 0) {
      return { ok: true, vectorDimensions: vec.length, ...rl };
    }
    return { ok: false, ...rl, error: 'No embedding vector returned.' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function getPoolProviderOrigin(baseUrl: string): string {
  const norm = (baseUrl || '').trim().toLowerCase().replace(/\/+$/, '');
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

export async function probeModelPoolHealth(params: {
  entries: ModelPoolEntry[];
  allProfiles: ModelProfile[];
  limit?: number;
  onlyUnknown?: boolean;
  providerOrigin?: string;
}): Promise<{ entries: ModelPoolEntry[]; liveCount: number; checkedCount: number }> {
  const maxProbe = Math.max(1, Math.min(200, params.limit ?? 40));
  const targetOrigin = (params.providerOrigin || '').trim().toLowerCase();
  const updated = params.entries.map((e) => ({ ...e }));
  const targets = updated
    .map((e, idx) => ({ e, idx }))
    .filter(({ e }) => {
      if (targetOrigin && getPoolProviderOrigin(e.baseUrl) !== targetOrigin) return false;
      if (!(isChatCompatibleRole(e.role) || e.role === 'embed')) return false;
      if (params.onlyUnknown && e.healthStatus && e.healthStatus !== 'unknown') return false;
      return true;
    })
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
        let rateLimitRpm = updated[idx].rateLimitRpm;
        let rateLimitTpm = updated[idx].rateLimitTpm;
        let vectorDimensions = updated[idx].vectorDimensions;
        let metadataSource = updated[idx].metadataSource;

        try {
          if (e.role === 'embed' && prof.protocol === 'gemini') {
            const baseUrl = prof.baseUrl.replace(/\/+$/, '');
            const modelName = e.id.replace(/^models\//, '');
            const apiKey = cleanApiKey(prof.apiKey);
            const res = await fetch(
              `${baseUrl}/models/${encodeURIComponent(modelName)}:embedContent?key=${encodeURIComponent(apiKey)}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(prof.customHeaders ?? {}) },
                body: JSON.stringify({ content: { parts: [{ text: 'dimension probe' }] } }),
                signal: AbortSignal.timeout(9000),
              },
            );
            const rl = parseRateLimitHeaders(res.headers);
            if (rl.rpm) rateLimitRpm = rl.rpm;
            if (rl.tpm) rateLimitTpm = rl.tpm;
            if (!res.ok) {
              const errText = await res.text().catch(() => res.statusText);
              const msg = `HTTP ${res.status}: ${errText.slice(0, 120)}`;
              healthError = msg;
              if (/\b429\b|rate limit/i.test(msg)) status = 'rate_limited';
              else if (/\b(401|403|404)\b|unauthorized|forbidden|not found|access/i.test(msg)) status = 'no_access';
              else status = 'error';
            } else {
              const json = (await res.json()) as { embedding?: { values?: number[] } };
              const vals = json.embedding?.values;
              if (Array.isArray(vals) && vals.length > 0) {
                vectorDimensions = vals.length;
                metadataSource = 'probe';
                status = 'live';
                liveCount += 1;
              } else {
                healthError = 'No embedding vector returned.';
                status = 'error';
              }
            }
          } else if (e.role === 'embed' && prof.protocol === 'openai-compatible') {
            const emb = await probeEmbeddingDimension(prof, e.id);
            if (emb.rpm) rateLimitRpm = emb.rpm;
            if (emb.tpm) rateLimitTpm = emb.tpm;
            if (emb.ok && emb.vectorDimensions) {
              vectorDimensions = emb.vectorDimensions;
              metadataSource = 'probe';
              status = 'live';
              liveCount += 1;
            } else {
              const msg = emb.error || 'Embedding probe failed.';
              healthError = msg.slice(0, 120);
              if (/\b429\b|rate limit/i.test(msg)) status = 'rate_limited';
              else if (/\b(401|403|404)\b|unauthorized|forbidden|not found|access/i.test(msg)) status = 'no_access';
              else status = 'error';
            }
          } else if (prof.protocol === 'openai-compatible') {
            const baseUrl = prof.baseUrl.replace(/\/+$/, '');
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            const apiKey = cleanApiKey(prof.apiKey);
            if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
            if (prof.customHeaders) {
              for (const [k, v] of Object.entries(prof.customHeaders)) {
                if (k.trim()) headers[k] = v;
              }
            }
            const res = await fetch(`${baseUrl}/chat/completions`, {
              method: 'POST',
              headers,
              body: JSON.stringify({
                model: prof.model,
                messages: [{ role: 'user', content: 'hi' }],
                max_tokens: 4,
                temperature: 0,
                stream: false,
              }),
              signal: AbortSignal.timeout(9000),
            });
            const rl = parseRateLimitHeaders(res.headers);
            if (rl.rpm) {
              rateLimitRpm = rl.rpm;
              metadataSource = 'probe';
            }
            if (rl.tpm) {
              rateLimitTpm = rl.tpm;
              metadataSource = 'probe';
            }
            if (!res.ok) {
              const errText = await res.text().catch(() => res.statusText);
              throw new Error(`HTTP ${res.status}: ${errText}`);
            }
            status = 'live';
            liveCount += 1;
          } else {
            const isGemini = prof.protocol === 'gemini' || prof.baseUrl.toLowerCase().includes('generativelanguage.googleapis.com');
            await streamCompletion(
              { ...prof, maxTokens: isGemini ? 64 : 8, temperature: 0 },
              {
                messages: [{ role: 'user', content: 'hi' }],
                ...(isGemini ? {} : { thinkingEffort: 'off' }),
              },
              {},
              AbortSignal.timeout(9000),
            );
            status = 'live';
            liveCount += 1;
          }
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
          rateLimitRpm,
          rateLimitTpm,
          vectorDimensions,
          metadataSource,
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
  poolRolePins?: {
    reasoning?: string;
    coder?: string;
    vision?: string;
  };
}): { profile: ModelProfile; reason?: string } {
  const desired = detectDesiredRole(params);
  if (!desired) return { profile: params.activeProfile };

  const now = Date.now();
  const activeOrigin = getPoolProviderOrigin(params.activeProfile.baseUrl);
  const isAvailable = (modelId: string) => {
    const cd = params.cooldownMap?.get(modelId.toLowerCase()) ?? 0;
    return cd <= now;
  };

  // Prefer explicit pool model role pin ONLY within the same provider origin (never silently hijack Gemini -> NVIDIA)
  const poolPinnedModelId =
    desired === 'coder'
      ? params.poolRolePins?.coder
      : desired === 'vision'
        ? params.poolRolePins?.vision
        : desired === 'reasoning'
          ? params.poolRolePins?.reasoning
          : undefined;
  if (
    poolPinnedModelId &&
    poolPinnedModelId.toLowerCase() !== params.activeProfile.model.toLowerCase() &&
    isAvailable(poolPinnedModelId)
  ) {
    const pinnedPoolEntry = params.pool.find(
      (e) =>
        e.id.toLowerCase() === poolPinnedModelId.toLowerCase() &&
        e.healthStatus !== 'no_access' &&
        getPoolProviderOrigin(e.baseUrl) === activeOrigin,
    );
    if (pinnedPoolEntry) {
      return {
        profile: buildProfileFromPoolEntry(pinnedPoolEntry, params.allProfiles, params.activeProfile),
        reason: `${desired} (pinned) → ${pinnedPoolEntry.id}`,
      };
    }
  }

  // Prefer explicit user role pin ONLY within the same provider origin (never hijack user's chosen provider)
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
      getPoolProviderOrigin(pinned.baseUrl) === activeOrigin &&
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
