import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface DownloadProgressSnapshot {
  label: string;
  percent: number; // 0..100 when totalBytes > 0, else -1
  receivedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSec: number | null;
  elapsedSec: number;
  barLine: string;
  done: boolean;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function formatWgetProgressLine(params: {
  label: string;
  receivedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSec: number | null;
  elapsedSec: number;
  done?: boolean;
  barWidth?: number;
}): string {
  const width = params.barWidth ?? 22;
  const shortLabel = params.label.length > 26 ? `${params.label.slice(0, 23)}...` : params.label;
  const speedStr = `${formatBytes(params.speedBytesPerSec)}/s`;

  if (params.totalBytes > 0) {
    const pct = params.done ? 100 : Math.min(99, Math.floor((params.receivedBytes / params.totalBytes) * 100));
    const filled = Math.round((pct / 100) * width);
    const bar =
      pct >= 100
        ? '='.repeat(width)
        : filled > 0
          ? `${'='.repeat(Math.max(0, filled - 1))}>${' '.repeat(Math.max(0, width - filled))}`
          : ' '.repeat(width);
    const pctStr = `${String(pct).padStart(3, ' ')}%`;
    const sizeStr = `${formatBytes(params.receivedBytes)} / ${formatBytes(params.totalBytes)}`;
    const tail = params.done
      ? `done ${formatDuration(params.elapsedSec)}`
      : params.etaSec !== null
        ? `ETA ${formatDuration(params.etaSec)}`
        : `elapsed ${formatDuration(params.elapsedSec)}`;
    return `${shortLabel} ${pctStr} [${bar}] ${sizeStr}  ${speedStr}  ${tail}`;
  }

  if (params.done) {
    return `${shortLabel} 100% [${'='.repeat(width)}] ${formatBytes(params.receivedBytes)}  ${speedStr}  done ${formatDuration(params.elapsedSec)}`;
  }

  const pos = Math.floor(params.elapsedSec * 3) % Math.max(1, width - 4);
  const bar = `${' '.repeat(pos)}<==>${' '.repeat(Math.max(0, width - 4 - pos))}`;
  return `${shortLabel}  --% [${bar}] ${formatBytes(params.receivedBytes)}  ${speedStr}  elapsed ${formatDuration(params.elapsedSec)}`;
}

/**
 * Reads a Fetch Response body stream with wget/terminal-style progress snapshots
 * emitted every `intervalMs` (default 1000ms), plus immediate start and 100% completion ticks.
 */
export async function downloadResponseWithProgress(params: {
  response: Response;
  label: string;
  intervalMs?: number;
  onProgress?: (snap: DownloadProgressSnapshot) => void;
}): Promise<{ buffer: Buffer; finalLine: string; elapsedSec: number }> {
  const { response, label, intervalMs = 1000, onProgress } = params;
  const totalBytes = Number(response.headers.get('content-length') || 0);
  const startedAt = Date.now();
  let lastEmitAt = 0;
  let lastBytes = 0;
  let receivedBytes = 0;

  const emit = (done = false) => {
    const now = Date.now();
    const elapsedSec = Math.max(0.001, (now - startedAt) / 1000);
    const intervalSec = lastEmitAt > 0 ? Math.max(0.001, (now - lastEmitAt) / 1000) : elapsedSec;
    const avgSpeed = receivedBytes / elapsedSec;
    const instantSpeed = lastEmitAt > 0 ? (receivedBytes - lastBytes) / intervalSec : avgSpeed;
    const speedBytesPerSec = done ? avgSpeed : Math.max(0, instantSpeed * 0.6 + avgSpeed * 0.4);
    const remaining = totalBytes > 0 ? Math.max(0, totalBytes - receivedBytes) : 0;
    const etaSec = !done && totalBytes > 0 && speedBytesPerSec > 0 ? remaining / speedBytesPerSec : null;
    const percent = done ? 100 : totalBytes > 0 ? Math.min(99, Math.floor((receivedBytes / totalBytes) * 100)) : -1;
    const barLine = formatWgetProgressLine({
      label,
      receivedBytes,
      totalBytes,
      speedBytesPerSec,
      etaSec,
      elapsedSec,
      done,
    });
    lastEmitAt = now;
    lastBytes = receivedBytes;
    const snap: DownloadProgressSnapshot = {
      label,
      percent,
      receivedBytes,
      totalBytes,
      speedBytesPerSec,
      etaSec,
      elapsedSec,
      barLine,
      done,
    };
    onProgress?.(snap);
    return barLine;
  };

  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    receivedBytes = buffer.byteLength;
    const finalLine = emit(true);
    return { buffer, finalLine, elapsedSec: (Date.now() - startedAt) / 1000 };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  emit(false);

  const timer = setInterval(() => {
    emit(false);
  }, Math.max(250, intervalMs));

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        receivedBytes += value.byteLength;
        if (Date.now() - lastEmitAt >= intervalMs) {
          emit(false);
        }
      }
    }
  } finally {
    clearInterval(timer);
  }

  const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  receivedBytes = buffer.byteLength;
  const finalLine = emit(true);
  return { buffer, finalLine, elapsedSec: (Date.now() - startedAt) / 1000 };
}

/**
 * Streams a Fetch Response directly to disk with wget-style progress ticks and an
 * idle-stall timeout (resets on every received chunk, never buffers full file in RAM).
 */
export async function downloadResponseToFileWithProgress(params: {
  response: Response;
  destPath: string;
  label: string;
  intervalMs?: number;
  idleTimeoutMs?: number;
  onProgress?: (snap: DownloadProgressSnapshot) => void;
}): Promise<{ bytesWritten: number; finalLine: string; elapsedSec: number }> {
  const { response, destPath, label, intervalMs = 1000, idleTimeoutMs = 60_000, onProgress } = params;
  const totalBytes = Number(response.headers.get('content-length') || 0);
  const startedAt = Date.now();
  let lastEmitAt = 0;
  let lastBytes = 0;
  let receivedBytes = 0;
  let lastChunkAt = Date.now();

  await fs.mkdir(path.dirname(destPath), { recursive: true });

  const emit = (done = false) => {
    const now = Date.now();
    const elapsedSec = Math.max(0.001, (now - startedAt) / 1000);
    const intervalSec = lastEmitAt > 0 ? Math.max(0.001, (now - lastEmitAt) / 1000) : elapsedSec;
    const avgSpeed = receivedBytes / elapsedSec;
    const instantSpeed = lastEmitAt > 0 ? (receivedBytes - lastBytes) / intervalSec : avgSpeed;
    const speedBytesPerSec = done ? avgSpeed : Math.max(0, instantSpeed * 0.6 + avgSpeed * 0.4);
    const remaining = totalBytes > 0 ? Math.max(0, totalBytes - receivedBytes) : 0;
    const etaSec = !done && totalBytes > 0 && speedBytesPerSec > 0 ? remaining / speedBytesPerSec : null;
    const percent = done ? 100 : totalBytes > 0 ? Math.min(99, Math.floor((receivedBytes / totalBytes) * 100)) : -1;
    const barLine = formatWgetProgressLine({
      label,
      receivedBytes,
      totalBytes,
      speedBytesPerSec,
      etaSec,
      elapsedSec,
      done,
    });
    lastEmitAt = now;
    lastBytes = receivedBytes;
    onProgress?.({
      label,
      percent,
      receivedBytes,
      totalBytes,
      speedBytesPerSec,
      etaSec,
      elapsedSec,
      barLine,
      done,
    });
    return barLine;
  };

  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    receivedBytes = buffer.byteLength;
    await fs.writeFile(destPath, buffer);
    const finalLine = emit(true);
    return { bytesWritten: receivedBytes, finalLine, elapsedSec: (Date.now() - startedAt) / 1000 };
  }

  const reader = response.body.getReader();
  const out = fsSync.createWriteStream(destPath);
  emit(false);

  const waitForDrain = () =>
    new Promise<void>((resolve, reject) => {
      const onDrain = () => {
        cleanup();
        resolve();
      };
      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };
      const cleanup = () => {
        out.off('drain', onDrain);
        out.off('error', onError);
      };
      out.once('drain', onDrain);
      out.once('error', onError);
    });

  const timer = setInterval(() => {
    emit(false);
  }, Math.max(250, intervalMs));

  let failed = false;
  try {
    while (true) {
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      const readPromise = reader.read();
      const timeoutPromise = new Promise<never>((_, reject) => {
        idleTimer = setTimeout(() => {
          reject(new Error(`Download stalled (no data received for ${Math.round(idleTimeoutMs / 1000)}s).`));
        }, Math.max(1000, idleTimeoutMs));
      });
      let chunk: { done: boolean; value?: Uint8Array };
      try {
        chunk = await Promise.race([readPromise, timeoutPromise]);
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
      }
      if (chunk.done) break;
      if (chunk.value && chunk.value.byteLength > 0) {
        lastChunkAt = Date.now();
        receivedBytes += chunk.value.byteLength;
        if (!out.write(Buffer.from(chunk.value))) {
          await waitForDrain();
        }
        if (Date.now() - lastEmitAt >= intervalMs) {
          emit(false);
        }
      }
      if (Date.now() - lastChunkAt > idleTimeoutMs) {
        throw new Error(`Download stalled (no data received for ${Math.round(idleTimeoutMs / 1000)}s).`);
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.once('error', reject);
      out.end(() => resolve());
    });
  } catch (err) {
    failed = true;
    out.destroy();
    await reader.cancel().catch(() => {});
    await fs.rm(destPath, { force: true }).catch(() => {});
    throw err;
  } finally {
    clearInterval(timer);
    if (!failed && !out.closed && !out.destroyed) {
      out.end();
    }
  }

  const finalLine = emit(true);
  return { bytesWritten: receivedBytes, finalLine, elapsedSec: (Date.now() - startedAt) / 1000 };
}
