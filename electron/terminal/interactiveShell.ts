import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import os from 'node:os';

export class InteractiveShellManager {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private cwd = os.homedir();
  private onData: (chunk: string) => void;

  constructor(onData: (chunk: string) => void, initialCwd?: string) {
    this.onData = onData;
    if (initialCwd?.trim()) this.cwd = initialCwd.trim();
  }

  private normalizeForXterm(chunk: string): string {
    return chunk.replace(/\r?\n/g, '\r\n');
  }

  start(cwd?: string): { ok: boolean; cwd: string } {
    if (cwd?.trim()) this.cwd = cwd.trim();
    if (this.proc && !this.proc.killed) {
      return { ok: true, cwd: this.cwd };
    }

    const shellBin = process.platform === 'win32' ? 'powershell.exe' : 'bash';
    const args =
      process.platform === 'win32'
        ? ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', '-']
        : ['-i'];

    this.proc = spawn(shellBin, args, {
      cwd: this.cwd,
      env: { ...process.env, TERM: 'xterm-256color' },
      windowsHide: true,
    });

    this.proc.stdout.on('data', (buf: Buffer) => {
      this.onData(this.normalizeForXterm(buf.toString('utf8')));
    });
    this.proc.stderr.on('data', (buf: Buffer) => {
      this.onData(`\x1b[31m${this.normalizeForXterm(buf.toString('utf8'))}\x1b[0m`);
    });
    this.proc.on('close', (code) => {
      this.onData(`\r\n\x1b[33m[Shell exited with code ${code ?? 0}]\x1b[0m\r\n`);
      this.proc = null;
    });

    if (process.platform === 'win32') {
      this.proc.stdin.write('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n');
      this.proc.stdin.write('Write-Host "Andy Interactive PowerShell Ready ($(Get-Location))" -ForegroundColor Cyan\n');
      this.proc.stdin.write('Write-Host "PS> " -NoNewline -ForegroundColor Green\n');
    }

    return { ok: true, cwd: this.cwd };
  }

  write(data: string) {
    if (!this.proc || this.proc.killed) {
      this.start(this.cwd);
    }
    if (!this.proc || this.proc.killed) return;
    // Send newline for carriage returns coming from xterm.js on Windows stdin pipe
    const payload = data.replace(/\r/g, '\n');
    this.proc.stdin.write(payload);
    if (payload.includes('\n')) {
      setTimeout(() => {
        if (this.proc && !this.proc.killed && process.platform === 'win32') {
          this.proc.stdin.write('Write-Host "PS> " -NoNewline -ForegroundColor Green\n');
        }
      }, 150);
    }
  }

  interrupt() {
    if (!this.proc || this.proc.killed) return;
    this.proc.kill();
    this.proc = null;
    this.onData('\r\n\x1b[33m^C [Interrupted — restarting shell]\x1b[0m\r\n');
    this.start(this.cwd);
  }

  dispose() {
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
    this.proc = null;
  }
}
