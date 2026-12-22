import type { ClippedContentResult, ModelProfile } from '../../shared/types';
import { streamCompletion } from '../llm/client';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;/g, ' ');
}

function extractYouTubeId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace(/^\/+/, '').split('/')[0];
      return id || null;
    }
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const shorts = u.pathname.match(/\/(?:shorts|embed|live)\/([^/?#]+)/);
      if (shorts?.[1]) return shorts[1];
    }
  } catch {
    return null;
  }
  return null;
}

function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : 'Webpage';
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|br|tr|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const text = decodeHtmlEntities(cleaned)
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return { title, text: text.slice(0, 24000) };
}

async function clipYouTube(url: string, videoId: string): Promise<ClippedContentResult> {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const res = await fetch(watchUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    return {
      ok: false,
      sourceType: 'youtube',
      url,
      title: `YouTube (${videoId})`,
      content: '',
      error: `YouTube returned HTTP ${res.status}`,
    };
  }
  const html = await res.text();
  const { title } = stripHtmlToText(html);
  const cleanTitle = title.replace(/\s*-\s*YouTube$/i, '').trim() || `YouTube (${videoId})`;

  const trackMatch = html.match(/"captionTracks":(\[[\s\S]*?\])/);
  if (trackMatch?.[1]) {
    try {
      const tracks = JSON.parse(trackMatch[1]) as Array<{ baseUrl?: string; languageCode?: string }>;
      const preferred =
        tracks.find((t) => t.languageCode === 'en') ||
        tracks.find((t) => t.languageCode === 'bn') ||
        tracks[0];
      if (preferred?.baseUrl) {
        const capRes = await fetch(preferred.baseUrl, { signal: AbortSignal.timeout(10000) });
        if (capRes.ok) {
          const xml = await capRes.text();
          const lines = [...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)]
            .map((m) => decodeHtmlEntities(m[1]).replace(/\s+/g, ' ').trim())
            .filter(Boolean);
          if (lines.length > 0) {
            return {
              ok: true,
              sourceType: 'youtube',
              url: watchUrl,
              title: cleanTitle,
              content: lines.join(' ').slice(0, 24000),
            };
          }
        }
      }
    } catch {
      // Fallback to description below
    }
  }

  const descMatch = html.match(/"shortDescription":"((?:\\.|[^"\\])*)"/);
  const description = descMatch?.[1]
    ? descMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    : '';
  return {
    ok: true,
    sourceType: 'youtube',
    url: watchUrl,
    title: cleanTitle,
    content: description || '(No captions or description available for this video.)',
  };
}

export async function clipWebOrYouTubeUrl(
  rawUrl: string,
  options?: { summarize?: boolean; profile?: ModelProfile },
): Promise<ClippedContentResult> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, sourceType: 'webpage', url, title: '', content: '', error: 'URL must start with http:// or https://' };
  }

  let result: ClippedContentResult;
  try {
    const ytId = extractYouTubeId(url);
    if (ytId) {
      result = await clipYouTube(url, ytId);
    } else {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        return { ok: false, sourceType: 'webpage', url, title: '', content: '', error: `HTTP ${res.status}` };
      }
      const html = await res.text();
      const { title, text } = stripHtmlToText(html);
      result = {
        ok: true,
        sourceType: 'webpage',
        url,
        title,
        content: text || '(No readable text found.)',
      };
    }
  } catch (err) {
    return {
      ok: false,
      sourceType: 'webpage',
      url,
      title: '',
      content: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (result.ok && options?.summarize && options.profile && result.content.length > 40) {
    try {
      let summary = '';
      await streamCompletion(
        options.profile,
        {
          messages: [
            { role: 'system', content: 'Summarize the provided content concisely with key bullet points.' },
            { role: 'user', content: `Title: ${result.title}\nURL: ${result.url}\n\n${result.content.slice(0, 12000)}` },
          ],
          thinkingEffort: 'off',
        },
        {
          onTextDelta: (d) => {
            summary += d;
          },
        },
        AbortSignal.timeout(30000),
      );
      if (summary.trim()) result.summary = summary.trim();
    } catch {
      // Keep clipped content even if summarization fails
    }
  }

  return result;
}
