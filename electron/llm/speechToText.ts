import type { ModelProfile } from '../../shared/types';
import { sanitizeApiKey } from '../storage/store';
import { transcribeWithOfflineWhisper } from './offlineWhisper';

export type VoiceLanguage = 'bn' | 'en' | 'auto';

export interface TranscribeAudioResult {
  ok: boolean;
  text: string;
  provider?: string;
  error?: string;
  needsOfflineInstall?: boolean;
}

function getWhisperModelForProfile(profile: ModelProfile): string {
  const lower = profile.baseUrl.toLowerCase();
  if (lower.includes('nvidia.com')) return 'openai/whisper-large-v3';
  if (lower.includes('groq.com')) {
    const m = (profile.model || '').trim();
    return /^whisper-/i.test(m) ? m : 'whisper-large-v3-turbo';
  }
  return 'whisper-1';
}

function cleanSttText(raw: string): string {
  const cleaned = raw.replace(/\[BLANK_AUDIO\]/gi, '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) return '';
  if (/^[?\s.,!।\-_]+$/.test(cleaned)) return '';
  if (cleaned === 'বাংলা, English.') return '';
  return cleaned;
}

async function transcribeWithGemini(
  profile: ModelProfile,
  audioBase64: string,
  mimeType: string,
  language: VoiceLanguage,
): Promise<TranscribeAudioResult> {
  const apiKey = sanitizeApiKey(profile.apiKey);
  if (!apiKey) return { ok: false, text: '', error: 'Missing Gemini API key.' };

  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  const modelName = profile.model.replace(/^models\//, '');
  const instruction =
    language === 'bn'
      ? 'Transcribe the spoken Bangla (Bengali) audio accurately into Bengali Unicode script (বাংলা লিপি). Do not use Romanized Banglish or Hindi Devanagari. Return ONLY the transcribed text, no quotes or commentary.'
      : language === 'en'
        ? 'Transcribe the spoken English audio accurately. Return ONLY the transcribed text, no quotes or commentary.'
        : 'Transcribe the spoken audio accurately in its original language (Bangla/Bengali script or English). Return ONLY the transcribed text, no quotes or commentary.';

  try {
    const res = await fetch(
      `${baseUrl}/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(profile.customHeaders ?? {}) },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: instruction },
                { inlineData: { mimeType: mimeType || 'audio/wav', data: audioBase64 } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(30000),
      },
    );

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { ok: false, text: '', error: `Gemini STT error (${res.status}): ${err.slice(0, 180)}` };
    }

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = cleanSttText(
      (json.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text || '')
        .join(''),
    );

    return text
      ? { ok: true, text, provider: `${profile.name} (${modelName})` }
      : { ok: false, text: '', error: 'No speech detected in audio.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, text: '', error: `${profile.name} STT network error: ${msg}` };
  }
}

async function transcribeWithOpenAiWhisper(
  profile: ModelProfile,
  audioBase64: string,
  mimeType: string,
  language: VoiceLanguage,
): Promise<TranscribeAudioResult> {
  const apiKey = sanitizeApiKey(profile.apiKey);
  const isLocal = profile.baseUrl.includes('localhost') || profile.baseUrl.includes('127.0.0.1');
  if (!apiKey && !isLocal) {
    return { ok: false, text: '', error: `Missing API key for ${profile.name}.` };
  }

  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  const whisperModel = getWhisperModelForProfile(profile);
  const bytes = Buffer.from(audioBase64, 'base64');
  const ext = mimeType.includes('webm') ? 'webm' : mimeType.includes('ogg') ? 'ogg' : 'wav';
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });

  const form = new FormData();
  form.append('file', blob, `voice.${ext}`);
  form.append('model', whisperModel);
  form.append('temperature', '0');
  if (language === 'bn' || language === 'en') {
    form.append('language', language);
  }
  if (language === 'bn') {
    form.append('prompt', 'বাংলা, English.');
  }

  const headers: Record<string, string> = { ...(profile.customHeaders ?? {}) };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  try {
    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers,
      body: form,
      signal: AbortSignal.timeout(isLocal ? 6000 : 30000),
    });

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return {
        ok: false,
        text: '',
        error: `${profile.name} STT error (${res.status}): ${err.slice(0, 180)}`,
      };
    }

    const json = (await res.json()) as { text?: string };
    const text = cleanSttText(json.text || '');
    return text
      ? { ok: true, text, provider: `${profile.name} (${whisperModel})` }
      : { ok: false, text: '', error: 'No speech detected in audio.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, text: '', error: `${profile.name} STT network error: ${msg}` };
  }
}

/**
 * Transcribes recorded voice audio (Bangla `bn`, English `en`, or `auto`)
 * using the active API profile (NVIDIA NIM Whisper, Gemini Audio, OpenAI Whisper,
 * or Groq Whisper), with automatic fallback to any other configured STT-capable profile.
 */
export async function transcribeAudioWithApi(params: {
  audioBase64: string;
  mimeType: string;
  language: VoiceLanguage;
  activeProfile: ModelProfile;
  allProfiles: ModelProfile[];
  userDataDir?: string;
}): Promise<TranscribeAudioResult> {
  const { audioBase64, mimeType, language, activeProfile, allProfiles, userDataDir } = params;
  if (!audioBase64) {
    return { ok: false, text: '', error: 'Empty audio recording.' };
  }

  // Note: NVIDIA NIM, DeepSeek, OpenRouter, Ollama (:11434), and LM Studio (:1234)
  // do not expose /v1/audio/transcriptions over REST, so skip them and route to
  // Gemini Audio, OpenAI Whisper, Groq Whisper, explicit audio Whisper servers, or local Offline Whisper.
  const isSttCapable = (p: ModelProfile) => {
    if (p.protocol === 'anthropic') return false;
    if (p.capability === 'image' || p.capability === 'video') return false;
    const lowerUrl = (p.baseUrl || '').toLowerCase();
    if (lowerUrl.includes('nvidia.com')) return false;
    if (lowerUrl.includes('deepseek.com')) return false;
    if (lowerUrl.includes('openrouter.ai')) return false;
    if ((lowerUrl.includes(':11434') || lowerUrl.includes(':1234')) && p.capability !== 'audio') return false;

    const hasKey = Boolean(sanitizeApiKey(p.apiKey));
    const isLocal = lowerUrl.includes('localhost') || lowerUrl.includes('127.0.0.1');
    if (isLocal && !hasKey) {
      return p.capability === 'audio' || /whisper|stt|transcrib/i.test(`${p.name} ${p.model}`);
    }
    return hasKey;
  };

  const sttPriority = (p: ModelProfile): number => {
    const url = (p.baseUrl || '').toLowerCase();
    if (p.capability === 'audio') return 0;
    if (url.includes('groq.com')) return 1;
    if (p.id === activeProfile.id) return 2;
    if (url.includes('api.openai.com')) return 3;
    if (p.protocol === 'gemini') return 4;
    return 5;
  };

  const candidates = [activeProfile, ...allProfiles.filter((p) => p.id !== activeProfile.id)]
    .filter(isSttCapable)
    .sort((a, b) => sttPriority(a) - sttPriority(b));

  if (candidates.length === 0) {
    if (userDataDir) {
      try {
        const offlineRes = await transcribeWithOfflineWhisper({
          userDataDir,
          audioBase64,
          language,
        });
        if (offlineRes.ok) return offlineRes;
        return {
          ok: false,
          text: '',
          needsOfflineInstall: true,
          error:
            offlineRes.error && offlineRes.error !== 'Offline Whisper engine is not installed.'
              ? offlineRes.error
              : 'বাংলা ভয়েস টাইপিং চালু করতে নিচের বাটন থেকে Offline Bangla Voice (~190 MB) ইনস্টল করুন অথবা Settings → API Models-এ একটি Gemini/Groq/OpenAI কী যোগ করুন।',
        };
      } catch (err) {
        return {
          ok: false,
          text: '',
          needsOfflineInstall: true,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
    return {
      ok: false,
      text: '',
      needsOfflineInstall: true,
      error:
        'NVIDIA NIM does not host a REST Speech-to-Text endpoint. Add a Google Gemini, Groq, or OpenAI API key in Settings → API Models (or install Offline Bangla Voice) to enable Bangla/English Voice Typing.',
    };
  }

  let lastError = 'Voice transcription failed.';
  for (const prof of candidates) {
    try {
      const res =
        prof.protocol === 'gemini'
          ? await transcribeWithGemini(prof, audioBase64, mimeType, language)
          : await transcribeWithOpenAiWhisper(prof, audioBase64, mimeType, language);
      if (res.ok) return res;
      if (res.error) lastError = res.error;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = `${prof.name} STT error: ${msg}`;
    }
  }

  if (userDataDir) {
    try {
      const offlineRes = await transcribeWithOfflineWhisper({
        userDataDir,
        audioBase64,
        language,
      });
      if (offlineRes.ok) return offlineRes;
      if (offlineRes.error === 'Offline Whisper engine is not installed.') {
        return {
          ok: false,
          text: '',
          needsOfflineInstall: true,
          error: `${lastError} — অথবা নিচের বাটন থেকে Offline Bangla Voice (~190 MB) ইনস্টল করুন।`,
        };
      }
    } catch {
      // Fall through to returning lastError with offline install hint
    }
  }

  return { ok: false, text: '', error: lastError };
}
