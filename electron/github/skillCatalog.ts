import fs from 'node:fs/promises';
import path from 'node:path';
import type { RemoteCatalogSkill, SkillCatalogState, SkillItem } from '../../shared/types';
import { AnddyStore } from '../storage/store';
import { isDiscoverableSkillFile, parseSkillFrontmatter } from './githubInspector';

const CATALOG_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const CATALOG_CACHE_FILENAME = 'skills-catalog-cache.json';

function cleanRepoSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

function ghHeaders(pat?: string, accept = 'application/vnd.github+json'): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': 'Andy-Skill-Catalog/1.3.9',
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
      .slice(0, 48) || 'skill'
  );
}

function getCachePath(store: AnddyStore): string {
  return path.join(store.getGlobalDataDir(), CATALOG_CACHE_FILENAME);
}

interface CatalogCacheFile {
  repoSlug: string;
  branch: string;
  syncedAt: number;
  entries: RemoteCatalogSkill[];
}

export async function loadCachedSkillCatalog(store: AnddyStore): Promise<CatalogCacheFile | null> {
  try {
    const raw = await fs.readFile(getCachePath(store), 'utf8');
    const parsed = JSON.parse(raw) as Partial<CatalogCacheFile>;
    if (!parsed || typeof parsed.repoSlug !== 'string' || !Array.isArray(parsed.entries)) {
      return null;
    }
    return {
      repoSlug: parsed.repoSlug,
      branch: typeof parsed.branch === 'string' && parsed.branch ? parsed.branch : 'main',
      syncedAt: typeof parsed.syncedAt === 'number' ? parsed.syncedAt : 0,
      entries: parsed.entries,
    };
  } catch {
    return null;
  }
}

async function saveCatalogCache(store: AnddyStore, cache: CatalogCacheFile): Promise<void> {
  const cachePath = getCachePath(store);
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  const tmpPath = `${cachePath}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(cache, null, 2), 'utf8');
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

/**
 * Syncs the remote GitHub skill catalog index (supports 200-500+ skills efficiently).
 * Prefers `andy-skills-backup/catalog.json` (1 single request), then `skills.json`,
 * then falls back to scanning the GitHub Git Tree API (`?recursive=1`).
 */
export async function syncRemoteSkillCatalog(params: {
  store: AnddyStore;
  repoSlug?: string;
  pat?: string;
  force?: boolean;
}): Promise<SkillCatalogState> {
  const settings = await params.store.getSettings();
  const repoSlug = cleanRepoSlug(
    params.repoSlug ?? settings.skillsCatalogRepo ?? settings.githubRepo ?? 'prantosarker222/Andy',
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

  const cached = await loadCachedSkillCatalog(params.store);
  const isFresh =
    !params.force &&
    cached &&
    cached.repoSlug.toLowerCase() === repoSlug.toLowerCase() &&
    Date.now() - cached.syncedAt < CATALOG_CACHE_TTL_MS &&
    cached.entries.length > 0;

  if (isFresh && cached) {
    return {
      repoSlug: cached.repoSlug,
      branch: cached.branch,
      syncedAt: cached.syncedAt,
      totalCount: cached.entries.length,
      entries: cached.entries,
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
            .map((item) => {
              const slug = makeSlug(item.slug || item.name || 'skill');
              const relPath = item.relPath || `andy-skills-backup/${slug}/SKILL.md`;
              return {
                slug,
                name: (item.name || slug).trim(),
                description: (item.description || `Skill from ${repoSlug}`).trim(),
                tags: Array.isArray(item.tags) ? item.tags.map(String) : undefined,
                relPath,
                repoSlug,
                branch,
                sourceUrl: item.sourceUrl || `https://github.com/${repoSlug}/blob/${branch}/${relPath}`,
              };
            });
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

    const cache: CatalogCacheFile = {
      repoSlug,
      branch,
      syncedAt: Date.now(),
      entries,
    };
    await saveCatalogCache(params.store, cache);

    return {
      repoSlug,
      branch,
      syncedAt: cache.syncedAt,
      totalCount: entries.length,
      entries,
      fromCache: false,
    };
  } catch (err) {
    // Graceful fallback to stale cache when offline or rate-limited
    if (cached && cached.entries.length > 0) {
      return {
        repoSlug: cached.repoSlug,
        branch: cached.branch,
        syncedAt: cached.syncedAt,
        totalCount: cached.entries.length,
        entries: cached.entries,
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
 * Weighted keyword search across 200-500+ cached remote catalog skills.
 * Supports English and Bangla queries cleanly.
 */
export function searchSkillCatalogEntries(
  query: string,
  entries: RemoteCatalogSkill[],
  installedSlugs: Set<string>,
  limit = 8,
): Array<RemoteCatalogSkill & { score: number; alreadyInstalled: boolean }> {
  const tokens = query
    .toLowerCase()
    .split(/[\s,.;:!?'"()[\]{}/\\|_+-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) {
    return entries.slice(0, limit).map((entry) => ({
      ...entry,
      score: 0,
      alreadyInstalled: installedSlugs.has(entry.slug.toLowerCase()),
    }));
  }

  const scored: Array<RemoteCatalogSkill & { score: number; alreadyInstalled: boolean }> = [];
  for (const entry of entries) {
    const slugLow = entry.slug.toLowerCase();
    const nameLow = entry.name.toLowerCase();
    const descLow = entry.description.toLowerCase();
    const pathLow = entry.relPath.toLowerCase();
    const tagsLow = (entry.tags ?? []).join(' ').toLowerCase();

    let score = 0;
    for (const tok of tokens) {
      if (slugLow === tok) score += 12;
      else if (slugLow.includes(tok)) score += 7;
      if (nameLow.includes(tok)) score += 6;
      if (tagsLow.includes(tok)) score += 5;
      if (descLow.includes(tok)) score += 3;
      if (pathLow.includes(tok)) score += 2;
    }
    if (score > 0) {
      scored.push({
        ...entry,
        score,
        alreadyInstalled: installedSlugs.has(slugLow),
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, Math.max(1, Math.min(30, limit)));
}

/**
 * Downloads a single skill from the GitHub catalog on-demand and saves it
 * permanently into Andy's global skills vault (`locked: true`, never auto-deleted).
 */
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

  const encodedPath = encodeRepoPath(entry.relPath);
  const rawHeaders = pat ? { Authorization: `Bearer ${pat}` } : undefined;
  let raw = '';

  const rawRes = await fetch(
    `https://raw.githubusercontent.com/${entry.repoSlug}/${encodeURIComponent(entry.branch)}/${encodedPath}`,
    { headers: rawHeaders, signal: AbortSignal.timeout(15000) },
  ).catch(() => null);
  if (rawRes && rawRes.ok) {
    raw = await rawRes.text();
  } else {
    const apiRes = await fetch(
      `https://api.github.com/repos/${entry.repoSlug}/contents/${encodedPath}?ref=${encodeURIComponent(entry.branch)}`,
      { headers: ghHeaders(pat), signal: AbortSignal.timeout(15000) },
    ).catch(() => null);
    if (apiRes && apiRes.ok) {
      const json = (await apiRes.json()) as { content?: string; encoding?: string };
      if (json.encoding === 'base64' && json.content) {
        raw = Buffer.from(json.content.replace(/\s+/g, ''), 'base64').toString('utf8');
      }
    }
  }

  if (!raw.trim()) {
    return {
      ok: false,
      skills: localSkills,
      message: `Could not download "${entry.relPath}" from ${entry.repoSlug}.`,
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
    message: `Downloaded & permanently installed "${installed?.name || entry.name}" from ${entry.repoSlug}. It will stay on this PC forever.`,
  };
}
