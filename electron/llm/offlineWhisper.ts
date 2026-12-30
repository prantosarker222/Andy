import { spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OfflineWhisperModel } from '../../shared/types';
import { downloadResponseToFileWithProgress } from '../utils/downloadProgress';

export interface OfflineWhisperStatus {
  installed: boolean;
  bundled?: boolean;
  whisperDir: string;
  cliPath: string;
  modelPath: string;
  exePath: string;
  exeExists: boolean;
  modelExists: boolean;
  modelKind?: OfflineWhisperModel;
}

export function resolveBundledVoiceDir(): string | null {
  const envDir = process.env.ANDY_BUNDLED_VOICE_DIR?.trim();
  if (envDir) {
    return fsSync.existsSync(envDir) ? envDir : null;
  }
  const proc = process as NodeJS.Process & { resourcesPath?: string };
  const candidates = [
    typeof proc.resourcesPath === 'string' ? path.join(proc.resourcesPath, 'andy-voice-engine') : '',
    path.resolve(__dirname, '..', 'andy-voice-engine'),
    path.resolve(process.cwd(), 'andy-voice-engine'),
  ];
  for (const dir of candidates) {
    if (dir && fsSync.existsSync(dir)) {
      return dir;
    }
  }
  return null;
}

const WHISPER_BIN_URLS = [
  'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
  'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip',
];

const WHISPER_MODELS: Record<OfflineWhisperModel, { file: string; url: string; label: string; sizeHint: string }> = {
  'small-q5': {
    file: 'ggml-small-q5_1.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin',
    label: 'Small-Q5 Bangla',
    sizeHint: '~190 MB',
  },
  base: {
    file: 'ggml-base.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    label: 'Base',
    sizeHint: '~142 MB',
  },
};

export function buildWhisperCliArgs(params: {
  modelPath: string;
  wavPath: string;
  outPrefix: string;
  language: 'bn' | 'en' | 'auto';
}): string[] {
  // Never pass non-ASCII Bangla text via --prompt on Windows: whisper-cli.exe reads argv[]
  // using ANSI (Windows-1252), turning Bangla characters into "????" and echoing "??????" into chat.
  return ['-m', params.modelPath, '-f', params.wavPath, '-l', params.language, '-nt', '-otxt', '-of', params.outPrefix];
}

async function findCliExe(dir: string): Promise<string | null> {
  let fallbackMain: string | null = null;
  const walk = async (cur: string): Promise<string | null> => {
    const entries = await fs.readdir(cur, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isFile()) {
        const lower = e.name.toLowerCase();
        if (lower === 'whisper-cli.exe') return full;
        if (lower === 'main.exe' && !fallbackMain) fallbackMain = full;
      } else if (e.isDirectory()) {
        const sub = await walk(full);
        if (sub) return sub;
      }
    }
    return null;
  };
  const preferred = await walk(dir);
  return preferred || fallbackMain;
}

async function fetchWhisperBinaryResponse(): Promise<Response> {
  let lastErr = '';
  for (const url of WHISPER_BIN_URLS) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (res.ok) return res;
      lastErr = `HTTP ${res.status} from ${url}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }

  // Dynamic fallback: query GitHub releases API for the newest whisper-bin-x64.zip asset
  try {
    const apiRes = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=6', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Andy-Voice-Installer/1.6.10' },
      signal: AbortSignal.timeout(15_000),
    });
    if (apiRes.ok) {
      const releases = (await apiRes.json()) as Array<{
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      }>;
      for (const rel of releases) {
        const asset = (rel.assets ?? []).find(
          (a) => a.name?.toLowerCase() === 'whisper-bin-x64.zip' && a.browser_download_url,
        );
        if (asset?.browser_download_url) {
          const binRes = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(120_000) });
          if (binRes.ok) return binRes;
        }
      }
    }
  } catch (err) {
    lastErr = err instanceof Error ? err.message : String(err);
  }

  throw new Error(`Failed to download whisper.cpp Windows binary (${lastErr || 'no release asset found'}).`);
}

export async function getOfflineWhisperStatus(userDataDir: string): Promise<OfflineWhisperStatus> {
  const inspectDir = async (dir: string, bundled: boolean): Promise<OfflineWhisperStatus> => {
    const foundCli = await findCliExe(dir);
    const smallPath = path.join(dir, WHISPER_MODELS['small-q5'].file);
    const basePath = path.join(dir, WHISPER_MODELS.base.file);

    const hasSmall = await fs.access(smallPath).then(() => true).catch(() => false);
    const hasBase = await fs.access(basePath).then(() => true).catch(() => false);

    const modelKind: OfflineWhisperModel | undefined = hasSmall ? 'small-q5' : hasBase ? 'base' : undefined;
    const modelPath = hasSmall ? smallPath : basePath;
    const modelExists = hasSmall || hasBase;
    const exePath = foundCli || path.join(dir, 'whisper-cli.exe');
    const exeExists = Boolean(foundCli);

    return {
      installed: Boolean(foundCli && modelExists),
      bundled,
      whisperDir: dir,
      cliPath: exePath,
      exePath,
      modelPath,
      exeExists,
      modelExists,
      modelKind,
    };
  };

  const userDir = path.join(userDataDir, 'andy', 'whisper');
  const userStatus = await inspectDir(userDir, false);
  if (userStatus.installed) return userStatus;

  const bundledDir = resolveBundledVoiceDir();
  if (bundledDir) {
    const bundledStatus = await inspectDir(bundledDir, true);
    if (bundledStatus.installed) return bundledStatus;
  }

  return userStatus;
}

export async function installOfflineWhisper(
  userDataDir: string,
  onProgress?: (status: string, percent?: number) => void,
  modelQuality: OfflineWhisperModel = 'small-q5',
): Promise<OfflineWhisperStatus> {
  const whisperDir = path.join(userDataDir, 'andy', 'whisper');
  await fs.mkdir(whisperDir, { recursive: true });

  const existingCli = await findCliExe(whisperDir);
  if (!existingCli) {
    onProgress?.('Downloading whisper.cpp Windows engine (b5907)...', 0);
    const zipRes = await fetchWhisperBinaryResponse();
    const zipPath = path.join(whisperDir, 'whisper-bin-x64.zip');
    await downloadResponseToFileWithProgress({
      response: zipRes,
      destPath: zipPath,
      label: 'whisper-bin-x64.zip',
      intervalMs: 1000,
      idleTimeoutMs: 60_000,
      onProgress: (snap) => {
        const scaled = snap.percent >= 0 ? Math.round(snap.percent * 0.2) : 10;
        onProgress?.(snap.barLine, scaled);
      },
    });

    onProgress?.('Extracting whisper-cli.exe...', 22);
    await new Promise<void>((resolve, reject) => {
      const proc = spawn('tar.exe', ['-xf', zipPath, '-C', whisperDir], { windowsHide: true });
      proc.on('error', reject);
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`tar exited ${code}`))));
    });
    await fs.rm(zipPath, { force: true }).catch(() => {});
  }

  const targetModel = WHISPER_MODELS[modelQuality] ?? WHISPER_MODELS['small-q5'];
  const modelPath = path.join(whisperDir, targetModel.file);
  const modelExists = await fs.access(modelPath).then(() => true).catch(() => false);
  if (!modelExists) {
    onProgress?.(`Downloading ${targetModel.file} (${targetModel.sizeHint})...`, 25);
    const modRes = await fetch(targetModel.url, { signal: AbortSignal.timeout(300_000) });
    if (!modRes.ok) throw new Error(`Failed to download whisper model (${modRes.status})`);
    await downloadResponseToFileWithProgress({
      response: modRes,
      destPath: modelPath,
      label: targetModel.file,
      intervalMs: 1000,
      idleTimeoutMs: 60_000,
      onProgress: (snap) => {
        const scaled = snap.percent >= 0 ? 25 + Math.round(snap.percent * 0.74) : 60;
        onProgress?.(snap.barLine, scaled);
      },
    });
  }

  onProgress?.(`Offline Voice Engine (${targetModel.label}) ready! 100%`, 100);
  return getOfflineWhisperStatus(userDataDir);
}

export async function transcribeWithOfflineWhisper(params: {
  userDataDir: string;
  audioBase64: string;
  language: 'bn' | 'en' | 'auto';
}): Promise<{ ok: boolean; text: string; provider?: string; error?: string }> {
  const status = await getOfflineWhisperStatus(params.userDataDir);
  if (!status.installed) {
    return { ok: false, text: '', error: 'Offline Whisper engine is not installed.' };
  }

  // Write temporary WAV/TXT files into writable userDataDir (never inside read-only resources/)
  const tmpDir = path.join(params.userDataDir, 'andy', 'whisper-tmp');
  await fs.mkdir(tmpDir, { recursive: true });
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const wavPath = path.join(tmpDir, `rec-${stamp}.wav`);
  const outPrefix = path.join(tmpDir, `out-${stamp}`);
  const txtPath = `${outPrefix}.txt`;
  await fs.writeFile(wavPath, Buffer.from(params.audioBase64, 'base64'));
  try {
    const args = buildWhisperCliArgs({
      modelPath: status.modelPath,
      wavPath,
      outPrefix,
      language: params.language,
    });
    const stdoutText = await new Promise<string>((resolve, reject) => {
      const proc = spawn(status.cliPath, args, { cwd: path.dirname(status.cliPath), windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        proc.kill();
        reject(new Error('Offline Whisper timed out.'));
      }, 65_000);
      proc.stdout.on('data', (d: Buffer) => { out += d.toString('utf8'); });
      proc.stderr.on('data', (d: Buffer) => { err += d.toString('utf8'); });
      proc.on('error', (e) => { clearTimeout(timer); reject(e); });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(out.trim());
        else reject(new Error(err || `whisper-cli exited ${code}`));
      });
    });

    // Prefer UTF-8 .txt output file to avoid Windows ANSI codepage mojibake on Bengali Unicode
    let text = '';
    try {
      text = await fs.readFile(txtPath, 'utf8');
    } catch {
      text = stdoutText;
    }

    const cleaned = text.replace(/\[BLANK_AUDIO\]/gi, '').replace(/^\uFEFF/, '').trim();
    const baseLabel = status.modelKind === 'small-q5' ? 'Small-Q5 Bangla' : 'Base';
    const label = status.bundled ? `Bundled ${baseLabel}` : baseLabel;
    if (!cleaned || /^[?\s.,!।\-_]+$/.test(cleaned)) {
      return {
        ok: false,
        text: '',
        error: 'মাইকে স্পষ্ট কথা শোনা যায়নি — আবার বলুন অথবা Settings → Voice & Audio থেকে মাইক্রোফোন চেক করুন।',
      };
    }
    return { ok: true, text: cleaned, provider: `Offline Whisper (${label})` };
  } finally {
    await fs.rm(wavPath, { force: true }).catch(() => {});
    await fs.rm(txtPath, { force: true }).catch(() => {});
  }
}
