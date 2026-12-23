import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type DesktopActionKind =
  | 'focus_window'
  | 'mouse_move'
  | 'mouse_click'
  | 'mouse_double_click'
  | 'mouse_right_click'
  | 'type_text'
  | 'press_hotkey';

export interface DesktopWindowInfo {
  pid: number;
  processName: string;
  title: string;
}

export function escapeSendKeysText(text: string): string {
  return String(text || '').replace(/([+^%~(){}[\]])/g, '{$1}');
}

const NAMED_KEY_MAP: Record<string, string> = {
  enter: '{ENTER}',
  return: '{ENTER}',
  esc: '{ESC}',
  escape: '{ESC}',
  tab: '{TAB}',
  backspace: '{BACKSPACE}',
  bs: '{BS}',
  delete: '{DELETE}',
  del: '{DEL}',
  space: ' ',
  up: '{UP}',
  down: '{DOWN}',
  left: '{LEFT}',
  right: '{RIGHT}',
  home: '{HOME}',
  end: '{END}',
  pgup: '{PGUP}',
  pageup: '{PGUP}',
  pgdn: '{PGDN}',
  pagedown: '{PGDN}',
  insert: '{INSERT}',
  f1: '{F1}',
  f2: '{F2}',
  f3: '{F3}',
  f4: '{F4}',
  f5: '{F5}',
  f6: '{F6}',
  f7: '{F7}',
  f8: '{F8}',
  f9: '{F9}',
  f10: '{F10}',
  f11: '{F11}',
  f12: '{F12}',
};

export function mapHotkeyToSendKeys(hotkey: string): string | null {
  const parts = String(hotkey || '')
    .toLowerCase()
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  let modifiers = '';
  let mainKey = '';
  for (const part of parts) {
    if (part === 'ctrl' || part === 'control') modifiers += '^';
    else if (part === 'alt') modifiers += '%';
    else if (part === 'shift') modifiers += '+';
    else mainKey = part;
  }
  if (!mainKey) return null;
  const mappedKey = NAMED_KEY_MAP[mainKey] ?? (mainKey.length === 1 ? mainKey : `{${mainKey.toUpperCase()}}`);
  return `${modifiers}${mappedKey}`;
}

async function runEncodedPowerShell(script: string, timeoutMs = 12000): Promise<string> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { windowsHide: true, timeout: timeoutMs },
  );
  return stdout.trim();
}

export async function listDesktopWindows(): Promise<DesktopWindowInfo[]> {
  if (process.platform !== 'win32') return [];
  try {
    const script =
      '$OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
      'Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim().Length -gt 0 } | ' +
      'Select-Object @{Name="pid";Expression={$_.Id}}, @{Name="processName";Expression={$_.ProcessName}}, @{Name="title";Expression={$_.MainWindowTitle}} | ' +
      'ConvertTo-Json -Compress';
    const raw = await runEncodedPowerShell(script, 8000);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DesktopWindowInfo | DesktopWindowInfo[];
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

export async function performDesktopAction(params: {
  action: DesktopActionKind;
  title?: string;
  x?: number;
  y?: number;
  text?: string;
  hotkey?: string;
}): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, message: 'Windows native desktop control is only available on Windows.' };
  }

  const { action } = params;
  const psSingleQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

  try {
    if (action === 'focus_window') {
      const title = String(params.title || '').trim();
      if (!title) return { ok: false, message: 'title is required for focus_window.' };
      const script = [
        '$ws = New-Object -ComObject WScript.Shell',
        `$ok = $ws.AppActivate(${psSingleQuote(title)})`,
        'if ($ok) { Write-Output "FOCUSED" } else { Write-Output "NOT_FOUND" }',
      ].join('\n');
      const out = await runEncodedPowerShell(script);
      return out.includes('FOCUSED')
        ? { ok: true, message: `Focused window matching "${title}".` }
        : { ok: false, message: `Could not find window matching "${title}".` };
    }

    if (
      action === 'mouse_move' ||
      action === 'mouse_click' ||
      action === 'mouse_double_click' ||
      action === 'mouse_right_click'
    ) {
      const x = Number(params.x);
      const y = Number(params.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 10000 || y > 10000) {
        return { ok: false, message: 'Valid screen coordinates x, y (0..10000) are required.' };
      }
      const rx = Math.round(x);
      const ry = Math.round(y);
      const clickLines =
        action === 'mouse_move'
          ? ''
          : action === 'mouse_right_click'
            ? '[AndyMouse]::mouse_event(0x0008, 0, 0, 0, 0); [AndyMouse]::mouse_event(0x0010, 0, 0, 0, 0);'
            : action === 'mouse_double_click'
              ? '[AndyMouse]::mouse_event(0x0002, 0, 0, 0, 0); [AndyMouse]::mouse_event(0x0004, 0, 0, 0, 0); Start-Sleep -Milliseconds 70; [AndyMouse]::mouse_event(0x0002, 0, 0, 0, 0); [AndyMouse]::mouse_event(0x0004, 0, 0, 0, 0);'
              : '[AndyMouse]::mouse_event(0x0002, 0, 0, 0, 0); [AndyMouse]::mouse_event(0x0004, 0, 0, 0, 0);';
      const script = [
        'Add-Type -TypeDefinition @"',
        'using System; using System.Runtime.InteropServices;',
        'public class AndyMouse {',
        '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);',
        '  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);',
        '}',
        '"@',
        `[AndyMouse]::SetCursorPos(${rx}, ${ry}) | Out-Null`,
        clickLines,
        'Write-Output "OK"',
      ].join('\n');
      await runEncodedPowerShell(script);
      return { ok: true, message: `Performed ${action} at (${rx}, ${ry}).` };
    }

    if (action === 'type_text') {
      const raw = String(params.text ?? '');
      if (!raw) return { ok: false, message: 'text is required for type_text.' };
      const escaped = escapeSendKeysText(raw);
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        `[System.Windows.Forms.SendKeys]::SendWait(${psSingleQuote(escaped)})`,
        'Write-Output "OK"',
      ].join('\n');
      await runEncodedPowerShell(script);
      return { ok: true, message: `Typed ${raw.length} character(s).` };
    }

    if (action === 'press_hotkey') {
      const combo = mapHotkeyToSendKeys(String(params.hotkey || ''));
      if (!combo) return { ok: false, message: `Invalid hotkey: "${params.hotkey || ''}".` };
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        `[System.Windows.Forms.SendKeys]::SendWait(${psSingleQuote(combo)})`,
        'Write-Output "OK"',
      ].join('\n');
      await runEncodedPowerShell(script);
      return { ok: true, message: `Pressed hotkey "${params.hotkey}".` };
    }

    return { ok: false, message: `Unsupported desktop action: ${action}` };
  } catch (err) {
    return { ok: false, message: `Desktop action failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}
