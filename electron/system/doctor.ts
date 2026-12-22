import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DoctorCheckItem, DoctorItemId } from '../../shared/types';
import { getOfflineWhisperStatus, installOfflineWhisper } from '../llm/offlineWhisper';
import { AnddyStore } from '../storage/store';

const execFileAsync = promisify(execFile);

const WINGET_PACKAGES: Partial<Record<DoctorItemId, { pkgId: string; label: string }>> = {
  git: { pkgId: 'Git.Git', label: 'Install Git' },
  node: { pkgId: 'OpenJS.NodeJS.LTS', label: 'Install Node LTS' },
  python: { pkgId: 'Python.Python.3.12', label: 'Install Python 3.12' },
  ffmpeg: { pkgId: 'Gyan.FFmpeg', label: 'Install FFmpeg' },
};

async function probeBinary(cmd: string, args: string[]): Promise<{ ok: boolean; version?: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: 4000, windowsHide: true });
    const line = (stdout || stderr || '').trim().split(/\r?\n/)[0]?.slice(0, 80);
    return { ok: true, version: line || 'installed' };
  } catch {
    return { ok: false };
  }
}

export async function checkSystemDoctor(
  store: AnddyStore,
  userDataDir: string,
): Promise<DoctorCheckItem[]> {
  const [gitRes, nodeRes, pyRes, ffRes, whisper, settings] = await Promise.all([
    probeBinary('git', ['--version']),
    probeBinary('node', ['--version']),
    probeBinary('python', ['--version']),
    probeBinary('ffmpeg', ['-version']),
    Promise.resolve(getOfflineWhisperStatus(userDataDir)),
    store.getSettings(),
  ]);

  const activeProf = settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];
  const isLocal = Boolean(activeProf && /localhost|127\.0\.0\.1/.test(activeProf.baseUrl));
  const hasKey = Boolean(activeProf && (activeProf.apiKey?.trim() || isLocal));
  const isWin = process.platform === 'win32';

  return [
    {
      id: 'git',
      label: 'Git CLI',
      ok: gitRes.ok,
      version: gitRes.version,
      detail: gitRes.ok ? 'Ready for branch sandbox & repo sync.' : 'Missing — needed for Git Sandbox & CLI sync.',
      canInstall: isWin && !gitRes.ok,
      installLabel: WINGET_PACKAGES.git?.label,
    },
    {
      id: 'node',
      label: 'Node.js',
      ok: nodeRes.ok,
      version: nodeRes.version,
      detail: nodeRes.ok ? 'Ready for JS/TS apps & MCP stdio servers.' : 'Missing — needed for JS/TS tools.',
      canInstall: isWin && !nodeRes.ok,
      installLabel: WINGET_PACKAGES.node?.label,
    },
    {
      id: 'python',
      label: 'Python',
      ok: pyRes.ok,
      version: pyRes.version,
      detail: pyRes.ok ? 'Ready for Python scripts & automation.' : 'Missing — optional for Python tasks.',
      canInstall: isWin && !pyRes.ok,
      installLabel: WINGET_PACKAGES.python?.label,
    },
    {
      id: 'ffmpeg',
      label: 'FFmpeg',
      ok: ffRes.ok,
      version: ffRes.version,
      detail: ffRes.ok ? 'Ready for audio/video conversion.' : 'Missing — helpful for media processing.',
      canInstall: isWin && !ffRes.ok,
      installLabel: WINGET_PACKAGES.ffmpeg?.label,
    },
    {
      id: 'whisper',
      label: 'Offline Whisper Voice',
      ok: whisper.installed,
      version: whisper.installed ? 'whisper-base' : undefined,
      detail: whisper.installed ? 'Local speech-to-text installed.' : 'Not installed — optional offline voice input.',
      canInstall: !whisper.installed,
      installLabel: 'Install Whisper',
    },
    {
      id: 'apikey',
      label: 'Active AI API Key',
      ok: hasKey,
      version: activeProf?.model,
      detail: hasKey
        ? `Configured for ${activeProf?.name ?? 'active model'}.`
        : 'Missing API key — add one in API Models tab.',
      canInstall: false,
    },
  ];
}

export async function installDoctorTool(
  id: DoctorItemId,
  store: AnddyStore,
  userDataDir: string,
  onProgress?: (status: string, percent?: number) => void,
): Promise<{ ok: boolean; message: string; items: DoctorCheckItem[] }> {
  try {
    if (id === 'whisper') {
      const res = await installOfflineWhisper(userDataDir, onProgress);
      const items = await checkSystemDoctor(store, userDataDir);
      return {
        ok: res.installed,
        message: res.installed ? 'Offline Whisper installed successfully.' : 'Offline Whisper installation incomplete.',
        items,
      };
    }

    const pkg = WINGET_PACKAGES[id];
    if (!pkg) {
      return {
        ok: false,
        message: 'No automatic installer available for this item.',
        items: await checkSystemDoctor(store, userDataDir),
      };
    }
    if (process.platform !== 'win32') {
      return {
        ok: false,
        message: '1-click winget install is Windows only.',
        items: await checkSystemDoctor(store, userDataDir),
      };
    }

    onProgress?.(`Installing ${pkg.pkgId} via winget...`, 35);
    await execFileAsync(
      'winget',
      [
        'install',
        '--id',
        pkg.pkgId,
        '--exact',
        '--silent',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ],
      { timeout: 240000, windowsHide: true },
    );
    const items = await checkSystemDoctor(store, userDataDir);
    return {
      ok: true,
      message: `${pkg.label} finished. Restart app if PATH has not updated yet.`,
      items,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Install failed: ${err instanceof Error ? err.message : String(err)}`,
      items: await checkSystemDoctor(store, userDataDir),
    };
  }
}
