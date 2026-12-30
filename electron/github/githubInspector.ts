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

function ghHeaders(pat?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Andy-Agent/1.6.10',
  };
  if (pat?.trim()) {
    headers.Authorization = `Bearer ${pat.trim()}`;
  }
  return headers;
}

function encodeRepoPath(relPath: string): string {
  return relPath.split('/').map(encodeURIComponent).join('/');
}

const SKILL_ROOT_DOCS = new Set([
  'agents.md',
  'claude.md',
  'gemini.md',
  '.cursorrules',
  'system_prompt.md',
  'instructions.md',
  '.github/copilot-instructions.md',
]);

export function isDiscoverableSkillFile(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  if (/(^|\/)skill\.md$/i.test(lower)) return true;
  if (SKILL_ROOT_DOCS.has(lower)) return true;
  if (/(^|\/)(commands|rules|agents|prompts|workflows|skills)\/[^/]+\.md$/i.test(lower)) {
    // Skip directory index READMEs inside those folders
    if (/(^|\/)readme\.md$/i.test(lower)) return false;
    return true;
  }
  return false;
}

export async function inspectGitHubRepo(input: string, pat?: string): Promise<GitHubRepoInspection> {
  const target = parseGitHubUrl(input);
  const apiBase = `https://api.github.com/repos/${target.owner}/${target.repo}`;

  const metaRes = await fetch(apiBase, { headers: ghHeaders(pat), signal: AbortSignal.timeout(15000) });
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
    headers: ghHeaders(pat),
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
    const allBlobs = items.filter((i) => i.type === 'blob').map((i) => i.path);
    const exactSkills = allBlobs
      .filter((p) => /(^|\/)SKILL\.md$/i.test(p))
      .filter((p) => !sub || p.toLowerCase().startsWith(sub));
    const discovered = allBlobs
      .filter((p) => isDiscoverableSkillFile(p))
      .filter((p) => !sub || p.toLowerCase().startsWith(sub));
    // Prefer SKILL.md first, then additional agent/rule/prompt/command markdown files
    skillFiles = exactSkills.length > 0 ? exactSkills : discovered;
  }

  let readmePreview = '';
  const readmeHeaders = pat?.trim() ? { Authorization: `Bearer ${pat.trim()}` } : undefined;
  const readmeRes = await fetch(
    `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${encodeURIComponent(branch)}/README.md`,
    { headers: readmeHeaders, signal: AbortSignal.timeout(10000) },
  ).catch(() => null);
  if (readmeRes && readmeRes.ok) {
    readmePreview = (await readmeRes.text()).slice(0, 12000);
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

export function parseSkillFrontmatter(
  raw: string,
  fallbackName: string,
): { name: string; description: string; content: string } {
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
  pat?: string,
): Promise<{ imported: number; skills: SkillItem[]; message: string }> {
  const settings = await store.getSettings().catch(() => null);
  const authPat = pat ?? settings?.githubPat;
  const target = parseGitHubUrl(input);
  const inspection = await inspectGitHubRepo(input, authPat);
  const branch = target.branch || inspection.defaultBranch;

  const MAX_IMPORT_PER_REPO = 50;
  let totalAvailable = 0;
  let candidates: string[] = [];
  if (specificPath) {
    candidates = [specificPath];
    totalAvailable = 1;
  } else if (target.isBlob && target.subpath) {
    candidates = [target.subpath];
    totalAvailable = 1;
  } else {
    totalAvailable = inspection.skillFiles.length;
    candidates = inspection.skillFiles.slice(0, MAX_IMPORT_PER_REPO);
  }

  if (candidates.length === 0) {
    // Fallback: import README.md as a reference skill if the repo has no skill/rule markdown files
    if (!inspection.readmePreview) {
      return {
        imported: 0,
        skills: await store.listSkills(),
        message: `No SKILL.md, rule/prompt markdown, or README.md found in ${inspection.fullName}.`,
      };
    }
    const skills = await store.saveSkill({
      slug: target.repo,
      name: inspection.fullName,
      description: inspection.description || `Knowledge imported from ${inspection.fullName}`,
      content: inspection.readmePreview,
      sourceUrl: inspection.url,
      enabled: true,
      locked: true,
    });
    return {
      imported: 1,
      skills,
      message: `No SKILL.md found; learned ${inspection.fullName} README overview as a skill.`,
    };
  }

  const rawHeaders = authPat?.trim() ? { Authorization: `Bearer ${authPat.trim()}` } : undefined;
  let imported = 0;
  for (const relPath of candidates) {
    const encodedPath = encodeRepoPath(relPath);
    const rawUrl = `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${encodeURIComponent(branch)}/${encodedPath}`;
    let res = await fetch(rawUrl, { headers: rawHeaders, signal: AbortSignal.timeout(12000) }).catch(() => null);
    let raw = '';
    if (res && res.ok) {
      raw = await res.text();
    } else if (authPat?.trim()) {
      // Fallback to GitHub Contents API for private repos
      const apiRes = await fetch(
        `https://api.github.com/repos/${target.owner}/${target.repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
        { headers: ghHeaders(authPat), signal: AbortSignal.timeout(12000) },
      ).catch(() => null);
      if (apiRes && apiRes.ok) {
        const json = (await apiRes.json()) as { content?: string; encoding?: string };
        if (json.encoding === 'base64' && json.content) {
          raw = Buffer.from(json.content.replace(/\s+/g, ''), 'base64').toString('utf8');
        }
      }
    }
    if (!raw.trim()) continue;
    const parts = relPath.split('/');
    const fileName = parts[parts.length - 1];
    const isGenericSkillMd = /^skill\.md$/i.test(fileName);
    const fallbackSlug = isGenericSkillMd && parts.length >= 2
      ? parts[parts.length - 2]
      : `${target.repo}-${fileName.replace(/\.(md|txt)$/i, '')}`;
    const parsed = parseSkillFrontmatter(raw, fallbackSlug);
    await store.saveSkill({
      slug: fallbackSlug,
      name: parsed.name,
      description: parsed.description,
      content: parsed.content,
      sourceUrl: `https://github.com/${target.owner}/${target.repo}/blob/${branch}/${relPath}`,
      enabled: true,
      locked: true,
    });
    imported += 1;
  }

  const skills = await store.listSkills();
  const capNote = totalAvailable > MAX_IMPORT_PER_REPO ? ` (first ${MAX_IMPORT_PER_REPO} of ${totalAvailable})` : '';
  return {
    imported,
    skills,
    message: `Imported ${imported} skill(s) from ${inspection.fullName}${capNote}.`,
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
