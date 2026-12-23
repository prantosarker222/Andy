import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASSISTANT_TOOLS } from '../electron/assistant/assistantEngine';
import { cleanTextForSpeech, pickDefaultEdgeVoice, synthesizeSpeech } from '../electron/llm/textToSpeech';
import { AnddyStore } from '../electron/storage/store';
import { escapeSendKeysText, mapHotkeyToSendKeys } from '../electron/system/desktopControl';

describe('Windows Native Desktop Control helpers', () => {
  it('escapes SendKeys special characters and maps hotkeys', () => {
    expect(escapeSendKeysText('Hello (world) + 100%!')).toBe('Hello {(}world{)} {+} 100{%}!');
    expect(mapHotkeyToSendKeys('ctrl+c')).toBe('^c');
    expect(mapHotkeyToSendKeys('ctrl+shift+s')).toBe('^+s');
    expect(mapHotkeyToSendKeys('alt+tab')).toBe('%{TAB}');
    expect(mapHotkeyToSendKeys('enter')).toBe('{ENTER}');
    expect(mapHotkeyToSendKeys('escape')).toBe('{ESC}');
    expect(mapHotkeyToSendKeys('')).toBeNull();
    expect(mapHotkeyToSendKeys('ctrl+')).toBeNull();

    const names = ASSISTANT_TOOLS.map((t) => t.name);
    expect(names).toContain('list_desktop_windows');
    expect(names).toContain('desktop_action');
  });
});

describe('Natural AI Voice TTS helpers', () => {
  it('cleans markdown for speech and picks Bangla/English Edge neural voices', () => {
    expect(cleanTextForSpeech('# Title\n```js\nconst a = 1;\n```\nVisit [Andy](https://example.com)')).toBe(
      'Title Code block omitted. Visit Andy',
    );
    expect(pickDefaultEdgeVoice('আমি বাংলায় কথা বলছি')).toBe('bn-BD-NabanitaNeural');
    expect(pickDefaultEdgeVoice('Hello world')).toBe('en-US-AriaNeural');
    expect(pickDefaultEdgeVoice('Hello world', 'en-US-GuyNeural')).toBe('en-US-GuyNeural');
  });

  it('calls OpenAI /audio/speech when configured and respects browser provider', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-tts-'));
    const origFetch = globalThis.fetch;
    try {
      const store = new AnddyStore(tmpDir);
      const s = await store.getSettings();
      await store.saveSettings({
        ...s,
        desktopControlEnabled: false,
        ttsProvider: 'edge',
        ttsVoice: 'bn-BD-PradeepNeural',
      });
      const reloaded = await store.getSettings();
      expect(reloaded.desktopControlEnabled).toBe(false);
      expect(reloaded.ttsProvider).toBe('edge');
      expect(reloaded.ttsVoice).toBe('bn-BD-PradeepNeural');

      const browserRes = await synthesizeSpeech({
        text: 'Hello',
        settings: { ...reloaded, ttsProvider: 'openai' },
        provider: 'browser',
      });
      expect(browserRes.ok).toBe(false);

      let calledUrl = '';
      globalThis.fetch = (async (url: string | URL | Request) => {
        calledUrl = String(url);
        return new Response(Buffer.from('FAKE_MP3'), { status: 200 });
      }) as typeof fetch;

      const openaiRes = await synthesizeSpeech({
        text: 'Hello **Andy**',
        settings: {
          ...reloaded,
          ttsProvider: 'openai',
          ttsVoice: 'nova',
          profiles: [
            {
              id: 'oai',
              name: 'OpenAI',
              protocol: 'openai-compatible',
              baseUrl: 'https://api.openai.com/v1',
              apiKey: 'sk-test-123',
              model: 'gpt-4.1',
            },
          ],
        },
      });
      expect(calledUrl).toBe('https://api.openai.com/v1/audio/speech');
      expect(openaiRes.ok).toBe(true);
      expect(openaiRes.mimeType).toBe('audio/mpeg');
      expect(Buffer.from(openaiRes.audioBase64 || '', 'base64').toString('utf8')).toBe('FAKE_MP3');
    } finally {
      globalThis.fetch = origFetch;
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
