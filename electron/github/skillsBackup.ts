import type { SkillItem } from '../../shared/types';
import { AnddyStore } from '../storage/store';
import { parseSkillFrontmatter } from './githubInspector';

const BACKUP_FOLDER = 'andy-skills-backup';
const SECRET_PATTERN =
  /(github_pat_[A-Za-z0-9_]{20,}|ghp_[A-Za-z0-9]{20,}|nvapi-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{25,}|xoxb-[A-Za-z0-9-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

function cleanRepoSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

function ghHeaders(pat: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'Andy-Skills-Backup/1.3.6',
  };
  if (pat.trim()) {
    headers.Authorization = `Bearer ${pat.trim()}`;
  }
  return headers;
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
 * user's GitHub repository via GitHub Git Data API (no local git CLI required,
 * never touches or overwrites application source code).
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

  const safeSkills: SkillItem[] = [];
  let skippedSecrets = 0;
  for (const s of skills) {
    if (SECRET_PATTERN.test(s.content || '') || SECRET_PATTERN.test(s.description || '')) {
      skippedSecrets++;
      continue;
    }
    safeSkills.push(s);
  }
  if (safeSkills.length === 0) {
    return {
      ok: false,
      committedFiles: 0,
      repoSlug,
      message: 'Backup aborted: all skills matched secret patterns (remove tokens from skill text first).',
    };
  }

  const catalogIndex = safeSkills.map((s) => ({
    slug: s.slug,
    name: s.name,
    description: s.description,
    relPath: `${BACKUP_FOLDER}/${s.slug}/SKILL.md`,
    sourceUrl: s.sourceUrl,
  }));

  const filesToUpload: Array<{ path: string; content: string }> = [
    { path: `${BACKUP_FOLDER}/skills.json`, content: JSON.stringify(safeSkills, null, 2) },
    { path: `${BACKUP_FOLDER}/catalog.json`, content: JSON.stringify(catalogIndex, null, 2) },
  ];
  for (const s of safeSkills) {
    const md = [
      '---',
      `name: ${s.name}`,
      `description: ${s.description}`,
      s.sourceUrl ? `sourceUrl: ${s.sourceUrl}` : '',
      `enabled: ${s.enabled}`,
      '---',
      '',
      s.content,
      '',
    ]
      .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''))
      .join('\n');
    filesToUpload.push({ path: `${BACKUP_FOLDER}/${s.slug}/SKILL.md`, content: md });
  }

  const treeEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  for (const file of filesToUpload) {
    const blobRes = await fetch(`${apiBase}/git/blobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        content: Buffer.from(file.content, 'utf8').toString('base64'),
        encoding: 'base64',
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!blobRes.ok) {
      const errText = await blobRes.text().catch(() => blobRes.statusText);
      return {
        ok: false,
        committedFiles: 0,
        repoSlug,
        message: `Failed uploading ${file.path} (${blobRes.status}): ${errText.slice(0, 140)}`,
      };
    }
    const blobJson = (await blobRes.json()) as { sha: string };
    treeEntries.push({ path: file.path, mode: '100644', type: 'blob', sha: blobJson.sha });
  }

  const newTreeRes = await fetch(`${apiBase}/git/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }),
    signal: AbortSignal.timeout(15000),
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
    `Backup ${safeSkills.length} Andy skill(s) to ${BACKUP_FOLDER}/`;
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
    committedFiles: safeSkills.length,
    repoSlug,
    sha: newCommitJson.sha,
    message: `Backed up ${safeSkills.length} skill(s) to ${repoSlug}/${BACKUP_FOLDER}${secretNote}.`,
  };
}

/**
 * Restores Andy skills from `<BACKUP_FOLDER>/` in the user's GitHub repository,
 * additively merging them into both the global skills vault and active project.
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

  // Primary: fetch structured skills.json via Contents API (works for private repos too)
  const indexRes = await fetch(
    `${apiBase}/contents/${BACKUP_FOLDER}/skills.json?ref=${encodeURIComponent(branch)}`,
    { headers, signal: AbortSignal.timeout(15000) },
  );

  let restoredCount = 0;
  if (indexRes.ok) {
    const fileJson = (await indexRes.json()) as { content?: string; encoding?: string };
    const decoded =
      fileJson.encoding === 'base64' && fileJson.content
        ? Buffer.from(fileJson.content.replace(/\s+/g, ''), 'base64').toString('utf8')
        : '';
    if (decoded) {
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
    }
  }

  // Fallback: scan individual SKILL.md files under BACKUP_FOLDER/
  const treeRes = await fetch(`${apiBase}/git/trees/${encodeURIComponent(branch)}?recursive=1`, {
    headers,
    signal: AbortSignal.timeout(15000),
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
    const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
    const contentRes = await fetch(`${apiBase}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`, {
      headers,
      signal: AbortSignal.timeout(12000),
    });
    if (!contentRes.ok) continue;
    const fileJson = (await contentRes.json()) as { content?: string; encoding?: string };
    const raw =
      fileJson.encoding === 'base64' && fileJson.content
        ? Buffer.from(fileJson.content.replace(/\s+/g, ''), 'base64').toString('utf8')
        : '';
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
