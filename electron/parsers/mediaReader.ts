import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AnddySettings } from '../../shared/types';
import { transcribeAudioWithApi } from '../llm/speechToText';
import { analyzeImageWithNemotronPipeline } from '../vision/visionAnalyzer';

const execFileAsync = promisify(execFile);

export const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac']);
export const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.avi']);

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const AUDIO_MIME_MAP: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
};

export function isAudioExtension(ext: string): boolean {
  return AUDIO_EXTENSIONS.has(ext.toLowerCase());
}

export function isVideoExtension(ext: string): boolean {
  return VIDEO_EXTENSIONS.has(ext.toLowerCase());
}

export function isMediaExtension(ext: string): boolean {
  const lower = ext.toLowerCase();
  return AUDIO_EXTENSIONS.has(lower) || VIDEO_EXTENSIONS.has(lower);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function hasFfmpeg(): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', ['-version'], { windowsHide: true, timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export interface ReadMediaResult {
  kind: 'audio' | 'video';
  metadata: string;
  text: string;
  provider?: string;
}

export async function readMediaFile(
  filePath: string,
  settings: AnddySettings,
  userDataDir?: string,
): Promise<ReadMediaResult> {
  const ext = path.extname(filePath).toLowerCase();
  const stat = await fs.stat(filePath);
  const name = path.basename(filePath);
  const activeProfile =
    settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];
  const metadata = `File: ${name} | Size: ${formatBytes(stat.size)} | Type: ${ext.replace('.', '').toUpperCase()}`;

  if (isAudioExtension(ext)) {
    if (stat.size > MAX_AUDIO_BYTES) {
      return {
        kind: 'audio',
        metadata,
        text: `[AUDIO — ${metadata}]\n\nFile exceeds the 25 MB transcription limit. Trim or compress the audio first.`,
      };
    }
    const buf = await fs.readFile(filePath);
    const mimeType = AUDIO_MIME_MAP[ext] ?? 'audio/wav';
    const res = await transcribeAudioWithApi({
      audioBase64: buf.toString('base64'),
      mimeType,
      language: 'auto',
      activeProfile,
      allProfiles: settings.profiles,
      userDataDir,
    });
    if (res.ok) {
      return {
        kind: 'audio',
        metadata,
        provider: res.provider,
        text: `[AUDIO TRANSCRIPT — ${metadata}${res.provider ? ` | Transcribed by ${res.provider}` : ''}]\n\n${res.text}`,
      };
    }
    return {
      kind: 'audio',
      metadata,
      text: `[AUDIO — ${metadata}]\n\nTranscription unavailable: ${res.error || 'No speech-to-text provider configured.'}`,
    };
  }

  if (isVideoExtension(ext)) {
    const ffmpegAvailable = await hasFfmpeg();
    if (!ffmpegAvailable) {
      return {
        kind: 'video',
        metadata,
        text: `[VIDEO — ${metadata}]\n\nTip: Install \`ffmpeg\` (Settings → General → System Self-Doctor) to enable automatic audio transcription & keyframe visual analysis for videos.`,
      };
    }

    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const tmpWav = path.join(os.tmpdir(), `andy-video-${stamp}.wav`);
    const frameFiles = [
      path.join(os.tmpdir(), `andy-frame-${stamp}-1.png`),
      path.join(os.tmpdir(), `andy-frame-${stamp}-2.png`),
    ];
    const sections: string[] = [];
    let provider: string | undefined;

    try {
      // 1. Extract & transcribe audio track (best-effort; silent screen recordings skip cleanly)
      try {
        await execFileAsync(
          'ffmpeg',
          ['-y', '-i', filePath, '-t', '300', '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', tmpWav],
          { windowsHide: true, timeout: 60000 },
        );
        const wavStat = await fs.stat(tmpWav).catch(() => null);
        if (wavStat && wavStat.size > 0 && wavStat.size <= MAX_AUDIO_BYTES) {
          const wavBuf = await fs.readFile(tmpWav);
          const res = await transcribeAudioWithApi({
            audioBase64: wavBuf.toString('base64'),
            mimeType: 'audio/wav',
            language: 'auto',
            activeProfile,
            allProfiles: settings.profiles,
            userDataDir,
          });
          if (res.ok) {
            provider = res.provider;
            sections.push(
              `### Audio Transcript (first 5 min max${res.provider ? ` · ${res.provider}` : ''})\n\n${res.text}`,
            );
          } else if (res.error) {
            sections.push(`### Audio Transcript\n\nUnavailable: ${res.error}`);
          }
        } else if (wavStat && wavStat.size > MAX_AUDIO_BYTES) {
          sections.push('### Audio Transcript\n\nExtracted audio exceeds the 25 MB transcription limit.');
        }
      } catch {
        sections.push('### Audio Transcript\n\nNo audio track detected (silent video or screen recording).');
      }

      // 2. Extract up to 2 keyframes & run visual analysis (works even on silent recordings)
      try {
        await execFileAsync(
          'ffmpeg',
          ['-y', '-ss', '00:00:01', '-i', filePath, '-frames:v', '1', frameFiles[0]],
          { windowsHide: true, timeout: 25000 },
        ).catch(() => {});
        await execFileAsync(
          'ffmpeg',
          ['-y', '-ss', '00:00:10', '-i', filePath, '-frames:v', '1', frameFiles[1]],
          { windowsHide: true, timeout: 25000 },
        ).catch(() => {});

        const frameReports: string[] = [];
        const labels = ['~1s', '~10s'];
        for (let i = 0; i < frameFiles.length; i++) {
          const fStat = await fs.stat(frameFiles[i]).catch(() => null);
          if (!fStat || fStat.size === 0 || fStat.size > 6 * 1024 * 1024) continue;
          const imgBuf = await fs.readFile(frameFiles[i]);
          const dataUrl = `data:image/png;base64,${imgBuf.toString('base64')}`;
          const visionRes = await analyzeImageWithNemotronPipeline({
            attachment: {
              name: `${name}-frame-${i + 1}.png`,
              content: '[Video keyframe]',
              kind: 'image',
              mimeType: 'image/png',
              dataUrl,
            },
            userPrompt: 'Describe what is shown on screen in this video frame, including visible UI, text, errors, or key subjects.',
            activeProfile,
            allProfiles: settings.profiles,
            modelPool: settings.modelPool,
          });
          if (visionRes?.summaryReport?.trim()) {
            frameReports.push(`**Frame ${i + 1} (${labels[i]}):**\n${visionRes.summaryReport.trim()}`);
          }
        }
        if (frameReports.length > 0) {
          sections.push(`### Visual Frame Analysis\n\n${frameReports.join('\n\n')}`);
        }
      } catch {
        // Vision analysis is best-effort
      }

      if (sections.length === 0) {
        return {
          kind: 'video',
          metadata,
          text: `[VIDEO — ${metadata}]\n\nCould not extract audio or keyframes from this video.`,
        };
      }
      return {
        kind: 'video',
        metadata,
        provider,
        text: `[VIDEO ANALYSIS — ${metadata}]\n\n${sections.join('\n\n')}`,
      };
    } finally {
      await fs.rm(tmpWav, { force: true }).catch(() => {});
      for (const ff of frameFiles) {
        await fs.rm(ff, { force: true }).catch(() => {});
      }
    }
  }

  return {
    kind: 'audio',
    metadata,
    text: `[MEDIA — ${metadata}]\n\nUnsupported media extension: ${ext}`,
  };
}
