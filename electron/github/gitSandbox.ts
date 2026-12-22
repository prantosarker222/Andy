import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GitSandboxStatus } from '../../shared/types';

const execFileAsync = promisify(execFile);

interface SandboxMeta {
  baseBranch: string;
  sandboxBranch: string;
  createdAt: number;
}

function metaPath(workingDirectory: string): string {
  return path.join(path.resolve(workingDirectory), '.andy', 'git-sandbox.json');
}

async function hasGitCli(): Promise<boolean> {
  try {
    await execFileAsync('git', ['--version'], { timeout: 3000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

async function isGitRepo(workingDirectory: string): Promise<boolean> {
  try {
    await fs.access(path.join(path.resolve(workingDirectory), '.git'));
    return true;
  } catch {
    return false;
  }
}

async function readMeta(workingDirectory: string): Promise<SandboxMeta | null> {
  try {
    const raw = await fs.readFile(metaPath(workingDirectory), 'utf8');
    const parsed = JSON.parse(raw) as SandboxMeta;
    if (parsed.baseBranch && parsed.sandboxBranch) return parsed;
    return null;
  } catch {
    return null;
  }
}

async function writeMeta(workingDirectory: string, meta: SandboxMeta | null): Promise<void> {
  const file = metaPath(workingDirectory);
  if (!meta) {
    await fs.rm(file, { force: true }).catch(() => {});
    return;
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(meta, null, 2), 'utf8');
}

async function git(cwd: string, args: string[], timeout = 10000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, timeout, windowsHide: true });
  return stdout.trim();
}

export async function getGitSandboxStatus(workingDirectory: string): Promise<GitSandboxStatus> {
  const cwd = path.resolve(workingDirectory);
  const cli = await hasGitCli();
  const repo = await isGitRepo(cwd);
  if (!cli || !repo) {
    return {
      active: false,
      isGitRepo: repo,
      hasGitCli: cli,
      currentBranch: '',
      changedFilesCount: 0,
    };
  }

  let currentBranch = '';
  let changedFilesCount = 0;
  let diffSummary = '';
  try {
    currentBranch = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  } catch {
    currentBranch = '';
  }
  try {
    const statusOut = await git(cwd, ['status', '--porcelain']);
    const lines = statusOut ? statusOut.split(/\r?\n/).filter(Boolean) : [];
    changedFilesCount = lines.length;
  } catch {
    changedFilesCount = 0;
  }
  try {
    const stat = await git(cwd, ['diff', '--shortstat']);
    diffSummary = stat || '';
  } catch {
    diffSummary = '';
  }

  const meta = await readMeta(cwd);
  const active = Boolean(meta && currentBranch === meta.sandboxBranch);
  return {
    active,
    isGitRepo: true,
    hasGitCli: true,
    currentBranch,
    baseBranch: active ? meta?.baseBranch : undefined,
    sandboxBranch: active ? meta?.sandboxBranch : undefined,
    changedFilesCount,
    diffSummary: diffSummary || undefined,
  };
}

export async function startGitSandbox(
  workingDirectory: string,
  label?: string,
): Promise<{ ok: boolean; status: GitSandboxStatus; message: string }> {
  const cwd = path.resolve(workingDirectory);
  const cur = await getGitSandboxStatus(cwd);
  if (!cur.hasGitCli) {
    return { ok: false, status: cur, message: 'Git CLI is not installed. Run System Doctor to install Git.' };
  }
  if (!cur.isGitRepo) {
    return { ok: false, status: cur, message: 'Current project folder is not a Git repository.' };
  }
  if (cur.active) {
    return { ok: true, status: cur, message: `Already inside sandbox branch "${cur.sandboxBranch}".` };
  }

  const baseBranch = cur.currentBranch || 'main';
  const safeLabel = (label || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const stamp = new Date().toISOString().replace(/[:.]/g, '').replace('T', '-').slice(0, 15);
  const sandboxBranch = `andy-sandbox/${safeLabel ? `${safeLabel}-` : ''}${stamp}`;

  try {
    await git(cwd, ['checkout', '-b', sandboxBranch]);
    await writeMeta(cwd, { baseBranch, sandboxBranch, createdAt: Date.now() });
    const status = await getGitSandboxStatus(cwd);
    return { ok: true, status, message: `Switched to safe sandbox branch "${sandboxBranch}" (base: ${baseBranch}).` };
  } catch (err) {
    return {
      ok: false,
      status: await getGitSandboxStatus(cwd),
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function mergeGitSandbox(
  workingDirectory: string,
): Promise<{ ok: boolean; status: GitSandboxStatus; message: string }> {
  const cwd = path.resolve(workingDirectory);
  const meta = await readMeta(cwd);
  const cur = await getGitSandboxStatus(cwd);
  if (!meta || !cur.active) {
    return { ok: false, status: cur, message: 'No active sandbox branch to merge.' };
  }

  try {
    const dirty = await git(cwd, ['status', '--porcelain']);
    if (dirty.trim()) {
      await git(cwd, ['add', '-A']);
      await git(cwd, ['commit', '-m', `Andy sandbox changes (${meta.sandboxBranch})`]);
    }
    await git(cwd, ['checkout', meta.baseBranch]);
    await git(cwd, ['merge', '--no-ff', meta.sandboxBranch, '-m', `Merge ${meta.sandboxBranch} into ${meta.baseBranch}`]);
    await git(cwd, ['branch', '-d', meta.sandboxBranch]).catch(() => {});
    await writeMeta(cwd, null);
    const next = await getGitSandboxStatus(cwd);
    return { ok: true, status: next, message: `Merged "${meta.sandboxBranch}" into "${meta.baseBranch}".` };
  } catch (err) {
    return {
      ok: false,
      status: await getGitSandboxStatus(cwd),
      message: `Merge failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function discardGitSandbox(
  workingDirectory: string,
): Promise<{ ok: boolean; status: GitSandboxStatus; message: string }> {
  const cwd = path.resolve(workingDirectory);
  const meta = await readMeta(cwd);
  const cur = await getGitSandboxStatus(cwd);
  if (!meta || !cur.active) {
    return { ok: false, status: cur, message: 'No active sandbox branch to discard.' };
  }

  try {
    await git(cwd, ['reset', '--hard', 'HEAD']);
    await git(cwd, ['clean', '-fd']);
    await git(cwd, ['checkout', meta.baseBranch]);
    await git(cwd, ['branch', '-D', meta.sandboxBranch]).catch(() => {});
    await writeMeta(cwd, null);
    const next = await getGitSandboxStatus(cwd);
    return { ok: true, status: next, message: `Discarded "${meta.sandboxBranch}" and returned to "${meta.baseBranch}".` };
  } catch (err) {
    return {
      ok: false,
      status: await getGitSandboxStatus(cwd),
      message: `Discard failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
