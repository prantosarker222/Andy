import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { downloadResponseWithProgress } from '../utils/downloadProgress';

export interface OfflineWhisperStatus {
  installed: boolean;
  whisperDir: string;
  cliPath: string;
  modelPath: string;
}

const WHISPER_BIN_URL = 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.4/whisper-bin-x64.zip';
const WHISPER_MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin';

async function findCliExe(dir: string): Promise<string | null> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isFile() && (e.name.toLowerCase() === 'whisper-cli.exe' || e.name.toLowerCase() === 'main.exe')) {
      return full;
    }
    if (e.isDirectory()) {
      const sub = await findCliExe(full);
      if (sub) return sub;
    }
  }
  return null;
}

export async function getOfflineWhisperStatus(userDataDir: string): Promise<OfflineWhisperStatus> {
  const whisperDir = path.join(userDataDir, 'andy', 'whisper');
  const modelPath = path.join(whisperDir, 'ggml-base.bin');
  const foundCli = await findCliExe(whisperDir);
  const modelExists = await fs.access(modelPath).then(() => true).catch(() => false);
  return {
    installed: Boolean(foundCli && modelExists),
    whisperDir,
    cliPath: foundCli || path.join(whisperDir, 'whisper-cli.exe'),
    modelPath,
  };
}

export async function installOfflineWhisper(
  userDataDir: string,
  onProgress?: (status: string, percent?: number) => void,
): Promise<OfflineWhisperStatus> {
  const whisperDir = path.join(userDataDir, 'andy', 'whisper');
  await fs.mkdir(whisperDir, { recursive: true });

  onProgress?.('Downloading whisper.cpp Windows engine...', 0);
  const zipRes = await fetch(WHISPER_BIN_URL, { signal: AbortSignal.timeout(120000) });
  if (!zipRes.ok) throw new Error(`Failed to download whisper binary (${zipRes.status})`);
  const zipPath = path.join(whisperDir, 'whisper-bin-x64.zip');
  const { buffer: zipBuf } = await downloadResponseWithProgress({
    response: zipRes,
    label: 'whisper-bin-x64.zip',
    intervalMs: 1000,
    onProgress: (snap) => {
      const scaled = snap.percent >= 0 ? Math.round(snap.percent * 0.2) : 10;
      onProgress?.(snap.barLine, scaled);
    },
  });
  await fs.writeFile(zipPath, zipBuf);

  onProgress?.('Extracting whisper-cli.exe...', 22);
  await new Promise<void>((resolve, reject) => {
    const proc = spawn('tar.exe', ['-xf', zipPath, '-C', whisperDir], { windowsHide: true });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`tar exited ${code}`))));
  });
  await fs.rm(zipPath, { force: true }).catch(() => {});

  const modelPath = path.join(whisperDir, 'ggml-base.bin');
  const modelExists = await fs.access(modelPath).then(() => true).catch(() => false);
  if (!modelExists) {
    onProgress?.('Downloading ggml-base.bin (~142 MB)...', 25);
    const modRes = await fetch(WHISPER_MODEL_URL, { signal: AbortSignal.timeout(240000) });
    if (!modRes.ok) throw new Error(`Failed to download whisper model (${modRes.status})`);
    const { buffer: modelBuf } = await downloadResponseWithProgress({
      response: modRes,
      label: 'ggml-base.bin',
      intervalMs: 1000,
      onProgress: (snap) => {
        const scaled = snap.percent >= 0 ? 25 + Math.round(snap.percent * 0.74) : 60;
        onProgress?.(snap.barLine, scaled);
      },
    });
    await fs.writeFile(modelPath, modelBuf);
  }

  onProgress?.('Offline Voice Engine ready! 100%', 100);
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

  const wavPath = path.join(status.whisperDir, `rec-${Date.now()}.wav`);
  await fs.writeFile(wavPath, Buffer.from(params.audioBase64, 'base64'));
  try {
    const args = ['-m', status.modelPath, '-f', wavPath, '-l', params.language, '-nt'];
    const text = await new Promise<string>((resolve, reject) => {
      const proc = spawn(status.cliPath, args, { cwd: path.dirname(status.cliPath), windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        proc.kill();
        reject(new Error('Offline Whisper timed out.'));
      }, 30000);
      proc.stdout.on('data', (d: Buffer) => { out += d.toString('utf8'); });
      proc.stderr.on('data', (d: Buffer) => { err += d.toString('utf8'); });
      proc.on('error', (e) => { clearTimeout(timer); reject(e); });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(out.trim());
        else reject(new Error(err || `whisper-cli exited ${code}`));
      });
    });

    const cleaned = text.replace(/\[BLANK_AUDIO\]/gi, '').trim();
    return cleaned
      ? { ok: true, text: cleaned, provider: 'Offline Whisper (ggml-base)' }
      : { ok: false, text: '', error: 'No speech detected in audio.' };
  } finally {
    await fs.rm(wavPath, { force: true }).catch(() => {});
  }
}
