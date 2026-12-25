import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildWhisperCliArgs } from '../electron/llm/offlineWhisper';
import { transcribeAudioWithApi } from '../electron/llm/speechToText';
import { AnddyStore } from '../electron/storage/store';
import type { ModelProfile } from '../shared/types';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('API Speech-to-Text (Bangla & English Voice Typing)', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    delete process.env.ANDY_BUNDLED_VOICE_DIR;
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  const nimProfile: ModelProfile = {
    id: 'profile-nvidia-nim',
    name: 'NVIDIA NIM',
    protocol: 'openai-compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: 'nvapi-test-key',
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
  };

  const geminiProfile: ModelProfile = {
    id: 'profile-gemini',
    name: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'gem-test-key',
    model: 'gemini-2.5-flash',
  };

  const groqProfile: ModelProfile = {
    id: 'profile-groq',
    name: 'Groq Whisper',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: 'gsk-test-key',
    model: 'whisper-large-v3-turbo',
  };

  it('returns clear guidance and needsOfflineInstall=true when only NVIDIA NIM is configured', async () => {
    const res = await transcribeAudioWithApi({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      mimeType: 'audio/wav',
      language: 'bn',
      activeProfile: nimProfile,
      allProfiles: [nimProfile],
    });

    expect(res.ok).toBe(false);
    expect(res.needsOfflineInstall).toBe(true);
    expect(res.error).toContain('Gemini, Groq, or OpenAI');

    const emptyUd = await makeTempDir('andy-stt-empty-');
    process.env.ANDY_BUNDLED_VOICE_DIR = path.join(emptyUd, '__no_bundle__');
    const resOffline = await transcribeAudioWithApi({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      mimeType: 'audio/wav',
      language: 'bn',
      activeProfile: nimProfile,
      allProfiles: [nimProfile],
      userDataDir: emptyUd,
    });
    expect(resOffline.ok).toBe(false);
    expect(resOffline.needsOfflineInstall).toBe(true);
    expect(resOffline.error).toContain('Offline Bangla Voice');
  });

  it('passes explicit Bangla Unicode instruction to Gemini audio transcription', async () => {
    let sentBody = '';
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_url, init) => {
      sentBody = String(init?.body || '');
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'বাংলা ভয়েস টাইপিং কাজ করছে।' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const res = await transcribeAudioWithApi({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      mimeType: 'audio/wav',
      language: 'bn',
      activeProfile: nimProfile,
      allProfiles: [nimProfile, geminiProfile],
    });

    expect(res.ok).toBe(true);
    expect(res.text).toBe('বাংলা ভয়েস টাইপিং কাজ করছে।');
    expect(res.provider).toContain('Google Gemini');
    expect(sentBody).toContain('Bengali Unicode script');
  });

  it('passes language=bn and Bangla prompt to OpenAI/Groq Whisper FormData', async () => {
    let sentForm: FormData | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_url, init) => {
      sentForm = init?.body as FormData;
      return new Response(JSON.stringify({ text: 'হ্যালো অ্যান্ডি' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const res = await transcribeAudioWithApi({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      mimeType: 'audio/wav',
      language: 'bn',
      activeProfile: groqProfile,
      allProfiles: [groqProfile],
    });

    expect(res.ok).toBe(true);
    expect(res.text).toBe('হ্যালো অ্যান্ডি');
    expect(sentForm).not.toBeNull();
    expect(sentForm!.get('language')).toBe('bn');
    expect(String(sentForm!.get('prompt'))).toContain('বাংলা');
  });

  it('builds whisper-cli args with UTF-8 -otxt output and Bangla prompt only for bn', () => {
    const bnArgs = buildWhisperCliArgs({
      modelPath: 'C:\\w\\ggml-small-q5_1.bin',
      wavPath: 'C:\\w\\rec.wav',
      outPrefix: 'C:\\w\\out',
      language: 'bn',
    });
    expect(bnArgs).toContain('-l');
    expect(bnArgs[bnArgs.indexOf('-l') + 1]).toBe('bn');
    expect(bnArgs).toContain('-otxt');
    expect(bnArgs).toContain('-of');
    expect(bnArgs[bnArgs.indexOf('-of') + 1]).toBe('C:\\w\\out');
    expect(bnArgs).toContain('--prompt');
    expect(bnArgs[bnArgs.indexOf('--prompt') + 1]).toContain('বাংলা');

    const enArgs = buildWhisperCliArgs({
      modelPath: 'C:\\w\\ggml-base.bin',
      wavPath: 'C:\\w\\rec.wav',
      outPrefix: 'C:\\w\\out',
      language: 'en',
    });
    expect(enArgs[enArgs.indexOf('-l') + 1]).toBe('en');
    expect(enArgs).not.toContain('--prompt');
  });

  it('defaults AnddyStore voiceLanguage to bn and offlineWhisperModel to small-q5 and persists changes', async () => {
    const ud = await makeTempDir('andy-voice-store-');
    const store = new AnddyStore(ud);
    const initial = await store.getSettings();
    expect(initial.voiceLanguage).toBe('bn');
    expect(initial.offlineWhisperModel).toBe('small-q5');

    await store.saveSettings({ ...initial, voiceLanguage: 'en', offlineWhisperModel: 'base' });
    const reloaded = await store.getSettings();
    expect(reloaded.voiceLanguage).toBe('en');
    expect(reloaded.offlineWhisperModel).toBe('base');
  });

  it('skips default Ollama/LM Studio and image/video profiles without calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));

    const ollamaProfile: ModelProfile = {
      id: 'profile-ollama-local',
      name: 'Ollama (Local)',
      protocol: 'openai-compatible',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: '',
      model: 'llama3.2',
    };
    const lmStudioProfile: ModelProfile = {
      id: 'profile-lmstudio',
      name: 'LM Studio',
      protocol: 'openai-compatible',
      baseUrl: 'http://localhost:1234/v1',
      apiKey: '',
      model: 'local-model',
    };
    const imageProfile: ModelProfile = {
      id: 'profile-img',
      name: 'Image Gen',
      protocol: 'openai-compatible',
      capability: 'image',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test-img',
      model: 'gpt-image-1',
    };

    const emptyUd = await makeTempDir('andy-stt-skip-');
    process.env.ANDY_BUNDLED_VOICE_DIR = path.join(emptyUd, '__no_bundle__');
    const res = await transcribeAudioWithApi({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      mimeType: 'audio/wav',
      language: 'bn',
      activeProfile: nimProfile,
      allProfiles: [nimProfile, ollamaProfile, lmStudioProfile, imageProfile],
      userDataDir: emptyUd,
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
    expect(res.needsOfflineInstall).toBe(true);
  });

  it('catches fetch TypeError cleanly and falls back to next candidate or offline install prompt', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'ফলব্যাক সফল হয়েছে।' }] } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    const res = await transcribeAudioWithApi({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      mimeType: 'audio/wav',
      language: 'bn',
      activeProfile: groqProfile,
      allProfiles: [groqProfile, geminiProfile],
    });
    expect(res.ok).toBe(true);
    expect(res.text).toBe('ফলব্যাক সফল হয়েছে।');

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    const emptyUd = await makeTempDir('andy-stt-fail-');
    process.env.ANDY_BUNDLED_VOICE_DIR = path.join(emptyUd, '__no_bundle__');
    const failedRes = await transcribeAudioWithApi({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      mimeType: 'audio/wav',
      language: 'bn',
      activeProfile: groqProfile,
      allProfiles: [groqProfile],
      userDataDir: emptyUd,
    });
    expect(failedRes.ok).toBe(false);
    expect(failedRes.needsOfflineInstall).toBe(true);
    expect(failedRes.error).toContain('fetch failed');
  });
});
