import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelProfile } from '../shared/types';
import { transcribeAudioWithApi } from '../electron/llm/speechToText';

describe('API Speech-to-Text (Bangla & English Voice Typing)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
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

  it('transcribes Bangla speech via NVIDIA NIM Whisper endpoint', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ text: 'হ্যালো অ্যান্ডি, কেমন আছো?' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const res = await transcribeAudioWithApi({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      mimeType: 'audio/wav',
      language: 'bn',
      activeProfile: nimProfile,
      allProfiles: [nimProfile],
    });

    expect(res.ok).toBe(true);
    expect(res.text).toBe('হ্যালো অ্যান্ডি, কেমন আছো?');
    expect(res.provider).toContain('openai/whisper-large-v3');
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/audio/transcriptions');
  });

  it('falls back to Gemini audio transcription when primary Whisper endpoint fails', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'বাংলা ভয়েস টাইপিং কাজ করছে।' }] } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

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
  });
});
