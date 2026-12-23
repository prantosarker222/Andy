import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AnddySettings } from '../../shared/types';
import { sanitizeApiKey } from '../storage/store';

const execFileAsync = promisify(execFile);

export interface SynthesizeSpeechResult {
  ok: boolean;
  audioBase64?: string;
  mimeType?: string;
  provider?: string;
  error?: string;
}

export function cleanTextForSpeech(raw: string): string {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_>~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1800);
}

export function pickDefaultEdgeVoice(text: string, preferredVoice?: string): string {
  const pref = (preferredVoice || '').trim();
  if (pref && /neural/i.test(pref)) return pref;
  const hasBangla = /[\u0980-\u09FF]/.test(text);
  return hasBangla ? 'bn-BD-NabanitaNeural' : 'en-US-AriaNeural';
}

const OPENAI_VOICES = new Set(['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer', 'verse']);

async function hasEdgeTtsCli(): Promise<boolean> {
  try {
    await execFileAsync('edge-tts', ['--version'], { windowsHide: true, timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

export async function synthesizeSpeech(params: {
  text: string;
  settings: AnddySettings;
  voice?: string;
  provider?: 'auto' | 'openai' | 'edge' | 'browser';
}): Promise<SynthesizeSpeechResult> {
  const clean = cleanTextForSpeech(params.text);
  if (!clean) return { ok: false, error: 'Empty text.' };

  const providerPref = params.provider ?? params.settings.ttsProvider ?? 'auto';
  if (providerPref === 'browser') {
    return { ok: false, error: 'Using browser speechSynthesis.' };
  }

  const chosenVoice = (params.voice || params.settings.ttsVoice || '').trim();

  // 1. OpenAI TTS (/v1/audio/speech)
  if (providerPref === 'openai' || providerPref === 'auto') {
    const openAiProfile = params.settings.profiles.find(
      (p) =>
        p.protocol === 'openai-compatible' &&
        p.baseUrl.toLowerCase().includes('api.openai.com') &&
        Boolean(sanitizeApiKey(p.apiKey)),
    );
    if (openAiProfile) {
      try {
        const baseUrl = openAiProfile.baseUrl.replace(/\/+$/, '');
        const apiKey = sanitizeApiKey(openAiProfile.apiKey);
        const voice = OPENAI_VOICES.has(chosenVoice.toLowerCase()) ? chosenVoice.toLowerCase() : 'nova';
        const res = await fetch(`${baseUrl}/audio/speech`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'tts-1',
            voice,
            input: clean,
            response_format: 'mp3',
          }),
          signal: AbortSignal.timeout(25000),
        });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.byteLength > 0) {
            return {
              ok: true,
              audioBase64: buf.toString('base64'),
              mimeType: 'audio/mpeg',
              provider: `OpenAI TTS (${voice})`,
            };
          }
        } else if (providerPref === 'openai') {
          const msg = await res.text().catch(() => res.statusText);
          return { ok: false, error: `OpenAI TTS error (${res.status}): ${msg.slice(0, 140)}` };
        }
      } catch (err) {
        if (providerPref === 'openai') {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }
    } else if (providerPref === 'openai') {
      return { ok: false, error: 'Add an OpenAI API key in Settings → API Models to use OpenAI TTS.' };
    }
  }

  // 2. Microsoft Edge Neural TTS CLI (`edge-tts`) — supports natural Bangla & English voices
  if (providerPref === 'edge' || providerPref === 'auto') {
    const cliOk = await hasEdgeTtsCli();
    if (cliOk) {
      const edgeVoice = pickDefaultEdgeVoice(clean, chosenVoice);
      const tmpMp3 = path.join(os.tmpdir(), `andy-tts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp3`);
      try {
        await execFileAsync(
          'edge-tts',
          ['--voice', edgeVoice, '--text', clean, '--write-media', tmpMp3],
          { windowsHide: true, timeout: 25000 },
        );
        const buf = await fs.readFile(tmpMp3);
        if (buf.byteLength > 0) {
          return {
            ok: true,
            audioBase64: buf.toString('base64'),
            mimeType: 'audio/mpeg',
            provider: `Edge Neural TTS (${edgeVoice})`,
          };
        }
      } catch (err) {
        if (providerPref === 'edge') {
          return { ok: false, error: `edge-tts failed: ${err instanceof Error ? err.message : String(err)}` };
        }
      } finally {
        await fs.rm(tmpMp3, { force: true }).catch(() => {});
      }
    } else if (providerPref === 'edge') {
      return {
        ok: false,
        error: 'Edge Neural TTS CLI not installed. Run "pip install edge-tts" to enable free natural Bangla/English voices.',
      };
    }
  }

  return { ok: false, error: 'Falling back to browser speechSynthesis.' };
}
