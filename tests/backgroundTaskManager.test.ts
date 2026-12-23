import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BackgroundTaskManager } from '../electron/terminal/backgroundTaskManager';
import { InteractiveShellManager } from '../electron/terminal/interactiveShell';

describe('BackgroundTaskManager & InteractiveShellManager', () => {
  const managers: BackgroundTaskManager[] = [];

  afterEach(() => {
    while (managers.length > 0) {
      managers.pop()?.dispose();
    }
  });

  it('starts a background command, captures output, and completes cleanly', async () => {
    const mgr = new BackgroundTaskManager();
    managers.push(mgr);

    const cmd = process.platform === 'win32' ? 'Write-Output "HELLO_BG_TASK"' : 'echo HELLO_BG_TASK';
    const info = mgr.start(cmd, os.tmpdir(), 'Echo Test');
    expect(info.status).toBe('running');
    expect(mgr.list().some((t) => t.id === info.id)).toBe(true);

    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const cur = mgr.list().find((t) => t.id === info.id);
      if (cur && cur.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 120));
    }

    const res = mgr.getOutput(info.id);
    expect(res.ok).toBe(true);
    expect(res.task?.status).toBe('completed');
    expect(res.output).toContain('HELLO_BG_TASK');
  });

  it('kills a long-running background task cleanly', async () => {
    const mgr = new BackgroundTaskManager();
    managers.push(mgr);

    const cmd = process.platform === 'win32' ? 'Start-Sleep -Seconds 30' : 'sleep 30';
    const info = mgr.start(cmd, os.tmpdir(), 'Sleep Test');
    expect(info.status).toBe('running');

    const killed = mgr.kill(info.id);
    expect(killed.ok).toBe(true);
    expect(killed.task?.status).toBe('killed');
  });

  it('supports mid-line cursor editing and Tab completion in InteractiveShellManager', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-shell-'));
    try {
      await fs.writeFile(path.join(tmpDir, 'alpha-report.txt'), 'ok', 'utf8');
      const shell = new InteractiveShellManager(() => {}, tmpDir);

      shell.processInput('helo');
      shell.processInput('\x1b[D'); // Left -> before 'o'
      shell.processInput('l'); // -> 'hello'
      expect(shell.getInputState()).toEqual({ lineBuf: 'hello', cursorPos: 4 });

      shell.processInput('\x1b[H'); // Home
      expect(shell.getInputState().cursorPos).toBe(0);
      shell.processInput('\x1b[F'); // End
      expect(shell.getInputState().cursorPos).toBe(5);
      shell.processInput('\x7f'); // Backspace -> 'hell'
      expect(shell.getInputState()).toEqual({ lineBuf: 'hell', cursorPos: 4 });

      // Clear and test Tab completion
      for (let i = 0; i < 4; i++) shell.processInput('\x7f');
      shell.processInput('cat alp');
      shell.processInput('\t');
      expect(shell.getInputState().lineBuf).toBe('cat alpha-report.txt');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
