import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SkillItem } from '../../shared/types';
import { AnddyStore } from '../storage/store';
import { downloadResponseWithProgress } from '../utils/downloadProgress';

export interface ParsedGitHubTarget {
  owner: string;
  repo: string;
  branch?: string;
  subpath?: string;
  isBlob?: boolean;
}

export interface GitHubRepoInspection {
  fullName: string;
  description: string;
  defaultBranch: string;
  language: string;
  stars: number;
  url: string;
  hasPackageJson: boolean;
  hasPyproject: boolean;
  hasRequirementsTxt: boolean;
  skillFiles: string[];
  topEntries: string[];
  readmePreview: string;
}

export function parseGitHubUrl(input: string): ParsedGitHubTarget {
  const trimmed = input.trim().replace(/\.git$/i, '');
  const shortMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (shortMatch) {
    return { owner: shortMatch[1], repo: shortMatch[2] };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid GitHub repository or URL: "${input}"`);
  }

  if (!parsed.hostname.includes('github.com')) {
    throw new Error(`Not a GitHub URL: "${input}"`);
  }

  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error(`GitHub URL must include owner and repository: "${input}"`);
  }

  const owner = parts[0];
  const repo = parts[1];
  if (parts.length >= 4 && (parts[2] === 'tree' || parts[2] === 'blob')) {
    return {
      owner,
      repo,
      branch: parts[3],
      subpath: parts.slice(4).join('/'),
      isBlob: parts[2] === 'blob',
    };
  }
  return { owner, repo };
}

function ghHeaders(): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Andy-Agent/0.5',
  };
}

export async function inspectGitHubRepo(input: string): Promise<GitHubRepoInspection> {
  const target = parseGitHubUrl(input);
  const apiBase = `https://api.github.com/repos/${target.owner}/${target.repo}`;

  const metaRes = await fetch(apiBase, { headers: ghHeaders(), signal: AbortSignal.timeout(15000) });
  if (!metaRes.ok) {
    const errText = await metaRes.text().catch(() => metaRes.statusText);
    throw new Error(`GitHub API error (${metaRes.status}): ${errText}`);
  }
  const meta = (await metaRes.json()) as {
    full_name: string;
    description?: string;
    default_branch?: string;
    language?: string;
    stargazers_count?: number;
    html_url: string;
  };

  const branch = target.branch || meta.default_branch || 'main';
  let skillFiles: string[] = [];
  let topEntries: string[] = [];
  let hasPackageJson = false;
  let hasPyproject = false;
  let hasRequirementsTxt = false;

  const treeRes = await fetch(`${apiBase}/git/trees/${encodeURIComponent(branch)}?recursive=1`, {
    headers: ghHeaders(),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);

  if (treeRes && treeRes.ok) {
    const treeJson = (await treeRes.json()) as { tree?: Array<{ path: string; type: string }> };
    const items = treeJson.tree ?? [];
    topEntries = items
      .filter((i) => !i.path.includes('/'))
      .map((i) => (i.type === 'tree' ? `${i.path}/` : i.path))
      .slice(0, 30);
    hasPackageJson = items.some((i) => i.path === 'package.json');
    hasPyproject = items.some((i) => i.path === 'pyproject.toml');
    hasRequirementsTxt = items.some((i) => i.path === 'requirements.txt');

    const sub = target.subpath ? target.subpath.toLowerCase() : '';
    skillFiles = items
      .filter((i) => i.type === 'blob' && /(^|\/)SKILL\.md$/i.test(i.path))
      .map((i) => i.path)
      .filter((p) => !sub || p.toLowerCase().startsWith(sub));
  }

  let readmePreview = '';
  const readmeRes = await fetch(
    `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${encodeURIComponent(branch)}/README.md`,
    { signal: AbortSignal.timeout(10000) },
  ).catch(() => null);
  if (readmeRes && readmeRes.ok) {
    readmePreview = (await readmeRes.text()).slice(0, 3000);
  }

  return {
    fullName: meta.full_name,
    description: meta.description || '',
    defaultBranch: branch,
    language: meta.language || 'Unknown',
    stars: meta.stargazers_count ?? 0,
    url: meta.html_url,
    hasPackageJson,
    hasPyproject,
    hasRequirementsTxt,
    skillFiles,
    topEntries,
    readmePreview,
  };
}

function parseSkillFrontmatter(raw: string, fallbackName: string): { name: string; description: string; content: string } {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!fmMatch) {
    return {
      name: fallbackName,
      description: `Imported skill (${fallbackName})`,
      content: raw.trim(),
    };
  }
  const yaml = fmMatch[1];
  const body = fmMatch[2].trim();
  const nameMatch = yaml.match(/^name:\s*["']?(.+?)["']?$/m);
  const descMatch = yaml.match(/^description:\s*["']?(.+?)["']?$/m);
  return {
    name: nameMatch ? nameMatch[1].trim() : fallbackName,
    description: descMatch ? descMatch[1].trim() : `Imported skill (${fallbackName})`,
    content: body,
  };
}

export async function importSkillsFromGitHub(
  input: string,
  store: AnddyStore,
  specificPath?: string,
): Promise<{ imported: number; skills: SkillItem[]; message: string }> {
  const target = parseGitHubUrl(input);
  const inspection = await inspectGitHubRepo(input);
  const branch = target.branch || inspection.defaultBranch;

  let candidates: string[] = [];
  if (specificPath) {
    candidates = [specificPath];
  } else if (target.isBlob && target.subpath) {
    candidates = [target.subpath];
  } else {
    candidates = inspection.skillFiles.slice(0, 20);
  }

  if (candidates.length === 0) {
    // Fallback: import README.md as a reference skill if the repo has no SKILL.md files
    if (!inspection.readmePreview) {
      return {
        imported: 0,
        skills: await store.listSkills(),
        message: `No SKILL.md files or README.md found in ${inspection.fullName}.`,
      };
    }
    const skills = await store.saveSkill({
      slug: target.repo,
      name: inspection.fullName,
      description: inspection.description || `Knowledge imported from ${inspection.fullName}`,
      content: inspection.readmePreview,
      sourceUrl: inspection.url,
      enabled: true,
    });
    return {
      imported: 1,
      skills,
      message: `No SKILL.md found; saved ${inspection.fullName} README overview as a skill.`,
    };
  }

  let imported = 0;
  for (const relPath of candidates) {
    const rawUrl = `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${encodeURIComponent(branch)}/${relPath}`;
    const res = await fetch(rawUrl, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) continue;
    const raw = await res.text();
    const parts = relPath.split('/');
    const folderName = parts.length >= 2 ? parts[parts.length - 2] : target.repo;
    const parsed = parseSkillFrontmatter(raw, folderName);
    await store.saveSkill({
      slug: folderName,
      name: parsed.name,
      description: parsed.description,
      content: parsed.content,
      sourceUrl: `https://github.com/${target.owner}/${target.repo}/blob/${branch}/${relPath}`,
      enabled: true,
    });
    imported += 1;
  }

  const skills = await store.listSkills();
  return {
    imported,
    skills,
    message: `Imported ${imported} skill(s) from ${inspection.fullName}.`,
  };
}

export async function downloadAndExtractGitHubRepo(
  input: string,
  destParentDir: string,
  onProgress?: (barLine: string) => void,
): Promise<{ installedDir: string; inspection: GitHubRepoInspection }> {
  const target = parseGitHubUrl(input);
  const inspection = await inspectGitHubRepo(input);
  const branch = target.branch || inspection.defaultBranch;
  const zipUrl = `https://github.com/${target.owner}/${target.repo}/archive/refs/heads/${encodeURIComponent(branch)}.zip`;

  const res = await fetch(zipUrl, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) {
    throw new Error(`Failed to download repository archive (${res.status}): ${res.statusText}`);
  }
  const { buffer: buf } = await downloadResponseWithProgress({
    response: res,
    label: `${target.repo}.zip`,
    intervalMs: 1000,
    onProgress: (snap) => onProgress?.(snap.barLine),
  });
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anddy-gh-'));
  const zipPath = path.join(tmpDir, `${target.repo}.zip`);
  await fs.writeFile(zipPath, buf);

  const extractTmp = path.join(tmpDir, 'out');
  await fs.mkdir(extractTmp, { recursive: true });

  try {
    await new Promise<void>((resolve, reject) => {
      const proc = spawn('tar.exe', ['-xf', zipPath, '-C', extractTmp], { windowsHide: true });
      let errOut = '';
      proc.stderr.on('data', (d: Buffer) => {
        errOut += d.toString('utf8');
      });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`tar.exe exited with ${code}: ${errOut}`));
      });
    });

    const extractedEntries = await fs.readdir(extractTmp);
    const rootFolder = extractedEntries[0];
    if (!rootFolder) throw new Error('Extracted archive was empty.');

    const installedDir = path.join(path.resolve(destParentDir), target.repo);
    await fs.mkdir(path.dirname(installedDir), { recursive: true });
    await fs.rm(installedDir, { recursive: true, force: true });
    await fs.cp(path.join(extractTmp, rootFolder), installedDir, { recursive: true });
    return { installedDir, inspection };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
