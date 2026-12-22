import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GitChangedFile, GitWorkspaceStatus } from '../../shared/types';

const execFileAsync = promisify(execFile);

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.andy',
  'dist',
  'dist-electron',
  'release',
  '__pycache__',
  '.venv',
]);

const SKIP_FILES = new Set(['.env', '.env.local', '.env.production']);
const SECRET_PATTERN =
  /(github_pat_[A-Za-z0-9_]{20,}|ghp_[A-Za-z0-9]{20,}|nvapi-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{25,}|xoxb-[A-Za-z0-9-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

async function loadGitignoreRules(rootDir: string): Promise<string[]> {
  try {
    const raw = await fs.readFile(path.join(rootDir, '.gitignore'), 'utf8');
    return raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('!'));
  } catch {
    return [];
  }
}

function isIgnoredByRules(relPath: string, name: string, isDir: boolean, rules: string[]): boolean {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  for (const rawRule of rules) {
    const dirOnly = rawRule.endsWith('/');
    const rule = rawRule.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!rule) continue;
    if (dirOnly && !isDir) {
      if (norm.startsWith(`${rule}/`)) return true;
      continue;
    }
    if (rule.startsWith('*.')) {
      if (name.endsWith(rule.slice(1))) return true;
      continue;
    }
    if (norm === rule || name === rule || norm.startsWith(`${rule}/`)) {
      return true;
    }
  }
  return false;
}

async function collectWorkspaceFiles(
  rootDir: string,
  curDir: string,
  out: string[],
  limit = 200,
  ignoreRules?: string[],
): Promise<void> {
  if (out.length >= limit) return;
  const rules = ignoreRules ?? (await loadGitignoreRules(rootDir));
  let entries;
  try {
    entries = await fs.readdir(curDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= limit) break;
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.DS_Store')) continue;
    const full = path.join(curDir, entry.name);
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    if (isIgnoredByRules(rel, entry.name, entry.isDirectory(), rules)) continue;
    if (entry.isDirectory()) {
      await collectWorkspaceFiles(rootDir, full, out, limit, rules);
    } else if (entry.isFile() && !SKIP_FILES.has(entry.name)) {
      out.push(rel);
    }
  }
}

export async function getGitWorkspaceStatus(params: {
  workingDirectory: string;
  repoSlug?: string;
  hasPat: boolean;
}): Promise<GitWorkspaceStatus> {
  const workingDirectory = path.resolve(params.workingDirectory);
  let hasGitCli = false;
  let isGitRepo = false;
  let branch = 'main';
  let files: GitChangedFile[] = [];

  try {
    await fs.access(path.join(workingDirectory, '.git'));
    isGitRepo = true;
  } catch {
    isGitRepo = false;
  }

  try {
    await execFileAsync('git', ['--version'], { timeout: 3000 });
    hasGitCli = true;
  } catch {
    hasGitCli = false;
  }

  if (hasGitCli && isGitRepo) {
    try {
      const { stdout: branchOut } = await execFileAsync(
        'git',
        ['rev-parse', '--abbrev-ref', 'HEAD'],
        { cwd: workingDirectory, timeout: 4000 },
      );
      if (branchOut.trim()) branch = branchOut.trim();
    } catch {
      // Keep default branch
    }
    try {
      const { stdout } = await execFileAsync('git', ['status', '--porcelain'], {
        cwd: workingDirectory,
        timeout: 5000,
      });
      files = stdout
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
        .filter(Boolean)
        .map((line) => {
          const code = line.slice(0, 2);
          const p = line.slice(3).trim();
          let status: GitChangedFile['status'] = 'modified';
          if (code.includes('?')) status = 'untracked';
          else if (code.includes('A')) status = 'added';
          else if (code.includes('D')) status = 'deleted';
          return { path: p, status };
        });
    } catch {
      // Fallback below
    }
  }

  if (files.length === 0) {
    const walked: string[] = [];
    await collectWorkspaceFiles(workingDirectory, workingDirectory, walked, 120);
    files = walked.map((p) => ({ path: p, status: 'workspace' as const }));
  }

  return {
    workingDirectory,
    isGitRepo,
    hasGitCli,
    branch,
    repoSlug: params.repoSlug || 'prantosarker222/Andy',
    hasPat: params.hasPat,
    files,
  };
}

export async function syncWorkspaceToGitHub(params: {
  workingDirectory: string;
  repoSlug: string;
  pat: string;
  commitMessage: string;
}): Promise<{ ok: boolean; committedFiles: number; sha?: string; message: string }> {
  const token = params.pat.trim();
  if (!token) {
    return {
      ok: false,
      committedFiles: 0,
      message: 'Missing GitHub Personal Access Token (save it in the Git panel or Settings).',
    };
  }
  const cleanSlug = params.repoSlug
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!/^[^/]+\/[^/]+$/.test(cleanSlug)) {
    return {
      ok: false,
      committedFiles: 0,
      message: 'Repository must be in "owner/repo" format (e.g. prantosarker222/Andy).',
    };
  }

  const rootDir = path.resolve(params.workingDirectory);
  if (rootDir.toLowerCase() === path.resolve(os.homedir()).toLowerCase()) {
    return {
      ok: false,
      committedFiles: 0,
      message: 'Refusing to sync your entire home directory to GitHub. Select a dedicated project folder first.',
    };
  }
  const relFiles: string[] = [];
  await collectWorkspaceFiles(rootDir, rootDir, relFiles, 250);
  if (relFiles.length === 0) {
    return { ok: false, committedFiles: 0, message: 'No files found in workspace to sync.' };
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'Andy-Desktop-Sync',
  };
  const apiBase = `https://api.github.com/repos/${cleanSlug}`;

  const repoRes = await fetch(apiBase, { headers, signal: AbortSignal.timeout(15000) });
  if (!repoRes.ok) {
    const errText = await repoRes.text().catch(() => repoRes.statusText);
    return {
      ok: false,
      committedFiles: 0,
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
      message: `Could not read branch "${branch}" (${refRes.status}): ${errText.slice(0, 160)}`,
    };
  }
  const refJson = (await refRes.json()) as { object?: { sha?: string } };
  const headSha = refJson.object?.sha;
  if (!headSha) {
    return { ok: false, committedFiles: 0, message: 'Could not determine HEAD commit SHA.' };
  }

  const commitRes = await fetch(`${apiBase}/git/commits/${headSha}`, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  const commitJson = (await commitRes.json()) as { tree?: { sha?: string } };
  const baseTreeSha = commitJson.tree?.sha;
  if (!baseTreeSha) {
    return { ok: false, committedFiles: 0, message: 'Could not read base tree SHA.' };
  }

  const treeEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  let skippedSecrets = 0;

  for (const rel of relFiles) {
    const full = path.join(rootDir, rel);
    const buf = await fs.readFile(full);
    if (buf.byteLength > 2 * 1024 * 1024) continue;
    const textCheck = buf.toString('utf8');
    if (SECRET_PATTERN.test(textCheck)) {
      skippedSecrets += 1;
      continue;
    }
    const blobRes = await fetch(`${apiBase}/git/blobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: buf.toString('base64'), encoding: 'base64' }),
      signal: AbortSignal.timeout(20000),
    });
    if (!blobRes.ok) continue;
    const blobJson = (await blobRes.json()) as { sha?: string };
    if (blobJson.sha) {
      treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: blobJson.sha });
    }
  }

  if (treeEntries.length === 0) {
    return { ok: false, committedFiles: 0, message: 'No eligible files could be uploaded.' };
  }

  const treeRes = await fetch(`${apiBase}/git/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }),
    signal: AbortSignal.timeout(20000),
  });
  const treeJson = (await treeRes.json()) as { sha?: string; message?: string };
  if (!treeRes.ok || !treeJson.sha) {
    return {
      ok: false,
      committedFiles: 0,
      message: `Tree creation failed: ${treeJson.message || treeRes.status}`,
    };
  }

  const newCommitRes = await fetch(`${apiBase}/git/commits`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: params.commitMessage.trim() || 'Sync workspace via Andy',
      tree: treeJson.sha,
      parents: [headSha],
    }),
    signal: AbortSignal.timeout(20000),
  });
  const newCommitJson = (await newCommitRes.json()) as { sha?: string; message?: string };
  if (!newCommitRes.ok || !newCommitJson.sha) {
    return {
      ok: false,
      committedFiles: 0,
      message: `Commit creation failed: ${newCommitJson.message || newCommitRes.status}`,
    };
  }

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
      message: `Branch update failed (${updateRefRes.status}): ${errText.slice(0, 160)}`,
    };
  }

  return {
    ok: true,
    committedFiles: treeEntries.length,
    sha: newCommitJson.sha,
    message: `Synced ${treeEntries.length} file(s) to ${cleanSlug}@${branch} (${newCommitJson.sha.slice(0, 7)})${skippedSecrets ? ` — skipped ${skippedSecrets} file(s) with tokens` : ''}.`,
  };
}
