import type { SkillItem } from '../../shared/types';
import { AnddyStore } from '../storage/store';
import { parseSkillFrontmatter } from './githubInspector';

const BACKUP_FOLDER = 'andy-skills-backup';
const BLOB_UPLOAD_CONCURRENCY = 5;
const SECRET_PATTERN =
  /(github_pat_[A-Za-z0-9_]{20,}|ghp_[A-Za-z0-9]{20,}|nvapi-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{25,}|xoxb-[A-Za-z0-9-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

function cleanRepoSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

function ghHeaders(pat: string, accept = 'application/vnd.github+json'): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'Content-Type': 'application/json',
    'User-Agent': 'Andy-Skills-Backup/1.6.10',
  };
  if (pat.trim()) {
    headers.Authorization = `Bearer ${pat.trim()}`;
  }
  return headers;
}

function encodeRepoPath(relPath: string): string {
  return relPath.split('/').map(encodeURIComponent).join('/');
}

/**
 * Fetches a file from GitHub without hitting the 1 MB JSON base64 limit on `/contents/`.
 * Uses `Accept: application/vnd.github.raw` first (handles up to 100 MB including private repos),
 * with fallback to `raw.githubusercontent.com` and standard JSON base64 for mocks/compatibility.
 */
async function fetchGitHubFileText(params: {
  repoSlug: string;
  branch: string;
  relPath: string;
  pat: string;
}): Promise<string | null> {
  const { repoSlug, branch, relPath, pat } = params;
  const encodedPath = encodeRepoPath(relPath);
  const apiUrl = `https://api.github.com/repos/${repoSlug}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;

  const res = await fetch(apiUrl, {
    headers: ghHeaders(pat, 'application/vnd.github.raw'),
    signal: AbortSignal.timeout(20000),
  }).catch(() => null);

  if (res && res.ok) {
    const text = await res.text();
    // Compatibility: if a server/mock ignored Accept: raw and returned Contents JSON envelope
    if (text.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(text) as { content?: string; encoding?: string };
        if (parsed && !Array.isArray(parsed) && parsed.encoding === 'base64' && typeof parsed.content === 'string') {
          return Buffer.from(parsed.content.replace(/\s+/g, ''), 'base64').toString('utf8');
        }
      } catch {
        // Fall through and return raw text
      }
    }
    return text;
  }

  const rawHeaders = pat.trim() ? { Authorization: `Bearer ${pat.trim()}` } : undefined;
  const rawRes = await fetch(
    `https://raw.githubusercontent.com/${repoSlug}/${encodeURIComponent(branch)}/${encodedPath}`,
    { headers: rawHeaders, signal: AbortSignal.timeout(20000) },
  ).catch(() => null);
  if (rawRes && rawRes.ok) {
    return rawRes.text();
  }
  return null;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, async () => {
    while (nextIdx < items.length) {
      const current = nextIdx++;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}

function buildSkillMarkdown(s: SkillItem): string {
  return [
    '---',
    `name: ${s.name}`,
    `description: ${s.description}`,
    s.sourceUrl ? `sourceUrl: ${s.sourceUrl}` : '',
    `enabled: ${s.enabled}`,
    s.locked ? 'locked: true' : '',
    s.fromCatalog ? 'fromCatalog: true' : '',
    '---',
    '',
    s.content,
    '',
  ]
    .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n');
}

export interface SkillsBackupResult {
  ok: boolean;
  committedFiles: number;
  repoSlug?: string;
  sha?: string;
  message: string;
}

export interface SkillsRestoreResult {
  ok: boolean;
  restoredCount: number;
  skills: SkillItem[];
  message: string;
}

/**
 * Backs up all globally persisted Andy skills to `<BACKUP_FOLDER>/` inside the
 * user's GitHub repository via GitHub Git Data API.
 * - ALWAYS merges additively with existing remote `skills.json` / `catalog.json`
 *   so backing up 3 local skills NEVER wipes out 497 other skills in a shared catalog repo!
 * - Skips unchanged `SKILL.md` blobs and uploads changed ones with bounded concurrency (5).
 */
export async function backupSkillsToGitHub(params: {
  store: AnddyStore;
  repoSlug?: string;
  pat?: string;
  commitMessage?: string;
}): Promise<SkillsBackupResult> {
  const settings = await params.store.getSettings();
  const token = (params.pat ?? settings.githubPat ?? '').trim();
  const repoSlug = cleanRepoSlug(params.repoSlug ?? settings.githubRepo ?? 'prantosarker222/Andy');

  if (!token) {
    return {
      ok: false,
      committedFiles: 0,
      repoSlug,
      message: 'Missing GitHub Personal Access Token (add it in Settings or Git panel first).',
    };
  }
  if (!/^[^/]+\/[^/]+$/.test(repoSlug)) {
    return {
      ok: false,
      committedFiles: 0,
      repoSlug,
      message: 'Repository must be in "owner/repo" format (e.g. prantosarker222/Andy).',
    };
  }

  const skills = await params.store.listSkills();
  if (skills.length === 0) {
    return { ok: false, committedFiles: 0, repoSlug, message: 'No skills installed to back up yet.' };
  }

  const headers = ghHeaders(token);
  const apiBase = `https://api.github.com/repos/${repoSlug}`;

  const repoRes = await fetch(apiBase, { headers, signal: AbortSignal.timeout(15000) });
  if (!repoRes.ok) {
    const errText = await repoRes.text().catch(() => repoRes.statusText);
    return {
      ok: false,
      committedFiles: 0,
      repoSlug,
      message: `GitHub repo lookup failed (${repoRes.status}): ${errText.slice(0, 160)}`,
    };
  }
  const repoInfo = (await repoRes.json()) as { default_branch?: string };
  const branch = repoInfo.default_branch || 'main';

  const refRes = await fetch(`${apiBase}/git/ref/heads/${encodeURIComponent(branch)}`, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!refRes.ok) {
    const errText = await refRes.text().catch(() => refRes.statusText);
    return {
      ok: false,
      committedFiles: 0,
      repoSlug,
      message: `Could not read branch "${branch}" (${refRes.status}): ${errText.slice(0, 160)}`,
    };
  }
  const refJson = (await refRes.json()) as { object?: { sha?: string } };
  const headSha = refJson.object?.sha;
  if (!headSha) {
    return { ok: false, committedFiles: 0, repoSlug, message: 'Could not determine HEAD commit SHA.' };
  }

  const commitRes = await fetch(`${apiBase}/git/commits/${headSha}`, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  const commitJson = (await commitRes.json()) as { tree?: { sha?: string } };
  const baseTreeSha = commitJson.tree?.sha;
  if (!baseTreeSha) {
    return { ok: false, committedFiles: 0, repoSlug, message: 'Could not read base tree SHA.' };
  }

  // Filter local skills through secret scanner first
  const safeLocalSkills: SkillItem[] = [];
  let skippedSecrets = 0;
  for (const s of skills) {
    if (SECRET_PATTERN.test(s.content || '') || SECRET_PATTERN.test(s.description || '')) {
      skippedSecrets++;
      continue;
    }
    safeLocalSkills.push(s);
  }
  if (safeLocalSkills.length === 0) {
    return {
      ok: false,
      committedFiles: 0,
      repoSlug,
      message: 'Backup aborted: all skills matched secret patterns (remove tokens from skill text first).',
    };
  }

  // Fetch existing remote skills.json & catalog.json so we MERGE ADDITIVELY (never shrink remote catalog!)
  let existingRemoteSkills: SkillItem[] = [];
  const remoteSkillsText = await fetchGitHubFileText({
    repoSlug,
    branch,
    relPath: `${BACKUP_FOLDER}/skills.json`,
    pat: token,
  });
  if (remoteSkillsText) {
    try {
      const parsed = JSON.parse(remoteSkillsText);
      if (Array.isArray(parsed)) existingRemoteSkills = parsed as SkillItem[];
    } catch {
      existingRemoteSkills = [];
    }
  }
  const remoteBySlug = new Map<string, SkillItem>();
  for (const rs of existingRemoteSkills) {
    if (rs?.slug) remoteBySlug.set(rs.slug.toLowerCase(), rs);
  }

  const mergedBySlug = new Map<string, SkillItem>(remoteBySlug);
  const changedLocalSkills: SkillItem[] = [];
  for (const ls of safeLocalSkills) {
    const key = ls.slug.toLowerCase();
    const prevRemote = remoteBySlug.get(key);
    if (!prevRemote || (ls.updatedAt ?? 0) > (prevRemote.updatedAt ?? 0) || ls.content !== prevRemote.content) {
      mergedBySlug.set(key, ls);
      changedLocalSkills.push(ls);
    } else if (!prevRemote.locked && ls.locked) {
      mergedBySlug.set(key, { ...prevRemote, locked: true, fromCatalog: ls.fromCatalog ?? prevRemote.fromCatalog });
      changedLocalSkills.push(mergedBySlug.get(key)!);
    }
  }

  const mergedSkills = Array.from(mergedBySlug.values()).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

  // Merge catalog index additively with any existing remote catalog.json entries (handles external 500-skill catalogs!)
  let existingCatalogEntries: Array<{
    slug: string;
    name: string;
    description: string;
    relPath: string;
    sourceUrl?: string;
    tags?: string[];
  }> = [];
  const remoteCatalogText = await fetchGitHubFileText({
    repoSlug,
    branch,
    relPath: `${BACKUP_FOLDER}/catalog.json`,
    pat: token,
  });
  if (remoteCatalogText) {
    try {
      const parsed = JSON.parse(remoteCatalogText);
      if (Array.isArray(parsed)) existingCatalogEntries = parsed;
    } catch {
      existingCatalogEntries = [];
    }
  }
  const catalogBySlug = new Map<
    string,
    { slug: string; name: string; description: string; relPath: string; sourceUrl?: string; tags?: string[] }
  >();
  for (const entry of existingCatalogEntries) {
    if (entry?.slug) catalogBySlug.set(entry.slug.toLowerCase(), entry);
  }
  for (const s of mergedSkills) {
    catalogBySlug.set(s.slug.toLowerCase(), {
      slug: s.slug,
      name: s.name,
      description: s.description,
      relPath: `${BACKUP_FOLDER}/${s.slug}/SKILL.md`,
      sourceUrl: s.sourceUrl,
    });
  }
  const catalogIndex = Array.from(catalogBySlug.values()).sort((a, b) => a.slug.localeCompare(b.slug));

  if (changedLocalSkills.length === 0 && remoteSkillsText && remoteCatalogText) {
    return {
      ok: true,
      committedFiles: 0,
      repoSlug,
      message: `All ${safeLocalSkills.length} local skill(s) are already up to date in ${repoSlug}/${BACKUP_FOLDER} (${catalogIndex.length} total remote).`,
    };
  }

  const filesToUpload: Array<{ path: string; content: string }> = [
    { path: `${BACKUP_FOLDER}/skills.json`, content: JSON.stringify(mergedSkills, null, 2) },
    { path: `${BACKUP_FOLDER}/catalog.json`, content: JSON.stringify(catalogIndex, null, 2) },
    ...changedLocalSkills.map((s) => ({
      path: `${BACKUP_FOLDER}/${s.slug}/SKILL.md`,
      content: buildSkillMarkdown(s),
    })),
  ];

  // Upload blobs with bounded concurrency (5 parallel) for fast, rate-limit-friendly 300-500 skill backups
  const uploadResults = await mapWithConcurrency(filesToUpload, BLOB_UPLOAD_CONCURRENCY, async (file) => {
    const blobRes = await fetch(`${apiBase}/git/blobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        content: Buffer.from(file.content, 'utf8').toString('base64'),
        encoding: 'base64',
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!blobRes.ok) {
      const errText = await blobRes.text().catch(() => blobRes.statusText);
      return { ok: false as const, error: `Failed uploading ${file.path} (${blobRes.status}): ${errText.slice(0, 140)}` };
    }
    const blobJson = (await blobRes.json()) as { sha: string };
    return { ok: true as const, entry: { path: file.path, mode: '100644', type: 'blob', sha: blobJson.sha } };
  });

  const failedUpload = uploadResults.find((r) => !r.ok);
  if (failedUpload && !failedUpload.ok) {
    return { ok: false, committedFiles: 0, repoSlug, message: failedUpload.error };
  }
  const treeEntries = uploadResults.map((r) => (r as { ok: true; entry: { path: string; mode: string; type: string; sha: string } }).entry);

  const newTreeRes = await fetch(`${apiBase}/git/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }),
    signal: AbortSignal.timeout(20000),
  });
  if (!newTreeRes.ok) {
    const errText = await newTreeRes.text().catch(() => newTreeRes.statusText);
    return {
      ok: false,
      committedFiles: 0,
      repoSlug,
      message: `Could not create Git tree (${newTreeRes.status}): ${errText.slice(0, 140)}`,
    };
  }
  const newTreeJson = (await newTreeRes.json()) as { sha: string };

  const message =
    params.commitMessage?.trim() ||
    `Backup ${changedLocalSkills.length} updated Andy skill(s) to ${BACKUP_FOLDER}/ (${catalogIndex.length} total)`;
  const newCommitRes = await fetch(`${apiBase}/git/commits`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message, tree: newTreeJson.sha, parents: [headSha] }),
    signal: AbortSignal.timeout(15000),
  });
  if (!newCommitRes.ok) {
    const errText = await newCommitRes.text().catch(() => newCommitRes.statusText);
    return {
      ok: false,
      committedFiles: 0,
      repoSlug,
      message: `Could not create Git commit (${newCommitRes.status}): ${errText.slice(0, 140)}`,
    };
  }
  const newCommitJson = (await newCommitRes.json()) as { sha: string };

  const updateRefRes = await fetch(`${apiBase}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ sha: newCommitJson.sha }),
    signal: AbortSignal.timeout(15000),
  });
  if (!updateRefRes.ok) {
    const errText = await updateRefRes.text().catch(() => updateRefRes.statusText);
    return {
      ok: false,
      committedFiles: 0,
      repoSlug,
      message: `Could not update branch "${branch}" (${updateRefRes.status}): ${errText.slice(0, 140)}`,
    };
  }

  const secretNote = skippedSecrets > 0 ? ` (${skippedSecrets} skipped due to secret scan)` : '';
  return {
    ok: true,
    committedFiles: changedLocalSkills.length,
    repoSlug,
    sha: newCommitJson.sha,
    message: `Backed up ${changedLocalSkills.length} skill(s) to ${repoSlug}/${BACKUP_FOLDER} (${catalogIndex.length} total in catalog)${secretNote}.`,
  };
}

/**
 * Restores Andy skills from `<BACKUP_FOLDER>/` in the user's GitHub repository,
 * additively merging them into both the global skills vault and active project
 * while preserving `locked` and `fromCatalog` flags.
 */
export async function restoreSkillsFromGitHub(params: {
  store: AnddyStore;
  repoSlug?: string;
  pat?: string;
}): Promise<SkillsRestoreResult> {
  const settings = await params.store.getSettings();
  const token = (params.pat ?? settings.githubPat ?? '').trim();
  const repoSlug = cleanRepoSlug(params.repoSlug ?? settings.githubRepo ?? 'prantosarker222/Andy');

  if (!/^[^/]+\/[^/]+$/.test(repoSlug)) {
    return {
      ok: false,
      restoredCount: 0,
      skills: await params.store.listSkills(),
      message: 'Repository must be in "owner/repo" format (e.g. prantosarker222/Andy).',
    };
  }

  const headers = ghHeaders(token);
  const apiBase = `https://api.github.com/repos/${repoSlug}`;

  const repoRes = await fetch(apiBase, { headers, signal: AbortSignal.timeout(15000) });
  if (!repoRes.ok) {
    return {
      ok: false,
      restoredCount: 0,
      skills: await params.store.listSkills(),
      message: `Could not access GitHub repo ${repoSlug} (${repoRes.status}).`,
    };
  }
  const repoInfo = (await repoRes.json()) as { default_branch?: string };
  const branch = repoInfo.default_branch || 'main';

  // Primary: fetch skills.json using raw accept header (supports files >1 MB!)
  const decoded = await fetchGitHubFileText({
    repoSlug,
    branch,
    relPath: `${BACKUP_FOLDER}/skills.json`,
    pat: token,
  });

  let restoredCount = 0;
  if (decoded) {
    try {
      const parsed = JSON.parse(decoded) as SkillItem[];
      if (Array.isArray(parsed)) {
        const existing = await params.store.listSkills();
        const existingBySlug = new Map(existing.map((s) => [s.slug.toLowerCase(), s]));
        for (const remote of parsed) {
          if (!remote?.name || !remote?.content) continue;
          const slugKey = (remote.slug || remote.name).toLowerCase();
          const local = existingBySlug.get(slugKey);
          if (!local || (remote.updatedAt ?? 0) >= (local.updatedAt ?? 0)) {
            await params.store.saveSkill({
              slug: remote.slug,
              name: remote.name,
              description: remote.description || remote.name,
              content: remote.content,
              sourceUrl: remote.sourceUrl,
              enabled: remote.enabled ?? true,
              autoLearned: remote.autoLearned,
              locked: remote.locked ?? local?.locked,
              fromCatalog: remote.fromCatalog ?? local?.fromCatalog,
            });
            restoredCount++;
          }
        }
        const finalSkills = await params.store.listSkills();
        return {
          ok: true,
          restoredCount,
          skills: finalSkills,
          message: `Restored ${restoredCount} skill(s) from ${repoSlug}/${BACKUP_FOLDER}.`,
        };
      }
    } catch {
      // Fall through to tree scan fallback
    }
  }

  // Fallback: scan individual SKILL.md files under BACKUP_FOLDER/
  const treeRes = await fetch(`${apiBase}/git/trees/${encodeURIComponent(branch)}?recursive=1`, {
    headers,
    signal: AbortSignal.timeout(20000),
  });
  if (!treeRes.ok) {
    return {
      ok: false,
      restoredCount: 0,
      skills: await params.store.listSkills(),
      message: `No skills backup found in ${repoSlug}/${BACKUP_FOLDER}.`,
    };
  }
  const treeJson = (await treeRes.json()) as { tree?: Array<{ path: string; type: string }> };
  const skillPaths = (treeJson.tree ?? [])
    .filter((i) => i.type === 'blob' && i.path.startsWith(`${BACKUP_FOLDER}/`) && /SKILL\.md$/i.test(i.path))
    .map((i) => i.path);

  if (skillPaths.length === 0) {
    return {
      ok: false,
      restoredCount: 0,
      skills: await params.store.listSkills(),
      message: `No skills backup found in ${repoSlug}/${BACKUP_FOLDER}.`,
    };
  }

  for (const relPath of skillPaths) {
    const raw = await fetchGitHubFileText({ repoSlug, branch, relPath, pat: token });
    if (!raw) continue;
    const parts = relPath.split('/');
    const folderName = parts.length >= 2 ? parts[parts.length - 2] : 'skill';
    const parsed = parseSkillFrontmatter(raw, folderName);
    await params.store.saveSkill({
      slug: folderName,
      name: parsed.name,
      description: parsed.description,
      content: parsed.content,
      sourceUrl: `https://github.com/${repoSlug}/blob/${branch}/${relPath}`,
      enabled: true,
      locked: true,
    });
    restoredCount++;
  }

  const finalSkills = await params.store.listSkills();
  return {
    ok: true,
    restoredCount,
    skills: finalSkills,
    message: `Restored ${restoredCount} skill(s) from ${repoSlug}/${BACKUP_FOLDER}.`,
  };
}
