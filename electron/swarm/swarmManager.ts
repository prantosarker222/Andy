import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { SwarmMessage, SwarmState, SwarmWorkerInfo, SwarmWorkerStatus } from '../../shared/types';

const execFileAsync = promisify(execFile);

async function hasGitCli(): Promise<boolean> {
  try {
    await execFileAsync('git', ['--version'], { timeout: 3000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

async function isGitRepo(dir: string): Promise<boolean> {
  try {
    await fs.access(path.join(path.resolve(dir), '.git'));
    return true;
  } catch {
    return false;
  }
}

async function git(cwd: string, args: string[], timeout = 15000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, timeout, windowsHide: true });
  return stdout.trim();
}

export class SwarmManager {
  private workers = new Map<string, SwarmWorkerInfo>();
  private messages: SwarmMessage[] = [];
  private onChange?: (state: SwarmState) => void;

  constructor(onChange?: (state: SwarmState) => void) {
    this.onChange = onChange;
  }

  getState(): SwarmState {
    return {
      workers: Array.from(this.workers.values()).sort((a, b) => b.startedAt - a.startedAt),
      messages: [...this.messages],
    };
  }

  private emit() {
    this.onChange?.(this.getState());
  }

  async prepareWorkerWorkspace(
    workingDirectory: string,
    workerName: string,
    isolatedWorktree: boolean,
  ): Promise<{ workspacePath: string; branchName?: string }> {
    const resolved = path.resolve(workingDirectory);
    if (!isolatedWorktree) {
      return { workspacePath: resolved };
    }
    const cli = await hasGitCli();
    const repo = await isGitRepo(resolved);
    if (!cli || !repo) {
      return { workspacePath: resolved };
    }

    const safeName = workerName
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'worker';
    const stamp = Date.now().toString(36);
    const branchName = `andy-swarm/${safeName}-${stamp}`;
    const wtRoot = path.join(os.tmpdir(), 'andy-swarm');
    const wtPath = path.join(wtRoot, `${safeName}-${stamp}`);
    try {
      await fs.mkdir(wtRoot, { recursive: true });
      await git(resolved, ['worktree', 'add', '-b', branchName, wtPath]);
      return { workspacePath: wtPath, branchName };
    } catch {
      return { workspacePath: resolved };
    }
  }

  registerWorker(info: {
    id?: string;
    name: string;
    role: string;
    task: string;
    workspacePath: string;
    branchName?: string;
  }): SwarmWorkerInfo {
    const id = info.id || `sw_${crypto.randomUUID().slice(0, 6)}`;
    const worker: SwarmWorkerInfo = {
      id,
      name: info.name,
      role: info.role,
      task: info.task,
      status: 'running',
      workspacePath: info.workspacePath,
      branchName: info.branchName,
      startedAt: Date.now(),
    };
    this.workers.set(id, worker);
    this.emit();
    return worker;
  }

  completeWorker(id: string, status: Exclude<SwarmWorkerStatus, 'running'>, summary: string): void {
    const w = this.workers.get(id);
    if (!w) return;
    w.status = status;
    w.summary = summary.slice(0, 800);
    w.finishedAt = Date.now();
    this.emit();
  }

  postMessage(sender: string, text: string): SwarmState {
    const cleanText = text.trim();
    if (!cleanText) return this.getState();
    this.messages.push({
      id: `sm_${crypto.randomUUID().slice(0, 8)}`,
      sender: sender.trim() || 'coordinator',
      text: cleanText.slice(0, 2000),
      timestamp: Date.now(),
    });
    if (this.messages.length > 100) {
      this.messages = this.messages.slice(-100);
    }
    this.emit();
    return this.getState();
  }

  async mergeWorker(workerId: string, repoDir: string): Promise<{ ok: boolean; message: string; state: SwarmState }> {
    const w = this.workers.get(workerId);
    if (!w || !w.branchName) {
      return { ok: false, message: 'No isolated worktree branch for this worker.', state: this.getState() };
    }
    const resolvedRepo = path.resolve(repoDir);
    try {
      const dirty = await git(w.workspacePath, ['status', '--porcelain']).catch(() => '');
      if (dirty.trim()) {
        await git(w.workspacePath, ['add', '-A']);
        await git(w.workspacePath, ['commit', '-m', `Swarm worker ${w.name}: ${w.role}`]);
      }
      await git(resolvedRepo, ['merge', '--no-ff', w.branchName, '-m', `Merge ${w.branchName} (${w.role})`]);
      await git(resolvedRepo, ['worktree', 'remove', '--force', w.workspacePath]).catch(() => {});
      await git(resolvedRepo, ['branch', '-d', w.branchName]).catch(() => {});
      const mergedBranch = w.branchName;
      w.branchName = undefined;
      w.workspacePath = resolvedRepo;
      this.postMessage('coordinator', `Merged ${mergedBranch} (${w.name}) into current branch.`);
      return { ok: true, message: `Merged ${mergedBranch}.`, state: this.getState() };
    } catch (err) {
      await git(resolvedRepo, ['merge', '--abort']).catch(() => {});
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, message: `Merge failed (aborted cleanly): ${msg}`, state: this.getState() };
    }
  }

  async discardWorker(workerId: string, repoDir: string): Promise<{ ok: boolean; message: string; state: SwarmState }> {
    const w = this.workers.get(workerId);
    if (!w || !w.branchName) {
      return { ok: false, message: 'No isolated worktree branch for this worker.', state: this.getState() };
    }
    const resolvedRepo = path.resolve(repoDir);
    try {
      await git(resolvedRepo, ['worktree', 'remove', '--force', w.workspacePath]).catch(() => {});
      await git(resolvedRepo, ['branch', '-D', w.branchName]).catch(() => {});
      const dropped = w.branchName;
      w.branchName = undefined;
      w.workspacePath = resolvedRepo;
      this.postMessage('coordinator', `Discarded worktree branch ${dropped} (${w.name}).`);
      return { ok: true, message: `Discarded ${dropped}.`, state: this.getState() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, message: `Discard failed: ${msg}`, state: this.getState() };
    }
  }

  clear(): SwarmState {
    this.workers.clear();
    this.messages = [];
    this.emit();
    return this.getState();
  }
}
