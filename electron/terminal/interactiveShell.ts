import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import os from 'node:os';

export class InteractiveShellManager {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private cwd = os.homedir();
  private onData: (chunk: string) => void;
  private lineBuf = '';
  private history: string[] = [];
  private historyIdx = -1;

  constructor(onData: (chunk: string) => void, initialCwd?: string) {
    this.onData = onData;
    if (initialCwd?.trim()) this.cwd = initialCwd.trim();
  }

  private normalizeForXterm(chunk: string): string {
    return chunk.replace(/\r?\n/g, '\r\n');
  }

  private prompt() {
    this.onData(`\r\n\x1b[32mPS ${this.cwd}>\x1b[0m `);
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
      const text = buf.toString('utf8');
      const marker = '__ANDY_CWD__:';
      const idx = text.indexOf(marker);
      if (idx !== -1) {
        const before = text.slice(0, idx);
        const rest = text.slice(idx + marker.length);
        const endNl = rest.indexOf('\n');
        const cwdLine = (endNl === -1 ? rest : rest.slice(0, endNl)).trim();
        if (cwdLine) this.cwd = cwdLine;
        const after = endNl === -1 ? '' : rest.slice(endNl + 1);
        if (before) this.onData(this.normalizeForXterm(before));
        if (after) this.onData(this.normalizeForXterm(after));
        this.prompt();
        return;
      }
      this.onData(this.normalizeForXterm(text));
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
      this.proc.stdin.write('Write-Host "Interactive PowerShell Ready ($(Get-Location))" -ForegroundColor Cyan\n');
      this.prompt();
    }

    return { ok: true, cwd: this.cwd };
  }

  private replaceLine(nextLine: string) {
    // Clear current echoed input and redraw cleanly
    const clearSeq = '\b \b'.repeat(this.lineBuf.length);
    this.lineBuf = nextLine;
    this.onData(clearSeq + nextLine);
  }

  write(data: string) {
    if (!this.proc || this.proc.killed) {
      this.start(this.cwd);
    }
    if (!this.proc || this.proc.killed) return;

    // Handle arrow keys (history navigation)
    if (data === '\x1b[A') {
      if (this.history.length === 0) return;
      const nextIdx = this.historyIdx < this.history.length - 1 ? this.historyIdx + 1 : this.historyIdx;
      this.historyIdx = nextIdx;
      this.replaceLine(this.history[this.history.length - 1 - nextIdx] || '');
      return;
    }
    if (data === '\x1b[B') {
      if (this.historyIdx <= 0) {
        this.historyIdx = -1;
        this.replaceLine('');
        return;
      }
      this.historyIdx -= 1;
      this.replaceLine(this.history[this.history.length - 1 - this.historyIdx] || '');
      return;
    }
    if (data.startsWith('\x1b')) {
      return;
    }

    for (const ch of data) {
      if (ch === '\x03') {
        // Ctrl+C
        this.lineBuf = '';
        this.historyIdx = -1;
        this.interrupt();
        return;
      }
      if (ch === '\x7f' || ch === '\b') {
        // Backspace
        if (this.lineBuf.length > 0) {
          this.lineBuf = this.lineBuf.slice(0, -1);
          this.onData('\b \b');
        }
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        const cmd = this.lineBuf;
        this.lineBuf = '';
        this.historyIdx = -1;
        this.onData('\r\n');
        const trimmed = cmd.trim();
        if (trimmed) {
          if (this.history[this.history.length - 1] !== trimmed) {
            this.history.push(trimmed);
            if (this.history.length > 100) this.history.shift();
          }
          if (process.platform === 'win32') {
            this.proc.stdin.write(`${cmd}\nWrite-Output "__ANDY_CWD__:$((Get-Location).Path)"\n`);
          } else {
            this.proc.stdin.write(`${cmd}\n`);
          }
        } else {
          this.prompt();
        }
        continue;
      }
      if (ch >= ' ') {
        this.lineBuf += ch;
        this.onData(ch);
      }
    }
  }

  interrupt() {
    this.lineBuf = '';
    this.historyIdx = -1;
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
