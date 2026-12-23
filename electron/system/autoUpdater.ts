import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { UpdateCheckResult, UpdateStatus } from '../../shared/types';
import { downloadResponseWithProgress } from '../utils/downloadProgress';

const APP_REPO = 'prantosarker222/Andy';
const RELEASES_URL = `https://github.com/${APP_REPO}/releases`;
const LATEST_API_URL = `https://api.github.com/repos/${APP_REPO}/releases/latest`;
const MIN_INSTALLER_BYTES = 5 * 1024 * 1024;
const CHECK_INITIAL_DELAY_MS = 8_000;
const CHECK_INTERVAL_MS = 30 * 60_000;

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export function extractSha256FromRelease(assetDigest?: string, releaseBody?: string): string | undefined {
  if (assetDigest?.trim()) {
    const cleaned = assetDigest.replace(/^sha256:/i, '').trim().toLowerCase();
    if (/^[a-f0-9]{64}$/.test(cleaned)) return cleaned;
  }
  if (releaseBody?.trim()) {
    const m = releaseBody.match(/sha-?256[^a-f0-9]{0,20}([a-f0-9]{64})/i);
    if (m?.[1]) return m[1].toLowerCase();
  }
  return undefined;
}

export function buildWindowsUpdateScript(params: {
  pid: number;
  installerPath: string;
  appExePath: string;
  relaunch: boolean;
}): string {
  const esc = (s: string) => s.replace(/'/g, "''");
  const lines = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$targetPid = ${Math.max(0, Math.round(params.pid))}`,
    `$installer = '${esc(params.installerPath)}'`,
    `$appExe = '${esc(params.appExePath)}'`,
    '$deadline = (Get-Date).AddSeconds(15)',
    'while ((Get-Date) -lt $deadline) {',
    '  if (-not (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 300',
    '}',
    '# Close all remaining Electron child/tray instances of this app so no file stays locked',
    'Get-Process | Where-Object { $_.Path -eq $appExe } | Stop-Process -Force -ErrorAction SilentlyContinue',
    'Start-Sleep -Milliseconds 500',
    'if (Test-Path $installer) {',
    "  $proc = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru",
    '  Start-Sleep -Milliseconds 500',
    params.relaunch
      ? '  if (Test-Path $appExe) { Start-Process -FilePath $appExe }'
      : '  # Relaunch skipped for quit-time update',
    '  Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue',
    '}',
    'if ($PSCommandPath) { Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue }',
  ];
  return lines.join('\r\n');
}

export function extractVersionFromReleaseRedirect(locationOrUrl: string): string | undefined {
  const m = locationOrUrl.match(/\/releases\/tag\/v?([0-9]+\.[0-9]+\.[0-9][0-9A-Za-z.-]*)/i);
  return m?.[1];
}

export interface AutoUpdaterDeps {
  currentVersion: string;
  appExePath: string;
  isPackaged: boolean;
  getPrefs: () => Promise<{ autoUpdateEnabled: boolean; autoInstallOnQuit: boolean; assistantName: string; githubPat?: string }>;
  onStatus: (status: UpdateStatus) => void;
  onProgress: (progress: { percent: number; status: string }) => void;
  onNotify: (title: string, body: string) => void;
  onQuitForUpdate: () => void;
}

export class AutoUpdaterService {
  private deps: AutoUpdaterDeps;
  private status: UpdateStatus;
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private checking = false;
  private downloading = false;
  private installLaunched = false;
  private cachedAutoInstallOnQuit = true;

  constructor(deps: AutoUpdaterDeps) {
    this.deps = deps;
    this.status = {
      phase: 'idle',
      currentVersion: deps.currentVersion,
    };
  }

  getStatus(): UpdateStatus {
    return { ...this.status };
  }

  private setStatus(patch: Partial<UpdateStatus>) {
    this.status = { ...this.status, ...patch, currentVersion: this.deps.currentVersion };
    this.deps.onStatus(this.getStatus());
  }

  private getUpdateCacheDir(): string {
    return path.join(os.tmpdir(), 'Andy-Update');
  }

  startScheduler(): void {
    this.stopScheduler();
    void this.deps.getPrefs().then((p) => {
      this.cachedAutoInstallOnQuit = p.autoInstallOnQuit;
    }).catch(() => {});

    this.initialTimer = setTimeout(() => {
      void this.runScheduledCheck();
    }, CHECK_INITIAL_DELAY_MS);
    this.intervalTimer = setInterval(() => {
      void this.runScheduledCheck();
    }, CHECK_INTERVAL_MS);
  }

  stopScheduler(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  syncPrefs(prefs: { autoInstallOnQuit: boolean }): void {
    this.cachedAutoInstallOnQuit = prefs.autoInstallOnQuit;
  }

  private async runScheduledCheck(): Promise<void> {
    try {
      const prefs = await this.deps.getPrefs();
      this.cachedAutoInstallOnQuit = prefs.autoInstallOnQuit;
      if (!prefs.autoUpdateEnabled) return;
      await this.checkForUpdate({ autoDownload: this.deps.isPackaged });
    } catch {
      // Ignore background check failures silently
    }
  }

  async checkForUpdate(options?: { autoDownload?: boolean }): Promise<UpdateCheckResult> {
    const currentVersion = this.deps.currentVersion;
    if (this.checking) {
      return {
        hasUpdate: this.status.phase === 'available' || this.status.phase === 'downloading' || this.status.phase === 'downloaded',
        currentVersion,
        latestVersion: this.status.latestVersion || currentVersion,
        releaseUrl: this.status.releaseUrl || RELEASES_URL,
        downloadUrl: this.status.downloadUrl,
        expectedSha256: this.status.expectedSha256,
      };
    }

    this.checking = true;
    const prevPhase = this.status.phase;
    if (prevPhase !== 'downloading' && prevPhase !== 'downloaded' && prevPhase !== 'installing') {
      this.setStatus({ phase: 'checking', error: undefined });
    }

    try {
      const prefs = await this.deps.getPrefs().catch(() => ({
        autoUpdateEnabled: true,
        autoInstallOnQuit: true,
        assistantName: 'Andy',
        githubPat: undefined,
      }));
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Andy-Desktop',
      };
      if (prefs.githubPat?.trim()) {
        headers.Authorization = `Bearer ${prefs.githubPat.trim()}`;
      }

      let latestVersion = '';
      let releaseUrl = RELEASES_URL;
      let downloadUrl: string | undefined;
      let expectedSha256: string | undefined;

      const res = await fetch(LATEST_API_URL, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          tag_name?: string;
          html_url?: string;
          body?: string;
          assets?: Array<{ name?: string; browser_download_url?: string; digest?: string }>;
        };
        latestVersion = (json.tag_name || currentVersion).replace(/^v/i, '');
        const setupAsset = (json.assets ?? []).find((a) => a.name === 'Andy-Setup.exe' || a.name === 'Andy.exe');
        releaseUrl = json.html_url || RELEASES_URL;
        downloadUrl = setupAsset?.browser_download_url;
        expectedSha256 = extractSha256FromRelease(setupAsset?.digest, json.body);
      } else {
        // Fallback: use github.com/releases/latest redirect (no API rate limit!)
        const redir = await fetch(`${RELEASES_URL}/latest`, {
          redirect: 'manual',
          headers: { 'User-Agent': 'Andy-Desktop' },
          signal: AbortSignal.timeout(10_000),
        });
        const loc = redir.headers.get('location') || redir.url || '';
        const parsedVer = extractVersionFromReleaseRedirect(loc);
        if (!parsedVer) {
          const error = `GitHub API HTTP ${res.status}`;
          if (this.status.phase === 'checking') this.setStatus({ phase: 'idle', checkedAt: Date.now(), error });
          return {
            hasUpdate: false,
            currentVersion,
            latestVersion: currentVersion,
            releaseUrl: RELEASES_URL,
            error,
          };
        }
        latestVersion = parsedVer;
        releaseUrl = `${RELEASES_URL}/tag/v${latestVersion}`;
        downloadUrl = `${RELEASES_URL}/download/v${latestVersion}/Andy-Setup.exe`;
      }

      const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;

      if (!hasUpdate) {
        this.setStatus({
          phase: 'idle',
          latestVersion,
          releaseUrl,
          downloadUrl: undefined,
          expectedSha256: undefined,
          error: undefined,
          checkedAt: Date.now(),
        });
        return { hasUpdate: false, currentVersion, latestVersion, releaseUrl };
      }

      const alreadyDownloadedPath =
        this.status.phase === 'downloaded' &&
        this.status.latestVersion === latestVersion &&
        this.status.downloadedPath;
      const cachedExists = alreadyDownloadedPath
        ? await fs.access(alreadyDownloadedPath).then(() => true).catch(() => false)
        : false;

      if (cachedExists) {
        this.setStatus({ checkedAt: Date.now() });
      } else {
        this.setStatus({
          phase: 'available',
          latestVersion,
          releaseUrl,
          downloadUrl,
          expectedSha256,
          downloadedPath: undefined,
          error: undefined,
          checkedAt: Date.now(),
        });
        if (options?.autoDownload && downloadUrl && /\.exe(\?|$)/i.test(downloadUrl)) {
          void this.downloadUpdate(downloadUrl, expectedSha256, latestVersion);
        }
      }

      return {
        hasUpdate: true,
        currentVersion,
        latestVersion,
        releaseUrl,
        downloadUrl,
        expectedSha256,
      };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      if (this.status.phase === 'checking') this.setStatus({ phase: 'idle', checkedAt: Date.now(), error });
      return {
        hasUpdate: false,
        currentVersion,
        latestVersion: currentVersion,
        releaseUrl: RELEASES_URL,
        error,
      };
    } finally {
      this.checking = false;
    }
  }

  async downloadUpdate(
    explicitUrl?: string,
    explicitSha256?: string,
    explicitVersion?: string,
  ): Promise<{ ok: boolean; filePath?: string; error?: string }> {
    const downloadUrl = (explicitUrl || this.status.downloadUrl || '').trim();
    const expectedSha256 = explicitSha256 || this.status.expectedSha256;
    const versionLabel = explicitVersion || this.status.latestVersion || 'latest';

    if (!/^https:\/\/github\.com\//i.test(downloadUrl)) {
      return { ok: false, error: 'Invalid update URL.' };
    }
    if (this.downloading) {
      return { ok: false, error: 'Update download is already in progress.' };
    }

    if (
      this.status.phase === 'downloaded' &&
      this.status.latestVersion === versionLabel &&
      this.status.downloadedPath
    ) {
      const exists = await fs.access(this.status.downloadedPath).then(() => true).catch(() => false);
      if (exists) return { ok: true, filePath: this.status.downloadedPath };
    }

    this.downloading = true;
    this.setStatus({
      phase: 'downloading',
      latestVersion: versionLabel,
      downloadUrl,
      expectedSha256,
      progressPercent: 0,
      progressStatus: 'Connecting to GitHub...',
      error: undefined,
    });
    this.deps.onProgress({ percent: 0, status: 'Connecting to GitHub...' });

    try {
      const res = await fetch(downloadUrl, { signal: AbortSignal.timeout(180_000) });
      if (!res.ok || !res.body) {
        throw new Error(`Download failed (HTTP ${res.status})`);
      }
      const dlLabel = path.basename(new URL(downloadUrl).pathname) || 'Andy-Setup.exe';
      const { buffer: buf } = await downloadResponseWithProgress({
        response: res,
        label: dlLabel,
        intervalMs: 1000,
        onProgress: (snap) => {
          const pct = snap.percent >= 0 ? Math.min(99, snap.percent) : 50;
          this.setStatus({ phase: 'downloading', progressPercent: pct, progressStatus: snap.barLine });
          this.deps.onProgress({ percent: pct, status: snap.barLine });
        },
      });

      if (buf.byteLength < MIN_INSTALLER_BYTES) {
        throw new Error('Downloaded installer looks incomplete.');
      }

      if (expectedSha256?.trim()) {
        this.deps.onProgress({ percent: 95, status: 'Verifying SHA-256 checksum...' });
        const actualSha = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
        const wantSha = expectedSha256.replace(/^sha256:/i, '').trim().toLowerCase();
        if (actualSha !== wantSha) {
          throw new Error(`SHA-256 verification failed! Expected ${wantSha.slice(0, 12)}..., got ${actualSha.slice(0, 12)}...`);
        }
      }

      const cacheDir = this.getUpdateCacheDir();
      await fs.mkdir(cacheDir, { recursive: true });
      const oldEntries = await fs.readdir(cacheDir).catch(() => []);
      for (const name of oldEntries) {
        if (/^Andy-Setup-.*\.exe$/i.test(name)) {
          await fs.unlink(path.join(cacheDir, name)).catch(() => {});
        }
      }
      const safeVer = versionLabel.replace(/[^a-zA-Z0-9._-]/g, '');
      const destPath = path.join(cacheDir, `Andy-Setup-${safeVer}.exe`);
      await fs.writeFile(destPath, buf);

      this.setStatus({
        phase: 'downloaded',
        downloadedPath: destPath,
        progressPercent: 100,
        progressStatus: `v${versionLabel} ready — click Restart to install or it installs automatically on exit.`,
        error: undefined,
      });
      this.deps.onProgress({ percent: 100, status: `v${versionLabel} verified and ready to install.` });

      const prefs = await this.deps.getPrefs().catch(() => ({ autoUpdateEnabled: true, autoInstallOnQuit: true, assistantName: 'Andy' }));
      this.deps.onNotify(
        `${prefs.assistantName} v${versionLabel} Ready`,
        'Update downloaded and verified. Click Restart & Update in the top bar or close the app to install automatically.',
      );
      return { ok: true, filePath: destPath };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.setStatus({ phase: 'error', error, progressStatus: undefined });
      return { ok: false, error };
    } finally {
      this.downloading = false;
    }
  }

  private async launchInstallerScript(installerPath: string, relaunch: boolean): Promise<void> {
    if (this.installLaunched) return;
    this.installLaunched = true;

    const cacheDir = this.getUpdateCacheDir();
    await fs.mkdir(cacheDir, { recursive: true });
    const scriptPath = path.join(cacheDir, 'apply-update.ps1');
    const scriptBody = buildWindowsUpdateScript({
      pid: process.pid,
      installerPath,
      appExePath: this.deps.appExePath,
      relaunch,
    });
    await fs.writeFile(scriptPath, scriptBody, 'utf8');

    spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { detached: true, stdio: 'ignore', windowsHide: true },
    ).unref();
  }

  async installDownloadedAndRestart(): Promise<{ ok: boolean; error?: string }> {
    const filePath = this.status.downloadedPath;
    if (!filePath) {
      return { ok: false, error: 'No downloaded update ready.' };
    }
    const exists = await fs.access(filePath).then(() => true).catch(() => false);
    if (!exists) {
      this.setStatus({ phase: 'available', downloadedPath: undefined });
      return { ok: false, error: 'Downloaded update file was removed. Please retry download.' };
    }
    this.setStatus({ phase: 'installing', progressPercent: 100, progressStatus: 'Installing & restarting...' });
    this.deps.onProgress({ percent: 100, status: 'Installing & restarting...' });
    await this.launchInstallerScript(filePath, true);
    setTimeout(() => this.deps.onQuitForUpdate(), 450);
    return { ok: true };
  }

  installOnQuitIfReady(): void {
    if (!this.deps.isPackaged || !this.cachedAutoInstallOnQuit || this.installLaunched) return;
    if (this.status.phase !== 'downloaded' || !this.status.downloadedPath) return;
    const installerPath = this.status.downloadedPath;
    this.installLaunched = true;
    const scriptPath = path.join(this.getUpdateCacheDir(), 'apply-update.ps1');
    const scriptBody = buildWindowsUpdateScript({
      pid: process.pid,
      installerPath,
      appExePath: this.deps.appExePath,
      relaunch: false,
    });
    // Best-effort sync write via spawn -Command avoids losing race during app shutdown
    const encoded = Buffer.from(scriptBody, 'utf16le').toString('base64');
    void scriptPath;
    spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { detached: true, stdio: 'ignore', windowsHide: true },
    ).unref();
  }
}
