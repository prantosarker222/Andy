import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

export class InteractiveShellManager {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private cwd = os.homedir();
  private onData: (chunk: string) => void;
  private lineBuf = '';
  private cursorPos = 0;
  private history: string[] = [];
  private historyIdx = -1;

  constructor(onData: (chunk: string) => void, initialCwd?: string) {
    this.onData = onData;
    if (initialCwd?.trim()) this.cwd = initialCwd.trim();
  }

  /** Exposed for unit tests to inspect current line buffer & cursor position. */
  getInputState(): { lineBuf: string; cursorPos: number } {
    return { lineBuf: this.lineBuf, cursorPos: this.cursorPos };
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

  private redrawLine(nextLine: string, nextCursor = nextLine.length) {
    const moveRight = this.lineBuf.length - this.cursorPos;
    const toEnd = moveRight > 0 ? `\x1b[${moveRight}C` : '';
    const clearSeq = `${toEnd}${'\b \b'.repeat(this.lineBuf.length)}`;
    this.lineBuf = nextLine;
    this.cursorPos = Math.max(0, Math.min(nextLine.length, nextCursor));
    const back = this.lineBuf.length - this.cursorPos;
    const moveBack = back > 0 ? `\x1b[${back}D` : '';
    this.onData(clearSeq + this.lineBuf + moveBack);
  }

  private handleTabComplete() {
    const before = this.lineBuf.slice(0, this.cursorPos);
    const after = this.lineBuf.slice(this.cursorPos);
    const m = before.match(/(?:^|\s)([^\s"'`]*)$/);
    const token = m ? m[1] : '';
    const prefixStart = before.length - token.length;
    const lowerToken = token.toLowerCase();

    let entries: string[];
    try {
      entries = fs.readdirSync(this.cwd);
    } catch {
      return;
    }

    const matches = entries
      .filter((name) => name.toLowerCase().startsWith(lowerToken))
      .sort((a, b) => a.localeCompare(b));
    if (matches.length === 0) return;

    if (matches.length === 1) {
      const nextToken = matches[0].includes(' ') ? `"${matches[0]}"` : matches[0];
      const nextBefore = before.slice(0, prefixStart) + nextToken;
      this.redrawLine(nextBefore + after, nextBefore.length);
      return;
    }

    // Find longest common prefix among matches
    let lcp = matches[0];
    for (const item of matches.slice(1)) {
      let i = 0;
      while (i < lcp.length && i < item.length && lcp[i].toLowerCase() === item[i].toLowerCase()) {
        i += 1;
      }
      lcp = lcp.slice(0, i);
    }

    if (lcp.length > token.length) {
      const nextBefore = before.slice(0, prefixStart) + lcp;
      this.redrawLine(nextBefore + after, nextBefore.length);
    } else {
      this.onData(`\r\n${matches.slice(0, 20).join('  ')}`);
      this.prompt();
      const back = this.lineBuf.length - this.cursorPos;
      this.onData(this.lineBuf + (back > 0 ? `\x1b[${back}D` : ''));
    }
  }

  write(data: string) {
    if (!this.proc || this.proc.killed) {
      this.start(this.cwd);
    }
    if (!this.proc || this.proc.killed) return;
    this.processInput(data);
  }

  /** Exposed for unit tests to exercise line editing without spawning a shell. */
  processInput(data: string) {
    // Handle arrow keys & Home/End escape sequences
    if (data === '\x1b[A') {
      if (this.history.length === 0) return;
      const nextIdx = this.historyIdx < this.history.length - 1 ? this.historyIdx + 1 : this.historyIdx;
      this.historyIdx = nextIdx;
      const target = this.history[this.history.length - 1 - nextIdx] || '';
      this.redrawLine(target, target.length);
      return;
    }
    if (data === '\x1b[B') {
      if (this.historyIdx <= 0) {
        this.historyIdx = -1;
        this.redrawLine('', 0);
        return;
      }
      this.historyIdx -= 1;
      const target = this.history[this.history.length - 1 - this.historyIdx] || '';
      this.redrawLine(target, target.length);
      return;
    }
    if (data === '\x1b[D') {
      if (this.cursorPos > 0) {
        this.cursorPos -= 1;
        this.onData('\x1b[D');
      }
      return;
    }
    if (data === '\x1b[C') {
      if (this.cursorPos < this.lineBuf.length) {
        this.cursorPos += 1;
        this.onData('\x1b[C');
      }
      return;
    }
    if (data === '\x1b[H' || data === '\x1bOH' || data === '\x1b[1~') {
      if (this.cursorPos > 0) {
        this.onData(`\x1b[${this.cursorPos}D`);
        this.cursorPos = 0;
      }
      return;
    }
    if (data === '\x1b[F' || data === '\x1bOF' || data === '\x1b[4~') {
      const diff = this.lineBuf.length - this.cursorPos;
      if (diff > 0) {
        this.onData(`\x1b[${diff}C`);
        this.cursorPos = this.lineBuf.length;
      }
      return;
    }
    if (data.startsWith('\x1b')) {
      return;
    }

    for (const ch of data) {
      if (ch === '\x03') {
        this.lineBuf = '';
        this.cursorPos = 0;
        this.historyIdx = -1;
        this.interrupt();
        return;
      }
      if (ch === '\t') {
        this.handleTabComplete();
        continue;
      }
      if (ch === '\x7f' || ch === '\b') {
        if (this.cursorPos > 0) {
          const next = this.lineBuf.slice(0, this.cursorPos - 1) + this.lineBuf.slice(this.cursorPos);
          this.redrawLine(next, this.cursorPos - 1);
        }
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        const cmd = this.lineBuf;
        this.lineBuf = '';
        this.cursorPos = 0;
        this.historyIdx = -1;
        this.onData('\r\n');
        const trimmed = cmd.trim();
        if (trimmed) {
          if (this.history[this.history.length - 1] !== trimmed) {
            this.history.push(trimmed);
            if (this.history.length > 100) this.history.shift();
          }
          if (this.proc) {
            if (process.platform === 'win32') {
              this.proc.stdin.write(`${cmd}\nWrite-Output "__ANDY_CWD__:$((Get-Location).Path)"\n`);
            } else {
              this.proc.stdin.write(`${cmd}\n`);
            }
          }
        } else {
          this.prompt();
        }
        continue;
      }
      if (ch >= ' ') {
        if (this.cursorPos === this.lineBuf.length) {
          this.lineBuf += ch;
          this.cursorPos += 1;
          this.onData(ch);
        } else {
          const next = this.lineBuf.slice(0, this.cursorPos) + ch + this.lineBuf.slice(this.cursorPos);
          this.redrawLine(next, this.cursorPos + 1);
        }
      }
    }
  }

  interrupt() {
    this.lineBuf = '';
    this.cursorPos = 0;
    this.historyIdx = -1;
    const proc = this.proc;
    this.proc = null;
    if (!proc || proc.killed) return;
    if (process.platform === 'win32' && proc.pid) {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
    } else {
      proc.kill();
    }
    this.onData('\r\n\x1b[33m^C [Interrupted — restarting shell]\x1b[0m\r\n');
    this.start(this.cwd);
  }

  dispose() {
    const proc = this.proc;
    this.proc = null;
    if (proc && !proc.killed) {
      if (process.platform === 'win32' && proc.pid) {
        spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
      } else {
        proc.kill();
      }
    }
  }
}
