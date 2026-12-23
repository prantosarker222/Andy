import type { AnddySettings } from '../../shared/types';

export interface GuardrailRule {
  label: string;
  regex: RegExp;
}

export const DEFAULT_BLOCKED_COMMAND_PATTERNS: GuardrailRule[] = [
  { label: 'Root/home recursive delete (rm -rf)', regex: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/|~|\*|\$home)\s*(?:$|[;&|])/i },
  { label: 'Root drive recursive delete (rm -rf)', regex: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+[a-z]:[\\/]\s*(?:$|[;&|])/i },
  { label: 'PowerShell recursive delete of root drive', regex: /\bremove-item\b[^\n;|&]*\b[a-z]:\\(?:\s|\*|["']|$)[^\n;|&]*-recurse/i },
  { label: 'PowerShell recursive delete of root drive', regex: /\bremove-item\b[^\n;|&]*-recurse[^\n;|&]*\s["']?[a-z]:\\["']?\s*(?:$|[;&|])/i },
  { label: 'CMD recursive delete of root drive (del/rd/rmdir)', regex: /\b(?:del|erase|rd|rmdir)\b[^\n;|&]*\/s[^\n;|&]*\s["']?[a-z]:\\["']?\s*(?:$|[;&|])/i },
  { label: 'Disk format (Format-Volume / format C:)', regex: /\bformat-volume\b|\bformat(?:\.com)?\s+[a-z]:/i },
  { label: 'Disk partitioning tool (diskpart)', regex: /\bdiskpart\b/i },
  { label: 'Boot configuration edit (bcdedit)', regex: /\bbcdedit\b/i },
  { label: 'Free-space wipe (cipher /w)', regex: /\bcipher\s+\/w\b/i },
  { label: 'System shutdown or restart', regex: /\b(?:stop-computer|restart-computer)\b|\bshutdown(?:\.exe)?\s+(?:\/[sr]|-[sr])\b/i },
];

export interface GuardrailCheckResult {
  blocked: boolean;
  reason?: string;
}

export function checkCommandGuardrail(
  command: string,
  settings?: Pick<AnddySettings, 'guardrailsEnabled' | 'blockedCommandPatterns'>,
): GuardrailCheckResult {
  const cmd = (command || '').trim();
  if (!cmd) return { blocked: false };

  const enabled = settings?.guardrailsEnabled ?? true;
  if (enabled) {
    for (const rule of DEFAULT_BLOCKED_COMMAND_PATTERNS) {
      if (rule.regex.test(cmd)) {
        return { blocked: true, reason: `${rule.label} matched "${cmd.slice(0, 80)}"` };
      }
    }
  }

  const customPatterns = settings?.blockedCommandPatterns ?? [];
  for (const rawPattern of customPatterns) {
    const pattern = String(rawPattern || '').trim();
    if (!pattern) continue;
    try {
      const re = new RegExp(pattern, 'i');
      if (re.test(cmd)) {
        return { blocked: true, reason: `Custom rule /${pattern}/ matched "${cmd.slice(0, 80)}"` };
      }
    } catch {
      // Ignore malformed user regex so valid commands never crash
    }
  }

  return { blocked: false };
}

export function buildPostEditHookCommand(template: string, filePath: string): string {
  const cleanTemplate = (template || '').trim();
  if (!cleanTemplate) return '';
  const quoted = /\s/.test(filePath) && !/^".*"$/.test(filePath) ? `"${filePath}"` : filePath;
  return cleanTemplate.replace(/\{\{\s*file\s*\}\}/gi, quoted);
}
