import { BrowserWindow, type WebContents } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function webSearch(query: string, maxResults = 10): Promise<WebSearchResult[]> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query.trim())}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`Web search error (${res.status}): ${res.statusText}`);
  }
  const html = await res.text();
  const results: WebSearchResult[] = [];
  const linkRegex = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/div>/gi;

  const links: Array<{ href: string; title: string; index: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null) {
    let href = decodeHtmlEntities(m[1]);
    if (href.includes('uddg=')) {
      const uMatch = href.match(/uddg=([^&]+)/);
      if (uMatch) href = decodeURIComponent(uMatch[1]);
    }
    const title = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ''));
    links.push({ href, title, index: m.index });
  }

  const snippets: Array<{ text: string; index: number }> = [];
  while ((m = snippetRegex.exec(html)) !== null) {
    const raw = m[1] || m[2] || '';
    snippets.push({ text: decodeHtmlEntities(raw.replace(/<[^>]+>/g, '')), index: m.index });
  }

  for (let i = 0; i < Math.min(links.length, maxResults); i++) {
    const l = links[i];
    const nextIdx = links[i + 1]?.index ?? Infinity;
    const snip = snippets.find((s) => s.index > l.index && s.index < nextIdx);
    results.push({
      title: l.title,
      url: l.href,
      snippet: snip?.text || '',
    });
  }

  return results;
}

export class WebBrowserController {
  private win: BrowserWindow | null = null;
  private sidebarContents: WebContents | null = null;
  private onEnsureSidebarOpen?: (url?: string) => void;
  private screenshotsDir: string;

  constructor(userDataDir: string, opts?: { onEnsureSidebarOpen?: (url?: string) => void }) {
    this.screenshotsDir = path.join(userDataDir, 'andy', 'screenshots');
    this.onEnsureSidebarOpen = opts?.onEnsureSidebarOpen;
  }

  attachSidebarWebContents(wc: WebContents): void {
    this.sidebarContents = wc;
    wc.once('destroyed', () => {
      if (this.sidebarContents === wc) {
        this.sidebarContents = null;
      }
    });
  }

  private async getActiveWebContents(urlForOpen?: string, visible?: boolean): Promise<{ wc: WebContents; isSidebar: boolean }> {
    if (this.sidebarContents && !this.sidebarContents.isDestroyed()) {
      return { wc: this.sidebarContents, isSidebar: true };
    }
    if (this.onEnsureSidebarOpen) {
      // Mount the sidebar webview at about:blank when the caller is about to call loadURL(target)
      // to prevent a competing double-load ERR_ABORTED (-3) race condition.
      this.onEnsureSidebarOpen(urlForOpen ? 'about:blank' : undefined);
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
        if (this.sidebarContents && !this.sidebarContents.isDestroyed()) {
          return { wc: this.sidebarContents, isSidebar: true };
        }
      }
    }
    return { wc: this.ensureWindow(Boolean(visible)).webContents, isSidebar: false };
  }

  private ensureWindow(visible = false): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      if (visible && !this.win.isVisible()) this.win.show();
      return this.win;
    }

    this.win = new BrowserWindow({
      width: 1200,
      height: 820,
      show: visible,
      backgroundColor: '#ffffff',
      title: 'Andy Web Browser',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    this.win.on('closed', () => {
      this.win = null;
    });
    return this.win;
  }

  async browseUrl(
    url: string,
    opts?: { visible?: boolean; waitMs?: number },
  ): Promise<{ url: string; title: string; text: string; links: Array<{ text: string; href: string }> }> {
    const target = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    const { wc } = await this.getActiveWebContents(target, opts?.visible);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        wc.removeListener('did-finish-load', onFinish);
        wc.removeListener('did-fail-load', onFail);
      };
      const onFinish = () => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve();
        }
      };
      const onFail = (_e: Electron.Event, code: number, desc: string, validatedURL: string, isMainFrame: boolean) => {
        if (!isMainFrame) return;
        if (!settled && code !== -3) {
          settled = true;
          cleanup();
          reject(new Error(`Failed to load ${validatedURL}: ${desc} (${code})`));
        }
      };
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve();
        }
      }, 20000);

      wc.on('did-finish-load', onFinish);
      wc.on('did-fail-load', onFail);
      wc.loadURL(target).catch((err) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });

    const waitMs = Math.min(8000, Math.max(100, opts?.waitMs ?? 800));
    await new Promise((r) => setTimeout(r, waitMs));

    return this.extractSnapshot(wc);
  }

  private async extractSnapshot(wc: WebContents) {
    const data = (await wc.executeJavaScript(`(() => {
      const title = document.title || '';
      const url = location.href;
      const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 14000);
      const links = Array.from(document.querySelectorAll('a[href]'))
        .map(a => ({ text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 80), href: a.href }))
        .filter(l => l.href && !l.href.startsWith('javascript:'))
        .slice(0, 25);
      return { url, title, text, links };
    })()`)) as { url: string; title: string; text: string; links: Array<{ text: string; href: string }> };

    return data;
  }

  async interact(params: {
    action: 'click' | 'type' | 'scroll' | 'get_text' | 'eval' | 'screenshot' | 'show' | 'hide' | 'close';
    selector?: string;
    text?: string;
    script?: string;
  }): Promise<Record<string, unknown>> {
    if (params.action === 'close') {
      if (this.sidebarContents && !this.sidebarContents.isDestroyed()) {
        return { ok: true, action: 'close', sidebar: true };
      }
      if (this.win && !this.win.isDestroyed()) this.win.close();
      this.win = null;
      return { ok: true, action: 'close' };
    }

    const { wc, isSidebar } = await this.getActiveWebContents(undefined, params.action === 'show');
    if (params.action === 'show') {
      if (isSidebar) {
        this.onEnsureSidebarOpen?.(wc.getURL() || undefined);
      } else if (this.win && !this.win.isDestroyed()) {
        this.win.show();
        this.win.focus();
      }
      return { ok: true, url: wc.getURL(), title: wc.getTitle(), sidebar: isSidebar };
    }
    if (params.action === 'hide') {
      if (!isSidebar && this.win && !this.win.isDestroyed()) {
        this.win.hide();
      }
      return { ok: true, sidebar: isSidebar };
    }
    if (params.action === 'screenshot') {
      await fs.mkdir(this.screenshotsDir, { recursive: true });
      const image = await wc.capturePage();
      const outPath = path.join(this.screenshotsDir, `shot_${Date.now()}.png`);
      await fs.writeFile(outPath, image.toPNG());
      return { ok: true, screenshotPath: outPath, url: wc.getURL(), sidebar: isSidebar };
    }
    if (params.action === 'get_text') {
      return await this.extractSnapshot(wc);
    }
    if (params.action === 'scroll') {
      await wc.executeJavaScript('window.scrollBy(0, Math.round(window.innerHeight * 0.8));');
      await new Promise((r) => setTimeout(r, 300));
      return await this.extractSnapshot(wc);
    }
    if (params.action === 'click') {
      const sel = JSON.stringify(params.selector || '');
      const clicked = (await wc.executeJavaScript(`(() => {
        const el = document.querySelector(${sel});
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        el.click();
        return true;
      })()`)) as boolean;
      if (!clicked) throw new Error(`Element not found for selector: ${params.selector}`);
      await new Promise((r) => setTimeout(r, 800));
      return await this.extractSnapshot(wc);
    }
    if (params.action === 'type') {
      const sel = JSON.stringify(params.selector || '');
      const val = JSON.stringify(params.text || '');
      const ok = (await wc.executeJavaScript(`(() => {
        const el = document.querySelector(${sel});
        if (!el) return false;
        el.focus();
        el.value = ${val};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)) as boolean;
      if (!ok) throw new Error(`Input not found for selector: ${params.selector}`);
      return { ok: true, typedInto: params.selector };
    }
    if (params.action === 'eval') {
      const result: unknown = await wc.executeJavaScript(params.script || 'null');
      return { ok: true, result };
    }

    throw new Error(`Unsupported browser action: ${String(params.action)}`);
  }

  dispose() {
    if (this.win && !this.win.isDestroyed()) {
      this.win.close();
    }
    this.win = null;
  }
}
