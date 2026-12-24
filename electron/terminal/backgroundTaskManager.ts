import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import type { BackgroundTaskInfo, BackgroundTaskStatus } from '../../shared/types';

const MAX_OUTPUT_BYTES = 64 * 1024;
const TAIL_CHARS = 2000;
const NOTIFY_THROTTLE_MS = 500;

interface ManagedTask {
  id: string;
  label: string;
  command: string;
  cwd: string;
  status: BackgroundTaskStatus;
  exitCode?: number;
  startedAt: number;
  finishedAt?: number;
  output: string;
  proc: ChildProcess | null;
}

export class BackgroundTaskManager {
  private tasks = new Map<string, ManagedTask>();
  private onChange?: (tasks: BackgroundTaskInfo[]) => void;
  private onTaskFinished?: (task: BackgroundTaskInfo) => void;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    onChange?: (tasks: BackgroundTaskInfo[]) => void,
    onTaskFinished?: (task: BackgroundTaskInfo) => void,
  ) {
    this.onChange = onChange;
    this.onTaskFinished = onTaskFinished;
  }

  private notifyFinished(task: ManagedTask) {
    if (task.status === 'completed' || task.status === 'failed') {
      try {
        this.onTaskFinished?.(this.toInfo(task));
      } catch {
        // Ignore notification errors
      }
    }
  }

  private toInfo(t: ManagedTask): BackgroundTaskInfo {
    return {
      id: t.id,
      label: t.label,
      command: t.command,
      cwd: t.cwd,
      status: t.status,
      exitCode: t.exitCode,
      startedAt: t.startedAt,
      finishedAt: t.finishedAt,
      outputTail: t.output.slice(-TAIL_CHARS),
    };
  }

  private emitNow() {
    if (this.notifyTimer) {
      clearTimeout(this.notifyTimer);
      this.notifyTimer = null;
    }
    this.onChange?.(this.list());
  }

  private emitThrottled() {
    if (!this.onChange || this.notifyTimer) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      this.onChange?.(this.list());
    }, NOTIFY_THROTTLE_MS);
  }

  private appendOutput(task: ManagedTask, chunk: string) {
    if (!chunk) return;
    const combined = task.output + chunk;
    task.output = combined.length > MAX_OUTPUT_BYTES ? combined.slice(-MAX_OUTPUT_BYTES) : combined;
    this.emitThrottled();
  }

  list(): BackgroundTaskInfo[] {
    return Array.from(this.tasks.values())
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((t) => this.toInfo(t));
  }

  getOutput(taskId: string): { ok: boolean; task?: BackgroundTaskInfo; output: string; error?: string } {
    const task = this.tasks.get(taskId);
    if (!task) return { ok: false, output: '', error: `Background task not found: ${taskId}` };
    return { ok: true, task: this.toInfo(task), output: task.output };
  }

  start(command: string, cwd?: string, label?: string): BackgroundTaskInfo {
    const cleanCmd = command.trim();
    const resolvedCwd = cwd?.trim() || os.homedir();
    const id = `bg_${crypto.randomUUID().slice(0, 8)}`;
    const task: ManagedTask = {
      id,
      label: label?.trim() || cleanCmd.slice(0, 48) || 'Background Task',
      command: cleanCmd,
      cwd: resolvedCwd,
      status: 'running',
      startedAt: Date.now(),
      output: '',
      proc: null,
    };

    const shellBin = process.platform === 'win32' ? 'powershell.exe' : 'bash';
    const args =
      process.platform === 'win32'
        ? [
            '-NoLogo',
            '-NoProfile',
            '-Command',
            `try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}; ${cleanCmd}`,
          ]
        : ['-lc', cleanCmd];

    const proc = spawn(shellBin, args, {
      cwd: resolvedCwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    task.proc = proc;
    this.tasks.set(id, task);

    proc.stdout.on('data', (d: Buffer) => this.appendOutput(task, d.toString('utf8')));
    proc.stderr.on('data', (d: Buffer) => this.appendOutput(task, d.toString('utf8')));
    proc.on('error', (err) => {
      if (task.status === 'running') {
        task.status = 'failed';
        task.exitCode = -1;
        task.finishedAt = Date.now();
        this.appendOutput(task, `\n[Error: ${err.message}]\n`);
        task.proc = null;
        this.emitNow();
        this.notifyFinished(task);
      }
    });
    proc.on('close', (code) => {
      const wasRunning = task.status === 'running';
      if (wasRunning) {
        task.exitCode = code ?? 0;
        task.status = task.exitCode === 0 ? 'completed' : 'failed';
        task.finishedAt = Date.now();
      }
      task.proc = null;
      this.emitNow();
      if (wasRunning) this.notifyFinished(task);
    });

    this.emitNow();
    return this.toInfo(task);
  }

  adopt(params: {
    proc: ChildProcess;
    command: string;
    cwd: string;
    label?: string;
    initialOutput?: string;
    startedAt?: number;
  }): BackgroundTaskInfo {
    const cleanCmd = params.command.trim();
    const id = `bg_${crypto.randomUUID().slice(0, 8)}`;
    const task: ManagedTask = {
      id,
      label: params.label?.trim() || cleanCmd.slice(0, 48) || 'Running Command',
      command: cleanCmd,
      cwd: params.cwd.trim() || os.homedir(),
      status: 'running',
      startedAt: params.startedAt ?? Date.now(),
      output: (params.initialOutput || '').slice(-MAX_OUTPUT_BYTES),
      proc: params.proc,
    };
    this.tasks.set(id, task);

    const proc = params.proc;
    if (proc.exitCode !== null) {
      task.exitCode = proc.exitCode;
      task.status = proc.exitCode === 0 ? 'completed' : 'failed';
      task.finishedAt = Date.now();
      task.proc = null;
      this.emitNow();
      this.notifyFinished(task);
      return this.toInfo(task);
    }

    proc.stdout?.on('data', (d: Buffer) => this.appendOutput(task, d.toString('utf8')));
    proc.stderr?.on('data', (d: Buffer) => this.appendOutput(task, d.toString('utf8')));
    proc.on('error', (err) => {
      if (task.status === 'running') {
        task.status = 'failed';
        task.exitCode = -1;
        task.finishedAt = Date.now();
        this.appendOutput(task, `\n[Error: ${err.message}]\n`);
        task.proc = null;
        this.emitNow();
        this.notifyFinished(task);
      }
    });
    proc.on('close', (code) => {
      const wasRunning = task.status === 'running';
      if (wasRunning) {
        task.exitCode = code ?? 0;
        task.status = task.exitCode === 0 ? 'completed' : 'failed';
        task.finishedAt = Date.now();
      }
      task.proc = null;
      this.emitNow();
      if (wasRunning) this.notifyFinished(task);
    });

    this.appendOutput(task, `\n[Continued seamlessly in background task ${id}]\n`);
    this.emitNow();
    return this.toInfo(task);
  }

  sendInput(taskId: string, input: string): { ok: boolean; error?: string } {
    const task = this.tasks.get(taskId);
    if (!task) return { ok: false, error: `Background task not found: ${taskId}` };
    if (task.status !== 'running' || !task.proc || task.proc.killed) {
      return { ok: false, error: 'Task is not running.' };
    }
    if (!task.proc.stdin) {
      return { ok: false, error: 'This task was promoted from a non-interactive command and does not accept stdin.' };
    }
    try {
      const payload = input.endsWith('\n') ? input : `${input}\n`;
      task.proc.stdin.write(payload);
      this.appendOutput(task, `> ${payload}`);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  kill(taskId: string): { ok: boolean; task?: BackgroundTaskInfo; error?: string } {
    const task = this.tasks.get(taskId);
    if (!task) return { ok: false, error: `Background task not found: ${taskId}` };
    if (task.status === 'running') {
      task.status = 'killed';
      task.finishedAt = Date.now();
      const proc = task.proc;
      task.proc = null;
      if (proc && !proc.killed) {
        if (process.platform === 'win32' && proc.pid) {
          spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
        } else {
          proc.kill('SIGTERM');
        }
      }
      this.appendOutput(task, '\n[Killed]\n');
      this.emitNow();
    }
    return { ok: true, task: this.toInfo(task) };
  }

  clearFinished(): BackgroundTaskInfo[] {
    let removed = false;
    for (const [id, task] of this.tasks.entries()) {
      if (task.status !== 'running') {
        this.tasks.delete(id);
        removed = true;
      }
    }
    if (removed) this.emitNow();
    return this.list();
  }

  dispose(): void {
    if (this.notifyTimer) {
      clearTimeout(this.notifyTimer);
      this.notifyTimer = null;
    }
    for (const task of this.tasks.values()) {
      if (task.status === 'running' && task.proc && !task.proc.killed) {
        const proc = task.proc;
        task.status = 'killed';
        task.finishedAt = Date.now();
        task.proc = null;
        if (process.platform === 'win32' && proc.pid) {
          spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
        } else {
          proc.kill('SIGTERM');
        }
      }
    }
  }
}
