import AdmZip from 'adm-zip';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RemoteCatalogSkill, SkillCatalogState, SkillItem } from '../../shared/types';
import { AnddyStore } from '../storage/store';
import { isDiscoverableSkillFile, parseSkillFrontmatter } from './githubInspector';

const DEFAULT_CATALOG_REPO = 'prantosarker222/Andy';
const CATALOG_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const CATALOG_CACHE_FILENAME = 'skills-catalog-cache.json';
const CATALOG_CACHE_VERSION = 3;

const BANGLA_KEYWORD_EXPANSION: Array<{ match: RegExp; english: string[] }> = [
  { match: /ডিজাইন|ইউআই|ইউএক্স|ল্যান্ডিং|সুন্দর|ওয়েব|ওয়েব|থিম/i, english: ['design', 'ui', 'ux', 'landing', 'frontend', 'css', 'tailwind'] },
  { match: /সিভি|রিজিউমে|রিজিউমি|চাকরি|ক্যারিয়ার|ক্যারিয়ার|ইন্টারভিউ/i, english: ['resume', 'cv', 'career', 'job', 'interview'] },
  { match: /এসইও|মার্কেটিং|কন্টেন্ট|অ্যাড|বিজ্ঞাপন|ব্র্যান্ড|সেলস/i, english: ['seo', 'marketing', 'copywriting', 'content', 'ads', 'growth', 'brand'] },
  { match: /কোড|প্রোগ্রামিং|অ্যাপ|বাগ|রিভিউ|ডিবাগ|টেস্ট|সার্ভার|ডাটাবেস/i, english: ['code', 'engineering', 'debug', 'review', 'test', 'api', 'backend', 'database'] },
  { match: /পিডিএফ|স্লাইড|রিপোর্ট|লেখা|রাইটিং|ডক|অনুবাদ|ইমেইল/i, english: ['pdf', 'pptx', 'docx', 'writing', 'humanizer', 'docs', 'report', 'email'] },
  { match: /অটোমেশন|বট|ওয়ার্কফ্লো|ওয়ার্কফ্লো|স্ক্রিপ্ট|স্ক্র্যাপ/i, english: ['automation', 'workflow', 'n8n', 'script', 'scrape', 'playwright'] },
  { match: /সিকিউরিটি|নিরাপত্তা|অডিট|হ্যাক/i, english: ['security', 'audit', 'owasp', 'scan'] },
  { match: /গবেষণা|বিজ্ঞান|ডেটা|ডাটা|এআই|মডেল/i, english: ['research', 'science', 'data', 'ml', 'ai', 'analysis'] },
  { match: /ভিডিও|ছবি|ইমেজ|অডিও|ভয়েস|ভয়েস/i, english: ['video', 'image', 'audio', 'voice', 'ffmpeg', 'render'] },
  { match: /প্রোডাক্ট|প্ল্যান|রোডম্যাপ|স্ট্র্যাটেজি/i, english: ['product', 'pm', 'prd', 'roadmap', 'strategy'] },
  { match: /এক্সেল|শিট|টেবিল|সিএসভি/i, english: ['excel', 'xlsx', 'spreadsheet', 'csv', 'table', 'data'] },
  { match: /উইন্ডোজ|টার্মিনাল|পাওয়ারশেল|কমান্ড|ফাইল|ফোল্ডার/i, english: ['windows', 'powershell', 'cli', 'terminal', 'shell', 'script'] },
  { match: /ডায়াগ্রাম|ডায়াগ্রাম|চার্ট|ফ্লোচার্ট|আর্কিটেকচার/i, english: ['diagram', 'mermaid', 'flowchart', 'architecture', 'chart'] },
];

const EN_STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being',
  'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'into',
  'about', 'that', 'this', 'these', 'those', 'it', 'its', 'my', 'your', 'our',
  'their', 'me', 'you', 'we', 'they', 'he', 'she', 'can', 'could', 'will',
  'would', 'should', 'shall', 'may', 'might', 'do', 'does', 'did', 'done',
  'have', 'has', 'had', 'make', 'get', 'got', 'use', 'using', 'want', 'need',
  'please', 'pls', 'help', 'just', 'like', 'some', 'any', 'all', 'more',
  'very', 'also', 'and', 'or', 'but', 'not', 'no', 'yes', 'ok', 'okay',
  'hi', 'hello', 'hey', 'thanks', 'thank', 'good', 'nice', 'fine',
  'how', 'what', 'why', 'when', 'where', 'who', 'which', 'there', 'here',
  'then', 'now', 'only', 'still', 'even', 'give', 'tell', 'show', 'know',
  'think', 'try', 'check', 'fix', 'work', 'working', 'thing', 'things',
  'something', 'anything', 'really', 'actually',
]);

const BN_STOP_WORDS = new Set([
  'আমি', 'তুমি', 'আপনি', 'আমরা', 'তোমরা', 'আপনারা', 'সে', 'তারা',
  'এটা', 'এটি', 'ওটা', 'সেটা', 'এই', 'ওই', 'সেই', 'একটা', 'একটি',
  'কিছু', 'সব', 'সবগুলো', 'আর', 'এবং', 'কিন্তু', 'বা', 'অথবা',
  'যদি', 'তাহলে', 'তবে', 'কারণ', 'জন্য', 'দিয়ে', 'দিয়ে', 'থেকে',
  'মধ্যে', 'ভিতরে', 'সাথে', 'উপর', 'নিচে', 'করে', 'করো', 'করব',
  'করবো', 'করতে', 'করা', 'করি', 'হয়', 'হয়', 'হবে', 'হয়েছে',
  'হয়েছে', 'হলো', 'হল', 'আছে', 'নেই', 'নাই', 'না', 'হ্যাঁ',
  'হুম', 'হম', 'ঠিক', 'আচ্ছা', 'কেমন', 'আছো', 'আছেন', 'ভালো',
  'ধন্যবাদ', 'প্লিজ', 'একটু', 'খুব', 'বেশি', 'অনেক', 'কী', 'কি',
  'কেন', 'কবে', 'কোথায়', 'কোথায়', 'কিভাবে', 'কীভাবে', 'কোন', 'কোনো',
  'দাও', 'বলো', 'দেখো', 'চাই', 'চাচ্ছি', 'লাগবে', 'দরকার', 'আসলে',
  'শুধু', 'এখন', 'আগে', 'পরে', 'আবার', 'হ্যালো', 'বানাবো', 'বানাও',
  'তৈরি', 'কর',
]);

function splitWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

let cachedBundledDir: string | null = null;
let cachedBundledCatalog: { dir: string; entries: RemoteCatalogSkill[] } | null = null;
let cachedBundledZip: { zipPath: string; mtimeMs: number; zip: AdmZip } | null = null;

function cleanRepoSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.toLowerCase() === 'prantosarker222/andy-skills') {
    return DEFAULT_CATALOG_REPO;
  }
  return cleaned;
}

function ghHeaders(pat?: string, accept = 'application/vnd.github+json'): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': 'Andy-Skill-Catalog/1.6.10',
  };
  if (pat?.trim()) {
    headers.Authorization = `Bearer ${pat.trim()}`;
  }
  return headers;
}

function encodeRepoPath(relPath: string): string {
  return relPath.split('/').map(encodeURIComponent).join('/');
}

function makeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 56) || 'skill'
  );
}

function getCachePath(store: AnddyStore): string {
  return path.join(store.getGlobalDataDir(), CATALOG_CACHE_FILENAME);
}

function hasBundledFiles(dir: string): boolean {
  if (!dir) return false;
  return (
    fsSync.existsSync(path.join(dir, 'catalog.json')) ||
    fsSync.existsSync(path.join(dir, 'skills-pack.zip'))
  );
}

export function resolveBundledSkillsDir(): string | null {
  const envDir = process.env.ANDY_BUNDLED_SKILLS_DIR?.trim();
  if (envDir) {
    return hasBundledFiles(envDir) ? envDir : null;
  }
  if (cachedBundledDir && hasBundledFiles(cachedBundledDir)) {
    return cachedBundledDir;
  }
  const proc = process as NodeJS.Process & { resourcesPath?: string };
  const candidates = [
    typeof proc.resourcesPath === 'string' ? path.join(proc.resourcesPath, 'andy-skills-backup') : '',
    path.resolve(__dirname, '..', 'andy-skills-backup'),
    path.resolve(process.cwd(), 'andy-skills-backup'),
  ];
  for (const dir of candidates) {
    if (dir && hasBundledFiles(dir)) {
      cachedBundledDir = dir;
      return dir;
    }
  }
  return null;
}

function normalizeCatalogItem(
  item: Partial<RemoteCatalogSkill> & { relPath?: string },
  fallbackRepoSlug: string,
  fallbackBranch: string,
): RemoteCatalogSkill {
  const slug = makeSlug(item.slug || item.name || 'skill');
  const relPath = item.relPath || `skills/${slug}/SKILL.md`;
  const repoSlug = item.repoSlug ? cleanRepoSlug(item.repoSlug) : fallbackRepoSlug;
  const branch = item.branch || fallbackBranch;
  return {
    slug,
    name: (item.name || slug).trim(),
    description: (item.description || `Skill from ${repoSlug}`).trim(),
    category: typeof item.category === 'string' && item.category.trim() ? item.category.trim() : undefined,
    priority: typeof item.priority === 'number' && Number.isFinite(item.priority) ? item.priority : undefined,
    tags: Array.isArray(item.tags) ? item.tags.map(String) : undefined,
    relPath,
    repoSlug,
    branch,
    sourceUrl: item.sourceUrl || `https://github.com/${repoSlug}/blob/${branch}/${relPath}`,
  };
}

export async function loadBundledSkillCatalog(): Promise<RemoteCatalogSkill[]> {
  const dir = resolveBundledSkillsDir();
  if (!dir) return [];
  if (cachedBundledCatalog && cachedBundledCatalog.dir === dir && cachedBundledCatalog.entries.length > 0) {
    return cachedBundledCatalog.entries;
  }
  const catalogPath = path.join(dir, 'catalog.json');
  try {
    const raw = await fs.readFile(catalogPath, 'utf8');
    const parsed = JSON.parse(raw) as Array<Partial<RemoteCatalogSkill> & { relPath?: string }>;
    if (!Array.isArray(parsed)) return [];
    const entries = parsed
      .filter((item) => item && (item.slug || item.name))
      .map((item) => normalizeCatalogItem(item, DEFAULT_CATALOG_REPO, 'main'));
    cachedBundledCatalog = { dir, entries };
    return entries;
  } catch {
    return [];
  }
}

export function readSkillFromBundledPack(slug: string, relPath?: string): string | null {
  const dir = resolveBundledSkillsDir();
  if (!dir) return null;
  const zipPath = path.join(dir, 'skills-pack.zip');
  if (!fsSync.existsSync(zipPath)) return null;

  try {
    const st = fsSync.statSync(zipPath);
    if (!cachedBundledZip || cachedBundledZip.zipPath !== zipPath || cachedBundledZip.mtimeMs !== st.mtimeMs) {
      cachedBundledZip = { zipPath, mtimeMs: st.mtimeMs, zip: new AdmZip(zipPath) };
    }
    const zip = cachedBundledZip.zip;
    const candidates = [
      relPath ? relPath.replace(/\\/g, '/').replace(/^\/+/, '') : '',
      `skills/${slug}/SKILL.md`,
      `andy-skills-backup/${slug}/SKILL.md`,
    ].filter(Boolean);

    for (const candidate of candidates) {
      const entry = zip.getEntry(candidate);
      if (entry && !entry.isDirectory) {
        const text = entry.getData().toString('utf8');
        if (text.trim()) return text;
      }
    }

    // Case-insensitive fallback lookup
    const targetLower = new Set(candidates.map((c) => c.toLowerCase()));
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      if (targetLower.has(entry.entryName.replace(/\\/g, '/').toLowerCase())) {
        const text = entry.getData().toString('utf8');
        if (text.trim()) return text;
      }
    }
  } catch {
    return null;
  }
  return null;
}

interface CatalogCacheFile {
  cacheVersion?: number;
  repoSlug: string;
  branch: string;
  syncedAt: number;
  entries: RemoteCatalogSkill[];
}

export async function loadCachedSkillCatalog(store: AnddyStore): Promise<CatalogCacheFile | null> {
  try {
    const raw = await fs.readFile(getCachePath(store), 'utf8');
    const parsed = JSON.parse(raw) as Partial<CatalogCacheFile>;
    if (
      parsed &&
      parsed.cacheVersion === CATALOG_CACHE_VERSION &&
      typeof parsed.repoSlug === 'string' &&
      Array.isArray(parsed.entries) &&
      parsed.entries.length > 0
    ) {
      return {
        cacheVersion: CATALOG_CACHE_VERSION,
        repoSlug: parsed.repoSlug,
        branch: typeof parsed.branch === 'string' && parsed.branch ? parsed.branch : 'main',
        syncedAt: typeof parsed.syncedAt === 'number' ? parsed.syncedAt : 0,
        entries: parsed.entries,
      };
    }
  } catch {
    // Fall through to bundled catalog
  }

  // Always fall back to the curated built-in skill pack so chat auto-discovery works offline from message #1
  const bundled = await loadBundledSkillCatalog();
  if (bundled.length > 0) {
    return {
      cacheVersion: CATALOG_CACHE_VERSION,
      repoSlug: DEFAULT_CATALOG_REPO,
      branch: 'main',
      syncedAt: Date.now(),
      entries: bundled,
    };
  }
  return null;
}

async function saveCatalogCache(store: AnddyStore, cache: CatalogCacheFile): Promise<void> {
  const cachePath = getCachePath(store);
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  const tmpPath = `${cachePath}.${Date.now()}.tmp`;
  await fs.writeFile(
    tmpPath,
    JSON.stringify({ ...cache, cacheVersion: CATALOG_CACHE_VERSION }),
    'utf8',
  );
  try {
    await fs.rename(tmpPath, cachePath);
  } catch {
    await fs.copyFile(tmpPath, cachePath);
    await fs.rm(tmpPath, { force: true }).catch(() => {});
  }
}

function inferEntryFromPath(relPath: string, repoSlug: string, branch: string): RemoteCatalogSkill {
  const parts = relPath.split('/');
  const fileName = parts[parts.length - 1];
  const isSkillMd = /^skill\.md$/i.test(fileName);
  const rawName = isSkillMd && parts.length >= 2 ? parts[parts.length - 2] : fileName.replace(/\.(md|txt)$/i, '');
  const slug = makeSlug(rawName);
  const prettyName = rawName
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
  const folderHint = parts.length >= 2 ? parts.slice(0, -1).join('/') : '';
  return {
    slug,
    name: prettyName || slug,
    description: folderHint ? `Skill from ${repoSlug}/${folderHint}` : `Skill from ${repoSlug}`,
    relPath,
    repoSlug,
    branch,
    sourceUrl: `https://github.com/${repoSlug}/blob/${branch}/${relPath}`,
  };
}

function mergeCatalogEntries(base: RemoteCatalogSkill[], overlay: RemoteCatalogSkill[]): RemoteCatalogSkill[] {
  const bySlug = new Map<string, RemoteCatalogSkill>();
  for (const item of base) bySlug.set(item.slug.toLowerCase(), item);
  for (const item of overlay) bySlug.set(item.slug.toLowerCase(), item);
  return Array.from(bySlug.values()).sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.slug.localeCompare(b.slug),
  );
}

/**
 * Syncs the skill catalog index.
 * - For the default repo (`prantosarker222/Andy`), serves the **curated built-in skill pack**
 *   instantly offline with zero GitHub PAT required, and merges any remote updates when `force=true`.
 * - For custom GitHub repos, prefers `andy-skills-backup/catalog.json`, then `catalog.json`,
 *   then `skills.json`, and falls back to scanning the GitHub Git Tree API (`?recursive=1`).
 */
export async function syncRemoteSkillCatalog(params: {
  store: AnddyStore;
  repoSlug?: string;
  pat?: string;
  force?: boolean;
}): Promise<SkillCatalogState> {
  const settings = await params.store.getSettings();
  const repoSlug = cleanRepoSlug(
    params.repoSlug ?? settings.skillsCatalogRepo ?? settings.githubRepo ?? DEFAULT_CATALOG_REPO,
  );
  const pat = (params.pat ?? settings.githubPat ?? '').trim();

  if (!/^[^/]+\/[^/]+$/.test(repoSlug)) {
    return {
      repoSlug,
      branch: 'main',
      syncedAt: 0,
      totalCount: 0,
      entries: [],
      error: 'Catalog repo must be in "owner/repo" format (e.g. prantosarker222/Andy).',
    };
  }

  const isDefaultRepo = repoSlug.toLowerCase() === DEFAULT_CATALOG_REPO.toLowerCase();
  const bundledEntries = isDefaultRepo ? await loadBundledSkillCatalog() : [];

  // Read raw cache directly to check exact repoSlug & version without triggering bundled fallback
  let diskCache: CatalogCacheFile | null = null;
  try {
    const raw = await fs.readFile(getCachePath(params.store), 'utf8');
    const parsed = JSON.parse(raw) as Partial<CatalogCacheFile>;
    if (
      parsed &&
      parsed.cacheVersion === CATALOG_CACHE_VERSION &&
      typeof parsed.repoSlug === 'string' &&
      Array.isArray(parsed.entries) &&
      parsed.entries.length > 0
    ) {
      diskCache = {
        cacheVersion: CATALOG_CACHE_VERSION,
        repoSlug: parsed.repoSlug,
        branch: typeof parsed.branch === 'string' && parsed.branch ? parsed.branch : 'main',
        syncedAt: typeof parsed.syncedAt === 'number' ? parsed.syncedAt : 0,
        entries: parsed.entries,
      };
    }
  } catch {
    diskCache = null;
  }

  const isFreshDiskCache =
    !params.force &&
    diskCache &&
    diskCache.repoSlug.toLowerCase() === repoSlug.toLowerCase() &&
    Date.now() - diskCache.syncedAt < CATALOG_CACHE_TTL_MS &&
    diskCache.entries.length > 0;

  if (isDefaultRepo && !params.force && bundledEntries.length > 0) {
    if (isFreshDiskCache && diskCache && diskCache.entries.length >= bundledEntries.length) {
      return {
        repoSlug: diskCache.repoSlug,
        branch: diskCache.branch,
        syncedAt: diskCache.syncedAt,
        totalCount: diskCache.entries.length,
        entries: diskCache.entries,
        source: 'cache',
        fromCache: true,
      };
    }
    const cache: CatalogCacheFile = {
      cacheVersion: CATALOG_CACHE_VERSION,
      repoSlug: DEFAULT_CATALOG_REPO,
      branch: 'main',
      syncedAt: Date.now(),
      entries: bundledEntries,
    };
    await saveCatalogCache(params.store, cache);
    return {
      repoSlug: cache.repoSlug,
      branch: cache.branch,
      syncedAt: cache.syncedAt,
      totalCount: bundledEntries.length,
      entries: bundledEntries,
      source: 'bundled',
      fromCache: false,
    };
  }

  if (isFreshDiskCache && diskCache) {
    return {
      repoSlug: diskCache.repoSlug,
      branch: diskCache.branch,
      syncedAt: diskCache.syncedAt,
      totalCount: diskCache.entries.length,
      entries: diskCache.entries,
      source: 'cache',
      fromCache: true,
    };
  }

  const headers = ghHeaders(pat);
  const apiBase = `https://api.github.com/repos/${repoSlug}`;

  try {
    const metaRes = await fetch(apiBase, { headers, signal: AbortSignal.timeout(15000) });
    if (!metaRes.ok) {
      throw new Error(`GitHub repo lookup failed (${metaRes.status}).`);
    }
    const meta = (await metaRes.json()) as { default_branch?: string };
    const branch = meta.default_branch || 'main';

    let entries: RemoteCatalogSkill[] = [];

    // Strategy 1: lightweight catalog.json via raw accept header (supports files >1 MB!)
    const catalogCandidates = ['andy-skills-backup/catalog.json', 'catalog.json', 'andy-skills-backup/skills.json'];
    for (const candidate of catalogCandidates) {
      const cRes = await fetch(
        `https://api.github.com/repos/${repoSlug}/contents/${encodeRepoPath(candidate)}?ref=${encodeURIComponent(branch)}`,
        { headers: ghHeaders(pat, 'application/vnd.github.raw'), signal: AbortSignal.timeout(15000) },
      ).catch(() => null);
      let raw = '';
      if (cRes && cRes.ok) {
        const text = await cRes.text();
        if (text.trim().startsWith('{')) {
          try {
            const envelope = JSON.parse(text) as { content?: string; encoding?: string };
            if (envelope && !Array.isArray(envelope) && envelope.encoding === 'base64' && typeof envelope.content === 'string') {
              raw = Buffer.from(envelope.content.replace(/\s+/g, ''), 'base64').toString('utf8');
            } else {
              raw = text;
            }
          } catch {
            raw = text;
          }
        } else {
          raw = text;
        }
      } else {
        const rawHeaders = pat ? { Authorization: `Bearer ${pat}` } : undefined;
        const rr = await fetch(
          `https://raw.githubusercontent.com/${repoSlug}/${encodeURIComponent(branch)}/${encodeRepoPath(candidate)}`,
          { headers: rawHeaders, signal: AbortSignal.timeout(15000) },
        ).catch(() => null);
        if (rr && rr.ok) raw = await rr.text();
      }
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as Array<Partial<RemoteCatalogSkill> & { relPath?: string }>;
        if (Array.isArray(parsed) && parsed.length > 0) {
          entries = parsed
            .filter((item) => item && (item.slug || item.name))
            .map((item) => normalizeCatalogItem(item, repoSlug, branch));
          if (entries.length > 0) break;
        }
      } catch {
        // Continue to next strategy
      }
    }

    // Strategy 2: Git Tree API recursive scan (handles 200-2,000+ SKILL.md files in 1 request)
    if (entries.length === 0) {
      const treeRes = await fetch(`${apiBase}/git/trees/${encodeURIComponent(branch)}?recursive=1`, {
        headers,
        signal: AbortSignal.timeout(20000),
      });
      if (!treeRes.ok) {
        throw new Error(`Could not scan repository tree (${treeRes.status}).`);
      }
      const treeJson = (await treeRes.json()) as { tree?: Array<{ path: string; type: string }> };
      const blobs = (treeJson.tree ?? [])
        .filter((item) => item.type === 'blob')
        .map((item) => item.path)
        .filter((p) => isDiscoverableSkillFile(p));

      // Deduplicate by slug, preferring SKILL.md over generic markdown files
      const bySlug = new Map<string, RemoteCatalogSkill>();
      for (const relPath of blobs) {
        const entry = inferEntryFromPath(relPath, repoSlug, branch);
        const existing = bySlug.get(entry.slug);
        if (!existing || (/SKILL\.md$/i.test(relPath) && !/SKILL\.md$/i.test(existing.relPath))) {
          bySlug.set(entry.slug, entry);
        }
      }
      entries = Array.from(bySlug.values());
    }

    // When syncing default repo, merge remote entries on top of bundled curated pack
    const finalEntries = isDefaultRepo && bundledEntries.length > 0
      ? mergeCatalogEntries(bundledEntries, entries)
      : entries;

    const cache: CatalogCacheFile = {
      cacheVersion: CATALOG_CACHE_VERSION,
      repoSlug,
      branch,
      syncedAt: Date.now(),
      entries: finalEntries,
    };
    await saveCatalogCache(params.store, cache);

    return {
      repoSlug,
      branch,
      syncedAt: cache.syncedAt,
      totalCount: finalEntries.length,
      entries: finalEntries,
      source: 'github',
      fromCache: false,
    };
  } catch (err) {
    // Graceful fallback to built-in pack first for default repo (works fully offline!)
    if (isDefaultRepo && bundledEntries.length > 0) {
      const cache: CatalogCacheFile = {
        cacheVersion: CATALOG_CACHE_VERSION,
        repoSlug: DEFAULT_CATALOG_REPO,
        branch: 'main',
        syncedAt: Date.now(),
        entries: bundledEntries,
      };
      await saveCatalogCache(params.store, cache).catch(() => {});
      return {
        repoSlug: DEFAULT_CATALOG_REPO,
        branch: 'main',
        syncedAt: cache.syncedAt,
        totalCount: bundledEntries.length,
        entries: bundledEntries,
        source: 'bundled',
        fromCache: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    // Otherwise fall back to stale disk cache when offline or rate-limited
    if (diskCache && diskCache.entries.length > 0) {
      return {
        repoSlug: diskCache.repoSlug,
        branch: diskCache.branch,
        syncedAt: diskCache.syncedAt,
        totalCount: diskCache.entries.length,
        entries: diskCache.entries,
        source: 'cache',
        fromCache: true,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    return {
      repoSlug,
      branch: 'main',
      syncedAt: 0,
      totalCount: 0,
      entries: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Smart weighted search across curated catalog skills.
 * - Filters English & Bangla filler/stop-words so casual chat/greetings don't trigger noise.
 * - Uses word-boundary & multi-word phrase matching (no false substring hits like "ai" in "email").
 * - Includes Bangla -> English domain keyword expansion and multi-token coverage bonuses.
 */
export function searchSkillCatalogEntries(
  query: string,
  entries: RemoteCatalogSkill[],
  installedSlugs: Set<string>,
  limit = 8,
  options?: { minScore?: number; allowSubstringFallback?: boolean },
): Array<RemoteCatalogSkill & { score: number; alreadyInstalled: boolean }> {
  const minScore = options?.minScore ?? 0;
  const allowSubstringFallback = options?.allowSubstringFallback ?? minScore === 0;

  const rawMeaningfulTokens = query
    .toLowerCase()
    .split(/[\s,.;:!?'"()[\]{}/\\|_+-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !EN_STOP_WORDS.has(t) && !BN_STOP_WORDS.has(t));

  const tokenSet = new Set(rawMeaningfulTokens);

  // Expand Bangla domain keywords to matching English tokens so Bangla chats find English skills accurately
  for (const rule of BANGLA_KEYWORD_EXPANSION) {
    if (rule.match.test(query)) {
      for (const eng of rule.english) tokenSet.add(eng);
    }
  }

  const tokens = Array.from(tokenSet);

  if (tokens.length === 0) {
    if (minScore > 0) return [];
    return entries.slice(0, limit).map((entry) => ({
      ...entry,
      score: 0,
      alreadyInstalled: installedSlugs.has(entry.slug.toLowerCase()),
    }));
  }

  const phrase = rawMeaningfulTokens.length >= 2 ? rawMeaningfulTokens.join(' ') : '';
  const slugPhrase = rawMeaningfulTokens.length >= 2 ? rawMeaningfulTokens.join('-') : '';

  const scored: Array<RemoteCatalogSkill & { score: number; alreadyInstalled: boolean }> = [];
  for (const entry of entries) {
    const slugLow = entry.slug.toLowerCase();
    const nameLow = entry.name.toLowerCase();
    const descLow = entry.description.toLowerCase();
    const catLow = (entry.category ?? '').toLowerCase();
    const tagsLow = (entry.tags ?? []).join(' ').toLowerCase();

    const slugWords = splitWords(slugLow);
    const nameWords = splitWords(nameLow);
    const tagWords = splitWords(tagsLow);
    const catWords = splitWords(catLow);
    const descWords = splitWords(descLow);

    let score = 0;
    let matchedTokens = 0;

    if (phrase && (nameLow.includes(phrase) || slugLow.includes(slugPhrase))) {
      score += 14;
    }

    for (const tok of tokens) {
      let tokScore = 0;

      if (slugLow === tok) tokScore += 18;
      else if (slugWords.includes(tok)) tokScore += 10;
      else if (tok.length >= 4 && slugWords.some((w) => w.startsWith(tok))) tokScore += 5;
      else if (allowSubstringFallback && tok.length >= 3 && slugLow.includes(tok)) tokScore += 3;

      if (nameWords.includes(tok)) tokScore += 8;
      else if (tok.length >= 4 && nameWords.some((w) => w.startsWith(tok))) tokScore += 4;
      else if (allowSubstringFallback && tok.length >= 3 && nameLow.includes(tok)) tokScore += 2;

      if (tagWords.includes(tok)) tokScore += 7;
      if (catWords.includes(tok)) tokScore += 5;

      if (descWords.includes(tok)) tokScore += 3;
      else if (tok.length >= 4 && descWords.some((w) => w.startsWith(tok))) tokScore += 1;

      if (tokScore > 0) {
        matchedTokens += 1;
        score += tokScore;
      }
    }

    if (matchedTokens >= 2) {
      score += (matchedTokens - 1) * 4;
    }
    if (score > 0 && (entry.priority ?? 0) > 0) {
      score += Math.min(3, Math.max(0, (entry.priority ?? 0) * 0.5));
    }

    if (score > 0 && score >= minScore) {
      scored.push({
        ...entry,
        score,
        alreadyInstalled: installedSlugs.has(slugLow),
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || (b.priority ?? 0) - (a.priority ?? 0) || a.name.localeCompare(b.name))
    .slice(0, Math.max(1, Math.min(500, limit)));
}

/**
 * Installs a single skill from the built-in pack (instant, offline, zero PAT)
 * or from GitHub (for custom repos / newly added skills) and saves it permanently
 * into Andy's global skills vault (`locked: true`, never auto-deleted).
 */
export async function getBuiltInSkillBySlug(slugOrPath: string): Promise<{
  slug: string;
  name: string;
  description: string;
  category?: string;
  content: string;
  sourceUrl?: string;
} | null> {
  const wanted = slugOrPath.trim();
  if (!wanted) return null;
  const wantedLow = wanted.toLowerCase();
  const entries = await loadBundledSkillCatalog();
  const entry = entries.find(
    (e) =>
      e.slug.toLowerCase() === wantedLow ||
      e.name.toLowerCase() === wantedLow ||
      e.relPath.toLowerCase() === wantedLow,
  );
  const targetSlug = entry?.slug || wanted;
  const raw = readSkillFromBundledPack(targetSlug, entry?.relPath);
  if (!raw || !raw.trim()) return null;
  const parsed = parseSkillFrontmatter(raw, entry?.name || targetSlug);
  return {
    slug: entry?.slug || makeSlug(targetSlug),
    name: parsed.name || entry?.name || targetSlug,
    description: parsed.description || entry?.description || `Built-in skill (${targetSlug})`,
    category: entry?.category,
    content: parsed.content,
    sourceUrl: entry?.sourceUrl,
  };
}

export async function listBuiltInSkillsPage(params: {
  query?: string;
  category?: string;
  offset?: number;
  limit?: number;
} = {}): Promise<{
  total: number;
  filteredTotal: number;
  categories: Array<{ id: string; count: number }>;
  items: RemoteCatalogSkill[];
}> {
  const entries = await loadBundledSkillCatalog();
  const catCounts = new Map<string, number>();
  for (const e of entries) {
    const c = (e.category || 'general').toLowerCase();
    catCounts.set(c, (catCounts.get(c) ?? 0) + 1);
  }
  const categories = Array.from(catCounts.entries())
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));

  const wantedCat = (params.category || 'all').trim().toLowerCase();
  const catFiltered =
    wantedCat && wantedCat !== 'all' && wantedCat !== 'custom'
      ? entries.filter((e) => (e.category || 'general').toLowerCase() === wantedCat)
      : entries;

  const q = (params.query || '').trim();
  const matched = q
    ? searchSkillCatalogEntries(q, catFiltered, new Set(), Math.min(500, catFiltered.length || 1))
    : [...catFiltered].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.name.localeCompare(b.name));

  const offset = Math.max(0, Math.floor(params.offset ?? 0));
  const limit = Math.max(1, Math.min(200, Math.floor(params.limit ?? 50)));
  return {
    total: entries.length,
    filteredTotal: matched.length,
    categories,
    items: matched.slice(offset, offset + limit),
  };
}

export async function installSkillFromCatalog(params: {
  store: AnddyStore;
  slugOrPath: string;
  repoSlug?: string;
  pat?: string;
}): Promise<{ ok: boolean; skill?: SkillItem; alreadyExisted?: boolean; skills: SkillItem[]; message: string }> {
  const settings = await params.store.getSettings();
  const pat = (params.pat ?? settings.githubPat ?? '').trim();
  const wanted = params.slugOrPath.trim();
  const wantedLow = wanted.toLowerCase();

  // Check if already installed locally — NEVER re-download or overwrite a locked local skill!
  const localSkills = await params.store.listSkills();
  const already = localSkills.find(
    (s) => s.slug.toLowerCase() === wantedLow || s.name.toLowerCase() === wantedLow,
  );
  if (already) {
    return {
      ok: true,
      skill: already,
      alreadyExisted: true,
      skills: localSkills,
      message: `Skill "${already.name}" is already permanently installed on this PC.`,
    };
  }

  const catalog = await syncRemoteSkillCatalog({
    store: params.store,
    repoSlug: params.repoSlug,
    pat,
    force: false,
  });
  const entry = catalog.entries.find(
    (e) =>
      e.slug.toLowerCase() === wantedLow ||
      e.name.toLowerCase() === wantedLow ||
      e.relPath.toLowerCase() === wantedLow,
  );

  if (!entry) {
    return {
      ok: false,
      skills: localSkills,
      message: `Skill "${wanted}" not found in catalog ${catalog.repoSlug} (${catalog.totalCount} indexed).`,
    };
  }

  let raw = '';
  let sourceLabel = entry.repoSlug;

  // Primary source: instant offline extraction from built-in skills-pack.zip (0ms, zero PAT!)
  if (entry.repoSlug.toLowerCase() === DEFAULT_CATALOG_REPO.toLowerCase()) {
    const bundledRaw = readSkillFromBundledPack(entry.slug, entry.relPath);
    if (bundledRaw) {
      raw = bundledRaw;
      sourceLabel = 'built-in skill pack';
    }
  }

  // Secondary source: GitHub fetch (for custom repos or newly pushed remote skills)
  if (!raw.trim()) {
    const encodedPath = encodeRepoPath(entry.relPath);
    const rawHeaders = pat ? { Authorization: `Bearer ${pat}` } : undefined;
    const rawRes = await fetch(
      `https://raw.githubusercontent.com/${entry.repoSlug}/${encodeURIComponent(entry.branch)}/${encodedPath}`,
      { headers: rawHeaders, signal: AbortSignal.timeout(15000) },
    ).catch(() => null);
    if (rawRes && rawRes.ok) {
      raw = await rawRes.text();
    } else {
      const apiRes = await fetch(
        `https://api.github.com/repos/${entry.repoSlug}/contents/${encodedPath}?ref=${encodeURIComponent(entry.branch)}`,
        { headers: ghHeaders(pat, 'application/vnd.github.raw'), signal: AbortSignal.timeout(15000) },
      ).catch(() => null);
      if (apiRes && apiRes.ok) {
        const text = await apiRes.text();
        if (text.trim().startsWith('{')) {
          try {
            const json = JSON.parse(text) as { content?: string; encoding?: string };
            if (json.encoding === 'base64' && json.content) {
              raw = Buffer.from(json.content.replace(/\s+/g, ''), 'base64').toString('utf8');
            } else {
              raw = text;
            }
          } catch {
            raw = text;
          }
        } else {
          raw = text;
        }
      }
    }
  }

  if (!raw.trim()) {
    return {
      ok: false,
      skills: localSkills,
      message: `Could not load "${entry.relPath}" from ${entry.repoSlug}.`,
    };
  }

  const parsed = parseSkillFrontmatter(raw, entry.name);
  const savedList = await params.store.saveSkill({
    slug: entry.slug,
    name: parsed.name || entry.name,
    description: parsed.description || entry.description,
    content: parsed.content,
    sourceUrl: entry.sourceUrl,
    enabled: true,
    locked: true,
    fromCatalog: true,
  });
  const installed = savedList.find((s) => s.slug.toLowerCase() === entry.slug.toLowerCase());

  return {
    ok: true,
    skill: installed,
    alreadyExisted: false,
    skills: savedList,
    message: `Installed "${installed?.name || entry.name}" permanently from ${sourceLabel}. It will stay on this PC forever.`,
  };
}
