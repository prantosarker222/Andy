import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AutoUpdaterService,
  buildWindowsUpdateScript,
  buildWindowsVbsLauncher,
  compareSemver,
  encodePs1Utf8Bom,
  extractSha256FromRelease,
  extractVersionFromReleaseRedirect,
} from '../electron/system/autoUpdater';

describe('autoUpdater helpers & service', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('compares semantic versions accurately with optional v prefix', () => {
    expect(compareSemver('1.2.1', '1.2.0')).toBe(1);
    expect(compareSemver('v1.3.0', '1.2.9')).toBe(1);
    expect(compareSemver('v2.0.0', 'v1.99.99')).toBe(1);
    expect(compareSemver('1.2.1', 'v1.2.1')).toBe(0);
    expect(compareSemver('1.2.0', '1.2.1')).toBe(-1);
  });

  it('extracts SHA-256 digest from asset digest or release body fallback', () => {
    const hash = '78ee60e4f4a3b15908f9c1dd5140e3347aeb5cfb6ad473f84b6f3312df01460e';
    expect(extractSha256FromRelease(`sha256:${hash.toUpperCase()}`, '')).toBe(hash);
    expect(extractSha256FromRelease(undefined, `#### Checksum\n- **SHA-256:** ${hash}`)).toBe(hash);
    expect(extractSha256FromRelease('sha256:bad', 'no hash here')).toBeUndefined();
  });

  it('generates Antigravity-style silent auto-update script with VBS launcher and interactive fallback', () => {
    const silentDefault = buildWindowsUpdateScript({
      pid: 1234,
      installerPath: "C:\\Temp\\User's Dir\\Andy-Setup.exe",
      appExePath: 'C:\\Apps\\Andy\\Andy.exe',
      relaunch: true,
    });
    expect(silentDefault).toContain('$targetPid = 1234');
    expect(silentDefault).toContain("C:\\Temp\\User''s Dir\\Andy-Setup.exe");
    expect(silentDefault).toContain("ArgumentList '/S'");
    expect(silentDefault).toContain('Start-Process -FilePath $appExe');
    expect(silentDefault).toContain('opening interactive installer fallback');
    expect(silentDefault).toContain('Stop-Process -Force');
    expect(silentDefault).toContain('update.log');
    expect(silentDefault).toContain('if ($PSCommandPath)');

    const interactiveScript = buildWindowsUpdateScript({
      pid: 5678,
      installerPath: 'C:\\Temp\\Andy-Setup.exe',
      appExePath: 'C:\\Apps\\Andy\\Andy.exe',
      relaunch: true,
      silent: false,
    });
    expect(interactiveScript).not.toContain("ArgumentList '/S'");

    const scriptQuit = buildWindowsUpdateScript({
      pid: 5678,
      installerPath: 'C:\\Temp\\Andy-Setup.exe',
      appExePath: 'C:\\Apps\\Andy\\Andy.exe',
      relaunch: false,
      silent: true,
    });
    expect(scriptQuit).not.toContain('Start-Process -FilePath $appExe');

    const vbs = buildWindowsVbsLauncher('C:\\Temp\\Andy-Update\\apply-update.ps1');
    expect(vbs).toContain('CreateObject("WScript.Shell")');
    expect(vbs).toContain('powershell.exe');
    expect(vbs).toContain('apply-update.ps1');
    expect(vbs).toContain('DeleteFile WScript.ScriptFullName');

    expect(extractVersionFromReleaseRedirect('https://github.com/prantosarker222/Andy/releases/tag/v1.2.2')).toBe('1.2.2');
  });

  it('falls back to GitHub releases redirect when REST API rate-limits (403)', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('API rate limit exceeded', { status: 403 }))
      .mockResolvedValueOnce(
        new Response('', {
          status: 302,
          headers: { location: 'https://github.com/prantosarker222/Andy/releases/tag/v1.2.5' },
        }),
      );

    const svc = new AutoUpdaterService({
      currentVersion: '1.2.2',
      appExePath: 'C:\\Apps\\Andy\\Andy.exe',
      isPackaged: false,
      getPrefs: async () => ({ autoUpdateEnabled: true, autoInstallOnQuit: true, assistantName: 'Andy' }),
      onStatus: () => {},
      onProgress: () => {},
      onNotify: () => {},
      onQuitForUpdate: () => {},
    });

    const res = await svc.checkForUpdate({ autoDownload: false });
    expect(res.hasUpdate).toBe(true);
    expect(res.latestVersion).toBe('1.2.5');
    expect(res.downloadUrl).toBe('https://github.com/prantosarker222/Andy/releases/download/v1.2.5/Andy-Setup.exe');
  });

  it('detects newer GitHub release via checkForUpdate', async () => {
    const hash = '78ee60e4f4a3b15908f9c1dd5140e3347aeb5cfb6ad473f84b6f3312df01460e';
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tag_name: 'v1.3.0',
          html_url: 'https://github.com/prantosarker222/Andy/releases/tag/v1.3.0',
          body: `SHA-256: ${hash}`,
          assets: [
            {
              name: 'Andy-Setup.exe',
              browser_download_url: 'https://github.com/prantosarker222/Andy/releases/download/v1.3.0/Andy-Setup.exe',
              digest: `sha256:${hash}`,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const phases: string[] = [];
    const svc = new AutoUpdaterService({
      currentVersion: '1.2.1',
      appExePath: 'C:\\Apps\\Andy\\Andy.exe',
      isPackaged: false,
      getPrefs: async () => ({ autoUpdateEnabled: true, autoInstallOnQuit: true, assistantName: 'Andy' }),
      onStatus: (s) => phases.push(s.phase),
      onProgress: () => {},
      onNotify: () => {},
      onQuitForUpdate: () => {},
    });

    const res = await svc.checkForUpdate({ autoDownload: false });
    expect(res.hasUpdate).toBe(true);
    expect(res.latestVersion).toBe('1.3.0');
    expect(res.expectedSha256).toBe(hash);
    expect(phases).toContain('checking');
    expect(phases).toContain('available');
  });

  it('produces zero PowerShell 5.1 parser errors even with Unicode paths', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-ps1-test-'));
    const ps1Path = path.join(tmpDir, 'apply-update.ps1');
    try {
      const script = buildWindowsUpdateScript({
        pid: 9999,
        installerPath: 'C:\\Users\\বাংলা ইউজার\\AppData\\Local\\Temp\\Andy-Update\\Andy-Setup-1.3.7.exe',
        appExePath: 'C:\\Users\\বাংলা ইউজার\\AppData\\Local\\Programs\\Andy\\Andy.exe',
        relaunch: true,
        silent: true,
      });
      // Must be pure ASCII in script template itself (no em-dash/smart quotes)
      const encoded = encodePs1Utf8Bom(script);
      expect(encoded[0]).toBe(0xef);
      expect(encoded[1]).toBe(0xbb);
      expect(encoded[2]).toBe(0xbf);
      await fs.writeFile(ps1Path, encoded);

      if (process.platform === 'win32') {
        const out = execFileSync(
          'powershell.exe',
          [
            '-NoLogo',
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            `$e=$null;$t=$null;[System.Management.Automation.Language.Parser]::ParseFile('${ps1Path.replace(/'/g, "''")}',[ref]$t,[ref]$e)|Out-Null;Write-Output $e.Count`,
          ],
          { encoding: 'utf8' },
        ).trim();
        expect(out).toBe('0');
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});
