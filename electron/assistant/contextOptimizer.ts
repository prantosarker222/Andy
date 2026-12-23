const HEARTBEAT_LINE_RE = /^\[10s check @ \d+s: running\.\.\.\]\s*$/i;
const IMPORTANT_LINE_RE =
  /(error|failed|failure|exception|traceback|syntaxerror|typeerror|referenceerror|errno|fatal|enoent|econn|cannot find|not found|warning:|warn\b|fail\b|exit code [1-9])/i;

export function stripCommandHeartbeats(text: string): string {
  if (!text) return '';
  if (!text.includes('[10s check @')) return text;
  return text
    .split(/\r?\n/)
    .filter((line) => !HEARTBEAT_LINE_RE.test(line.trim()))
    .join('\n')
    .trim();
}

export function compressToolOutputForLlm(toolName: string, rawOutput: string, status: string): string {
  const cleaned = stripCommandHeartbeats(rawOutput || '');
  if (!cleaned) return '';

  const isCommand = toolName === 'run_command' || toolName === 'install_windows_app' || toolName === 'install_github_repo';
  const maxChars = isCommand ? 6_000 : 14_000;
  if (cleaned.length <= maxChars) return cleaned;

  const lines = cleaned.split(/\r?\n/);
  if (isCommand && lines.length > 75) {
    const headCount = 18;
    const tailCount = 40;
    const head = lines.slice(0, headCount);
    const tail = lines.slice(-tailCount);
    const middle = lines.slice(headCount, lines.length - tailCount);
    const important = middle.filter((l) => IMPORTANT_LINE_RE.test(l)).slice(0, 25);
    const omitted = Math.max(0, middle.length - important.length);

    const parts = [
      ...head,
      omitted > 0 ? `\n[... ${omitted} repetitive output lines omitted to save context ...]` : '',
      ...(important.length > 0 ? ['[Key error/warning lines from middle output:]', ...important] : []),
      '\n[... tail output:]',
      ...tail,
    ].filter((x) => x !== '');
    const joined = parts.join('\n');
    return joined.length <= maxChars + 1500 ? joined : `${joined.slice(0, 2200)}\n\n[... middle truncated ...]\n\n${joined.slice(-3400)}`;
  }

  const headLen = Math.round(maxChars * 0.45);
  const tailLen = Math.round(maxChars * 0.45);
  const omittedChars = cleaned.length - headLen - tailLen;
  return `${cleaned.slice(0, headLen)}\n\n[... ${omittedChars} chars omitted from ${toolName} (${status}) to save context ...]\n\n${cleaned.slice(-tailLen)}`;
}

export function pruneOldToolOutput(toolName: string, rawOutput: string, status: string): string {
  const cleaned = stripCommandHeartbeats(rawOutput || '');
  if (!cleaned) return '';
  if (cleaned.length <= 320) return cleaned;

  if (status === 'error') {
    const tail = cleaned.slice(-360).trim();
    return `[Earlier ${toolName} error (${cleaned.length} chars) — tail:]\n${tail}`;
  }
  const firstLine = cleaned.split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 110) || '';
  return `[Earlier ${toolName} output pruned (${cleaned.length} chars, ${status})${firstLine ? ` — "${firstLine}"` : ''}]`;
}

/**
 * Returns the auto-compact character threshold based on the active model's
 * real context window (roughly 72% of max tokens * 4 chars/token).
 */
export function getAutoCompactCharLimit(contextWindowTokens: number): number {
  const safeTokens = Number.isFinite(contextWindowTokens) && contextWindowTokens > 0 ? contextWindowTokens : 128_000;
  const targetChars = Math.round(safeTokens * 0.72 * 4);
  return Math.max(240_000, Math.min(2_800_000, targetChars));
}
