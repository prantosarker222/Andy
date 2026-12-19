import { BrowserWindow } from 'electron';
import type { RecordedBrowserStep } from '../../shared/types';

export async function recordInteractiveBrowserSession(
  startUrl: string,
): Promise<{ ok: boolean; steps: RecordedBrowserStep[]; summaryMarkdown: string; error?: string }> {
  const normalizedUrl = /^https?:\/\//i.test(startUrl.trim())
    ? startUrl.trim()
    : `https://${startUrl.trim()}`;

  const steps: RecordedBrowserStep[] = [
    {
      action: 'navigate',
      url: normalizedUrl,
      label: `Open ${normalizedUrl}`,
      timestamp: Date.now(),
    },
  ];

  const win = new BrowserWindow({
    width: 1120,
    height: 760,
    title: 'Andy Workflow Recorder — Perform actions, then close window to save',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const injectRecorder = async () => {
    try {
      await win.webContents.executeJavaScript(
        `(() => {
          if (window.__andyRecInstalled) return;
          window.__andyRecInstalled = true;
          function cssPath(el) {
            if (!el || el.nodeType !== 1) return '';
            if (el.id) return '#' + CSS.escape(el.id);
            const name = el.getAttribute && (el.getAttribute('name') || el.getAttribute('aria-label') || el.getAttribute('placeholder'));
            const tag = el.tagName.toLowerCase();
            if (name) return tag + '[name="' + name.replace(/"/g, '\\"') + '"]';
            return tag;
          }
          document.addEventListener('click', (ev) => {
            const target = ev.target && ev.target.closest ? ev.target.closest('a,button,input,select,textarea,[role="button"]') || ev.target : ev.target;
            const sel = cssPath(target);
            const txt = (target && target.innerText ? target.innerText : '').trim().slice(0, 40);
            console.log('__ANDY_REC__' + JSON.stringify({ action: 'click', selector: sel, label: txt || sel }));
          }, true);
          document.addEventListener('change', (ev) => {
            const target = ev.target;
            if (!target || !target.tagName) return;
            const sel = cssPath(target);
            const val = target.type === 'password' ? '***' : String(target.value || '').slice(0, 80);
            console.log('__ANDY_REC__' + JSON.stringify({ action: 'input', selector: sel, value: val }));
          }, true);
        })();`,
        true,
      );
    } catch {
      // Ignore cross-frame/navigation races
    }
  };

  win.webContents.on('did-finish-load', () => {
    const cur = win.webContents.getURL();
    if (cur && steps[steps.length - 1]?.url !== cur) {
      steps.push({ action: 'navigate', url: cur, label: `Navigate to ${cur}`, timestamp: Date.now() });
    }
    void injectRecorder();
  });

  win.webContents.on('console-message', (detailsOrEvent, _level, legacyMessage) => {
    const message =
      typeof legacyMessage === 'string' && legacyMessage
        ? legacyMessage
        : ((detailsOrEvent as unknown as { message?: string } | undefined)?.message ?? '');
    if (!message.startsWith('__ANDY_REC__')) return;
    try {
      const payload = JSON.parse(message.slice('__ANDY_REC__'.length)) as Partial<RecordedBrowserStep>;
      if (payload.action === 'click' || payload.action === 'input') {
        steps.push({
          action: payload.action,
          selector: payload.selector || '',
          value: payload.value,
          label: payload.label,
          url: win.webContents.getURL(),
          timestamp: Date.now(),
        });
      }
    } catch {
      // Ignore malformed event
    }
  });

  try {
    await win.loadURL(normalizedUrl);
    await new Promise<void>((resolve) => {
      win.once('closed', () => resolve());
    });
  } catch (err) {
    if (!win.isDestroyed()) win.close();
    return {
      ok: false,
      steps,
      summaryMarkdown: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const lines = [
    `# Recorded Browser Workflow`,
    ``,
    `Replay steps using Andy's autonomous browser tools (\`web_open_session\`, \`web_interact\`, \`web_read_page\`):`,
    ``,
    ...steps.map((s, idx) => {
      if (s.action === 'navigate') return `${idx + 1}. **Navigate** to \`${s.url}\``;
      if (s.action === 'click') return `${idx + 1}. **Click** \`${s.selector}\`${s.label ? ` ("${s.label}")` : ''}`;
      return `${idx + 1}. **Fill** \`${s.selector}\` with \`${s.value ?? ''}\``;
    }),
  ];

  return {
    ok: true,
    steps,
    summaryMarkdown: lines.join('\n'),
  };
}
